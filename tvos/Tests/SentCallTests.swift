import Foundation
import Testing
@testable import FlowplanCore

/// A call that somebody sent to this display (displays.md §8, #1518): it is
/// joined without a press, nothing is sent from the room before somebody
/// there presses a button, and it ends with its entry in the state.
@MainActor
@Suite("A call sent to the display")
struct SentCallTests {
    let server = try! ServerAddress.parse("http://localhost:4400", allowLocalHTTP: true).get()
    static let statePath = "/api/display/state"
    static let joinPath = "/api/display/call/join"
    static let speakPath = "/api/display/call/speak"
    static let leavePath = "/api/display/call/leave"
    static let speak = #"{"publish":{"microphone":true,"camera":true,"screen":false},"media":{"url":"ws://lk","token":"jwt-speak","expiresAt":9999999999999}}"#

    private func join(_ callId: String = "call0", speak: Bool = true, recording: String = "null") -> String {
        #"{"callId":"\#(callId)","title":"Meeting","media":{"url":"ws://lk","token":"jwt-\#(callId)","expiresAt":9999999999999},"me":"room","publish":{"microphone":false,"camera":false,"screen":false},"captions":false,"recording":\#(recording),"sent":{"by":"Anna Berg","speak":\#(speak)}}"#
    }

    /// The state of a fixture with this `sent`; `.absent` leaves the field out.
    private enum Entry {
        case absent, null
        case entry(String, callId: String = "call0", by: String = "Anna Berg", listens: Bool = false)
    }

    private func state(_ entry: Entry, fixture: String = "state-busy") throws -> String {
        var object = try #require(JSONSerialization.jsonObject(with: Fixture.data(fixture)) as? [String: Any])
        switch entry {
        case .absent: object["sent"] = nil
        case .null: object["sent"] = NSNull()
        case .entry(let id, let callId, let by, let listens):
            object["sent"] = ["id": id, "callId": callId, "title": "Meeting", "by": by, "listens": listens] as [String: Any]
        }
        return String(decoding: try JSONSerialization.data(withJSONObject: object), as: UTF8.self)
    }

    private func paired(_ transport: FakeTransport, _ entry: Entry = .null, fixture: String = "state-busy", deadline: Int = 60000) async throws -> (DisplayModel, FakeEngine) {
        transport.on(Self.statePath, json: try state(entry, fixture: fixture))
        transport.on("/api/display/events", 503, json: #"{"code":"mock"}"#)
        for path in ["heartbeat", "call/media", "call/leave", "call/alive"] { transport.on("/api/display/\(path)", json: #"{"ok":true}"#) }
        transport.on("/api/display/notes", 404, json: #"{"code":"no_notes"}"#)
        let model = DisplayModel(
            device: DeviceInfo(model: "Apple TV (test)", appVersion: "1.6.0", build: "1060000", osVersion: "17.0", lang: "de"),
            allowLocalHTTP: true, transport: transport, store: MemoryPairingStore(Pairing(server: server, token: "fpt_x", name: "Alster")),
            preferences: DisplayPreferences(defaults: UserDefaults(suiteName: "sent-\(UUID().uuidString)")!),
            cache: StateCache(directory: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)),
            random: { 0.5 },
            sleep: { seconds in
                let ms = seconds == SentOutcome.deadline ? deadline : seconds == CallEnd.shownFor || seconds == SpeakProblem.shownFor ? 3000 : seconds >= 15 ? 60 : seconds == CallModel.rightPoll ? 2 : 10
                try await Task.sleep(for: .milliseconds(ms))
            }
        )
        let engine = FakeEngine()
        model.call.engine = engine
        model.call.update(devices: CallDevices(camera: true, microphone: true, pickerSupported: true))
        model.start()
        await until { model.state != nil }
        return (model, engine)
    }

    /// The server's state from now on, read at once.
    private func now(_ entry: Entry, _ transport: FakeTransport, _ model: DisplayModel, fixture: String = "state-busy") async throws {
        let json = try state(entry, fixture: fixture)
        transport.replace(Self.statePath, json: json)
        await model.refreshState()
    }

    private func until(_ timeout: Duration = .seconds(5), _ condition: () -> Bool) async {
        let deadline = ContinuousClock.now + timeout
        while !condition(), ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(5)) }
    }

    private func bodies(_ transport: FakeTransport, _ path: String) -> [[String: Any]] {
        transport.requests.filter { $0.url?.path == path }.compactMap { $0.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } }
    }

    // MARK: The state

    @Test func readsTheEntry() throws {
        func decode(_ entry: Entry) throws -> DisplayState { try JSONDecoder.display.decode(DisplayState.self, from: Data(state(entry).utf8)) }
        #expect(try decode(.absent).sent == nil, "an older server")
        #expect(try decode(.null).sent == nil)
        #expect(try decode(.entry("a")).sent?.sender == "Anna Berg")
        #expect(try decode(.entry("a", by: " ")).sent?.sender == nil, "no empty name")
        let fixture = try Fixture.decode(DisplayState.self, "state-sent")
        #expect(fixture.sent?.callId == "call0")
        #expect(fixture.sent?.listens == false)
        let wall = try Fixture.decode(DisplayState.self, "state-sent-wall")
        #expect(wall.room == nil)
        #expect(wall.sent?.listens == true)
        #expect(try Fixture.decode(CallJoin.self, "call-join-sent").sent?.speak == true)
        #expect(try Fixture.decode(CallJoin.self, "call-join-sent-wall").sent?.speak == false)
        #expect(try Fixture.decode(SpeakAnswer.self, "call-speak").publish?.camera == true)
    }

    @Test(arguments: [true, false]) func withoutAnEntryNothingHappens(absent: Bool) async throws {
        let transport = FakeTransport()
        let (model, _) = try await paired(transport, absent ? .absent : .null)
        await until { transport.count(Self.statePath) >= 3 }
        #expect(model.call.phase == .idle)
        #expect(transport.count(Self.joinPath) == 0)
        model.changeServer()
    }

    // MARK: Joining

    @Test func joinsOnceWithoutAPress() async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, json: join())
        let (model, engine) = try await paired(transport)
        #expect(model.call.phase == .idle)
        try await now(.entry("a"), transport, model)
        #expect(model.call.isActive)
        #expect(model.screen()?.showing == "call")
        await until { model.call.phase == .inCall }
        #expect(model.call.phase == .inCall)
        #expect(bodies(transport, Self.joinPath).first?["callId"] as? String == "call0")
        #expect(bodies(transport, Self.joinPath).first?["booking"] == nil)
        // Many states later it is still the one join.
        let read = transport.count(Self.statePath)
        await until { transport.count(Self.statePath) >= read + 4 }
        #expect(transport.count(Self.joinPath) == 1)
        #expect(engine.connects.count == 1)
        #expect(engine.connects.first?.microphone == false && engine.connects.first?.camera == false)
        #expect(!model.call.microphone && !model.call.camera)
        #expect(transport.count(Self.speakPath) == 0, "never without a press")
        #expect(transport.count("/api/display/call/media") == 0, "refused before somebody pressed")
        await until { transport.count("/api/display/call/alive") >= 1 }
        #expect(transport.count("/api/display/call/alive") >= 1)
        model.changeServer()
    }

    @Test(arguments: ["state-off", "state-present", "state-wall", "state-free"]) func coversEverything(fixture: String) async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, json: join())
        let (model, _) = try await paired(transport, fixture: fixture)
        #expect(model.screen()?.showing != "call")
        try await now(.entry("a"), transport, model, fixture: fixture)
        #expect(model.screen()?.showing == "call", "already while joining")
        await until { model.call.phase == .inCall }
        #expect(model.screen()?.showing == "call")
        try await now(.null, transport, model, fixture: fixture)
        #expect(model.screen()?.showing != "call", "what is due comes back")
        model.changeServer()
    }

    @Test func triesAgainAfterAFailure() async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, 0)
        transport.on(Self.joinPath, 500, json: #"{"code":"oops"}"#)
        transport.on(Self.joinPath, 409, json: #"{"code":"full"}"#)
        transport.on(Self.joinPath, json: join())
        let (model, _) = try await paired(transport, .entry("a"))
        await until { model.call.phase == .inCall }
        #expect(model.call.phase == .inCall)
        #expect(!model.call.retrying)
        #expect(transport.count(Self.joinPath) == 4)
        model.changeServer()
    }

    @Test func stopsTryingWhenTheEntryGoes() async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, 503, json: #"{"code":"oops"}"#)
        let (model, engine) = try await paired(transport, .entry("a"))
        await until { model.call.retrying }
        #expect(model.call.phase == .joining)
        try await now(.null, transport, model)
        #expect(model.call.phase == .ended(.ended))
        #expect(model.call.endedSent)
        let tries = transport.count(Self.joinPath)
        try await Task.sleep(for: .milliseconds(60))
        #expect(transport.count(Self.joinPath) == tries)
        #expect(engine.connects.isEmpty)
        #expect(transport.count(Self.leavePath) == 0, "the server ended it itself")
        model.changeServer()
    }

    @Test func givesUpAfterThreeMinutes() async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, 0)
        let (model, _) = try await paired(transport, .entry("a"), deadline: 80)
        await until { model.call.phase == .ended(.ended) }
        #expect(model.call.phase == .ended(.ended))
        model.changeServer()
    }

    @Test func outcomes() {
        #expect(SentOutcome.decide(.unreachable(.timedOut), listens: false) == .again(after: 10))
        #expect(SentOutcome.decide(.status(429, code: nil, retryAfter: 25), listens: false) == .again(after: 25))
        #expect(SentOutcome.decide(.status(410, code: "ended", retryAfter: nil), listens: false) == .end(.ended))
        #expect(SentOutcome.decide(.status(403, code: "not_allowed", retryAfter: nil), listens: false) == .end(.notAllowed))
        #expect(SentOutcome.decide(.status(428, code: "consent", retryAfter: nil), listens: false) == .askConsent)
        #expect(SentOutcome.decide(.status(428, code: "consent", retryAfter: nil), listens: true) == .again(after: 10), "a display of one's own is never asked")
    }

    // MARK: Another id, another call

    @Test func anotherIdIsAnotherCallAlsoOfTheSameCall() async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, json: join())
        let (model, engine) = try await paired(transport, .entry("a"))
        await until { model.call.phase == .inCall }
        try await now(.entry("b"), transport, model)
        #expect(model.call.sent?.id == "b")
        await until { model.call.phase == .inCall && engine.connects.count == 2 }
        #expect(model.call.phase == .inCall)
        #expect(model.call.callId == "call0")
        #expect(transport.count(Self.joinPath) == 2)
        #expect(engine.disconnects >= 1)
        #expect(transport.count(Self.leavePath) == 0, "leave would end the new one")
        model.changeServer()
    }

    @Test func leavesTheRoomsOwnCallFirst() async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, json: CallModelTests.join)
        let (model, engine) = try await paired(transport)
        model.call.openLobby(booking: model.state?.room?.current)
        model.call.join()
        await until { model.call.phase == .inCall }
        model.call.toggleMicrophone()
        #expect(model.call.microphone)
        transport.replace(Self.joinPath, json: join("call1"))
        try await now(.entry("a", callId: "call1"), transport, model)
        #expect(!model.call.microphone, "off again with the new call")
        await until { model.call.phase == .inCall && engine.connects.count == 2 }
        #expect(model.call.callId == "call1")
        #expect(engine.connects.last?.token == "jwt-call1")
        #expect(engine.connects.last?.microphone == false)
        model.changeServer()
    }

    // MARK: The end

    @Test func endedHereItIsNotJoinedAgain() async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, json: join())
        let (model, engine) = try await paired(transport, .entry("a"))
        await until { model.call.phase == .inCall }
        model.call.leave()
        await until { transport.count(Self.leavePath) == 1 }
        #expect(bodies(transport, Self.leavePath).first?["callId"] as? String == "call0")
        #expect(model.call.phase == .ended(.left))
        #expect(model.call.endedSent)
        // The state still names it for a while.
        let read = transport.count(Self.statePath)
        await until { transport.count(Self.statePath) >= read + 4 }
        #expect(transport.count(Self.joinPath) == 1)
        #expect(engine.connects.count == 1)
        // A new sending of the same call is a new one.
        try await now(.entry("b"), transport, model)
        await until { model.call.phase == .inCall }
        #expect(transport.count(Self.joinPath) == 2)
        model.changeServer()
    }

    @Test func endsBeforeItHasJoined() async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, 503, json: #"{"code":"oops"}"#)
        let (model, _) = try await paired(transport, .entry("a"))
        await until { model.call.retrying }
        model.call.cancel()
        await until { transport.count(Self.leavePath) == 1 }
        #expect(bodies(transport, Self.leavePath).first?["callId"] as? String == "call0")
        let tries = transport.count(Self.joinPath)
        try await Task.sleep(for: .milliseconds(80))
        #expect(transport.count(Self.joinPath) == tries)
        model.changeServer()
    }

    @Test(arguments: ["event", "410", "null"]) func overOnTheServer(how: String) async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, json: join())
        let (model, engine) = try await paired(transport, .entry("a"))
        await until { model.call.phase == .inCall }
        switch how {
        case "event": model.call.handle(try JSONDecoder.display.decode(CallEvent.self, from: Data(#"{"callId":"call0","type":"ended"}"#.utf8)))
        case "410": transport.replace("/api/display/call/alive", 410, json: #"{"code":"ended"}"#)
        default: try await now(.null, transport, model)
        }
        await until { model.call.phase == .ended(.ended) }
        #expect(model.call.phase == .ended(.ended))
        #expect(model.call.endedSent)
        await until { engine.disconnects >= 1 }
        #expect(engine.disconnects >= 1)
        #expect(transport.count(Self.leavePath) == 0)
        let read = transport.count(Self.statePath)
        await until { transport.count(Self.statePath) >= read + 3 }
        #expect(transport.count(Self.joinPath) == 1, "the same id is not joined again")
        model.changeServer()
    }

    // MARK: A recorded call

    @Test func aRecordedCallAsksAndJoinsAfterAYes() async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, 428, json: #"{"code":"consent"}"#)
        transport.on(Self.joinPath, json: join(recording: #"{"status":"recording","kind":"av","by":"Anna"}"#))
        let (model, engine) = try await paired(transport, .entry("a"))
        await until { model.call.phase == .consent }
        #expect(model.call.sent?.sender == "Anna Berg")
        // While the question is open nothing is joined by itself.
        let read = transport.count(Self.statePath)
        await until { transport.count(Self.statePath) >= read + 4 }
        #expect(model.call.phase == .consent)
        #expect(transport.count(Self.joinPath) == 1)
        #expect(engine.connects.isEmpty)
        model.call.join()
        await until { model.call.phase == .inCall }
        #expect(model.call.phase == .inCall)
        #expect(bodies(transport, Self.joinPath).last?["consent"] as? Bool == true)
        #expect(bodies(transport, Self.joinPath).last?["callId"] as? String == "call0")
        #expect(model.call.recording)
        model.changeServer()
    }

    @Test func aNoEndsTheSending() async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, 428, json: #"{"code":"consent"}"#)
        let (model, engine) = try await paired(transport, .entry("a"))
        await until { model.call.phase == .consent }
        model.call.cancel()
        await until { transport.count(Self.leavePath) == 1 }
        #expect(transport.count(Self.leavePath) == 1)
        try await Task.sleep(for: .milliseconds(80))
        #expect(transport.count(Self.joinPath) == 1)
        #expect(engine.connects.isEmpty)
        model.changeServer()
    }

    @Test func theQuestionEndsWithTheEntry() async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, 428, json: #"{"code":"consent"}"#)
        let (model, _) = try await paired(transport, .entry("a"))
        await until { model.call.phase == .consent }
        try await now(.null, transport, model)
        #expect(model.call.phase == .ended(.ended))
        model.changeServer()
    }

    // MARK: Microphone and camera

    @Test func onlyAPressAsksToSpeak() async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, json: join())
        transport.on(Self.speakPath, json: Self.speak)
        let (model, engine) = try await paired(transport, .entry("a"))
        let call = model.call
        await until { call.phase == .inCall }
        #expect(call.offersMedia && call.microphoneUsable && call.cameraUsable, "both buttons, although nothing may be sent yet")
        #expect(!call.listenOnly, "not a webinar")
        engine.canPublish = false
        engine.rightAfter = 3
        call.toggleMicrophone()
        #expect(call.askingToSpeak)
        #expect(!call.microphone)
        await until { call.microphone }
        #expect(call.microphone && call.sendsMicrophone)
        #expect(!call.camera, "only what was pressed")
        #expect(engine.microphone == [true])
        #expect(engine.connects.count == 1, "the running connection stays")
        #expect(transport.count(Self.speakPath) == 1)
        await until { transport.count("/api/display/call/media") >= 1 }
        #expect(bodies(transport, "/api/display/call/media").last?["mic"] as? Bool == true)
        // Allowed once: off, on and the camera need no more asking.
        call.toggleMicrophone()
        call.toggleMicrophone()
        call.toggleCamera()
        #expect(call.camera)
        #expect(transport.count(Self.speakPath) == 1)
        model.changeServer()
    }

    @Test func connectsAnewWhenTheRightDoesNotArrive() async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, json: join())
        transport.on(Self.speakPath, json: Self.speak)
        let (model, engine) = try await paired(transport, .entry("a"))
        let call = model.call
        await until { call.phase == .inCall }
        engine.canPublish = false
        call.toggleCamera()
        await until { call.camera }
        #expect(call.camera && !call.microphone)
        #expect(call.phase == .inCall)
        #expect(engine.connects.count == 2)
        #expect(engine.connects.last?.token == "jwt-speak")
        #expect(engine.connects.last?.camera == false, "on only after the connection stands")
        #expect(engine.camera == [true])
        #expect(engine.microphone.isEmpty)
        #expect(transport.count(Self.joinPath) == 1)
        model.changeServer()
    }

    @Test func aBrokenConnectionDoesNotAskToSpeak() async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, json: join())
        transport.on(Self.speakPath, json: Self.speak)
        let (model, engine) = try await paired(transport, .entry("a"))
        await until { model.call.phase == .inCall }
        model.call.handle(CallEngineEvent.disconnected(final: false))
        await until { engine.connects.count == 2 && model.call.phase == .inCall }
        #expect(engine.connects.last?.microphone == false)
        #expect(transport.count(Self.speakPath) == 0)
        #expect(transport.count(Self.joinPath) == 1)
        model.changeServer()
    }

    /// The answer to a recording that starts during the call is a fresh
    /// `call/join`: it closes the sending again.
    @Test func aFreshJoinClosesTheSendingAgain() async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, json: join())
        transport.on(Self.speakPath, json: Self.speak)
        let (model, engine) = try await paired(transport, .entry("a"))
        let call = model.call
        await until { call.phase == .inCall }
        call.toggleMicrophone()
        await until { call.microphone }
        call.handle(try Fixture.decode(CallEvent.self, "event-recording-asking"))
        #expect(call.askingConsent)
        call.answerConsent(true)
        await until { !call.microphone }
        #expect(!call.microphone && !call.sendsMicrophone)
        // The connection follows in a task of its own.
        await until { engine.microphone.last == false }
        #expect(engine.microphone.last == false)
        #expect(call.offersMedia && call.microphoneUsable && !call.listenOnly, "a press may switch it on again")
        #expect(transport.count(Self.speakPath) == 1)
        call.toggleMicrophone()
        await until { call.microphone }
        #expect(transport.count(Self.speakPath) == 2)
        model.changeServer()
    }

    @Test(arguments: [403, 500]) func refusedNothingGoesOn(status: Int) async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, json: join())
        transport.on(Self.speakPath, status, json: #"{"code":"not_allowed"}"#)
        let (model, engine) = try await paired(transport, .entry("a"))
        await until { model.call.phase == .inCall }
        model.call.toggleMicrophone()
        await until { model.call.speakProblem != nil }
        #expect(model.call.speakProblem == (status == 403 ? .notAllowed : .failed))
        #expect(!model.call.microphone && !model.call.askingToSpeak)
        #expect(engine.microphone.isEmpty)
        #expect(model.call.phase == .inCall)
        model.changeServer()
    }

    @Test func leavingWhileAskingSwitchesNothingOn() async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, json: join())
        transport.on(Self.speakPath, json: Self.speak)
        let (model, engine) = try await paired(transport, .entry("a"))
        await until { model.call.phase == .inCall }
        engine.canPublish = false
        model.call.toggleMicrophone()
        await until { transport.count(Self.speakPath) == 1 }
        model.call.leave()
        await until { model.call.phase == .ended(.left) }
        try await Task.sleep(for: .milliseconds(150))
        #expect(engine.microphone.isEmpty)
        #expect(engine.connects.count == 1)
        #expect(!model.call.microphone)
        model.changeServer()
    }

    @Test func closedWhileSwitchingOnItGoesOffAgain() async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, json: join())
        transport.on(Self.speakPath, json: Self.speak)
        let (model, engine) = try await paired(transport, .entry("a"))
        await until { model.call.phase == .inCall }
        engine.slow = true
        model.call.toggleMicrophone()
        await until { engine.microphone == [true] }
        model.call.leave()
        await until { engine.microphone.last == false }
        #expect(engine.microphone.last == false)
        #expect(!model.call.microphone)
        model.changeServer()
    }

    // MARK: Displays that only watch

    @Test func nobodyMaySpeak() async throws {
        let transport = FakeTransport()
        transport.on(Self.joinPath, json: join(speak: false))
        let (model, engine) = try await paired(transport, .entry("a"))
        await until { model.call.phase == .inCall }
        #expect(model.call.onlyWatches && !model.call.offersMedia)
        model.call.toggleMicrophone()
        model.call.toggleCamera()
        try await Task.sleep(for: .milliseconds(30))
        #expect(!model.call.microphone && !model.call.camera)
        #expect(transport.count(Self.speakPath) == 0)
        #expect(engine.microphone.allSatisfy { !$0 } && engine.camera.allSatisfy { !$0 })
        model.changeServer()
    }

    @Test func aDisplayWithoutARoom() async throws {
        let transport = FakeTransport()
        // Even if the server said so, a display of one's own never speaks.
        transport.on(Self.joinPath, json: join(speak: true))
        let (model, _) = try await paired(transport, .entry("a", listens: true), fixture: "state-wall")
        #expect(model.state?.room == nil)
        await until { model.call.phase == .inCall }
        #expect(model.call.phase == .inCall)
        #expect(model.screen()?.showing == "call")
        #expect(model.call.onlyWatches)
        model.call.handle(try Fixture.decode(CallEvent.self, "event-recording-asking"))
        #expect(!model.call.askingConsent, "never asked")
        model.call.handle(try Fixture.decode(CallEvent.self, "event-recording-recording"))
        #expect(model.call.recording, "but it says that the call is recorded")
        model.changeServer()
    }
}
