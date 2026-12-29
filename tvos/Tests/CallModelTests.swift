import Foundation
import Testing
@testable import FlowplanCore

/// The call's model against a stand-in network and a stand-in media engine.
@MainActor
final class FakeEngine: CallEngine {
    var onEvent: (@MainActor (CallEngineEvent) -> Void)?
    var connects: [(url: String, token: String, microphone: Bool, camera: Bool)] = []
    var disconnects = 0
    var microphone: [Bool] = []
    var camera: [Bool] = []
    var fail = 0

    func connect(url: String, token: String, microphone: Bool, camera: Bool) async throws {
        connects.append((url, token, microphone, camera))
        if fail > 0 {
            fail -= 1
            throw URLError(.cannotConnectToHost)
        }
    }

    func disconnect() async { disconnects += 1 }
    func setMicrophone(_ on: Bool) async throws {
        microphone.append(on)
        if on, slow { try? await Task.sleep(for: .milliseconds(80)) }
    }
    /// Switching the microphone on takes a moment.
    var slow = false
    func setCamera(_ on: Bool) async throws { camera.append(on) }

    /// The right to send; with `rightAfter` it arrives after so many looks.
    var rightAfter: Int?
    private var allowed = true
    var canPublish: Bool {
        get {
            if let left = rightAfter {
                rightAfter = left - 1
                if left <= 0 { allowed = true }
            }
            return allowed
        }
        set { allowed = newValue }
    }
}

@MainActor
@Suite("Calls: joining, staying, leaving")
struct CallModelTests {
    let server = try! ServerAddress.parse("http://localhost:4400", allowLocalHTTP: true).get()
    static let join = #"{"callId":"call0","title":"Sprint-Planung","media":{"url":"ws://lk","token":"jwt1","expiresAt":9999999999999},"me":"room","publish":{"microphone":true,"camera":true,"screen":false},"captions":true,"recording":null}"#

    private func paired(_ transport: FakeTransport) async throws -> (DisplayModel, FakeEngine) {
        try transport.on("/api/display/state", fixture: "state-busy", headers: ["ETag": "\"e1\""])
        transport.on("/api/display/events", 503, json: #"{"code":"mock"}"#)
        transport.on("/api/display/heartbeat", json: #"{"ok":true}"#)
        transport.on("/api/display/call/media", json: #"{"ok":true}"#)
        transport.on("/api/display/call/leave", json: #"{"ok":true}"#)
        let defaults = UserDefaults(suiteName: "call-\(UUID().uuidString)")!
        let model = DisplayModel(
            device: DeviceInfo(model: "Apple TV (test)", appVersion: "1.4.1", build: "1040100", osVersion: "17.0", lang: "de"),
            allowLocalHTTP: true, transport: transport, store: MemoryPairingStore(Pairing(server: server, token: "fpt_x", name: "Alster")),
            preferences: DisplayPreferences(defaults: defaults),
            cache: StateCache(directory: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)),
            random: { 0.5 },
            sleep: { seconds in try await Task.sleep(for: .milliseconds(seconds == CallEnd.shownFor ? 3000 : seconds >= 15 ? 60 : 5)) }
        )
        let engine = FakeEngine()
        model.call.engine = engine
        model.call.update(devices: CallDevices(camera: true, microphone: true, pickerSupported: true))
        model.start()
        await until { model.state != nil }
        return (model, engine)
    }

    private func event(_ callId: String, _ type: String, _ name: String? = nil, _ text: String? = nil) -> CallEvent {
        let body = ["callId": callId, "type": type, "name": name, "text": text].compactMapValues { $0 }
        return try! JSONDecoder.display.decode(CallEvent.self, from: JSONSerialization.data(withJSONObject: body))
    }

    private func until(_ timeout: Duration = .seconds(5), _ condition: () -> Bool) async {
        let deadline = ContinuousClock.now + timeout
        while !condition(), ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(10)) }
    }

    private func bodies(_ transport: FakeTransport, _ path: String) -> [[String: Any]] {
        transport.requests.filter { $0.url?.path == path }.compactMap { $0.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } }
    }

    @Test func joinsFromTheLobbyAndLeaves() async throws {
        let transport = FakeTransport()
        transport.on("/api/display/call/join", json: Self.join)
        transport.on("/api/display/call/alive", json: #"{"ok":true}"#)
        let (model, engine) = try await paired(transport)
        let call = model.call
        call.openLobby(booking: model.state?.room?.current)
        #expect(call.phase == .lobby)
        #expect(!call.microphone && !call.camera, "microphone and camera start off (§8)")
        call.toggleMicrophone()
        #expect(transport.count("/api/display/call/join") == 0, "nothing is sent before Join")
        call.join()
        await until { call.phase == .inCall }
        #expect(engine.connects.first?.token == "jwt1")
        #expect(engine.connects.first?.microphone == true)
        #expect(bodies(transport, "/api/display/call/join").first?["booking"] as? String == model.state?.room?.current?.id)
        #expect(model.screen() != nil)
        // Signs of life while in the call.
        await until { transport.count("/api/display/call/alive") >= 2 }
        #expect(transport.count("/api/display/call/alive") >= 2)
        await until { transport.count("/api/display/call/media") >= 1 }
        call.leave()
        await until { transport.count("/api/display/call/leave") == 1 }
        #expect(call.phase == .ended(.left))
        #expect(engine.disconnects >= 1)
        model.changeServer()
    }

    @Test func aRecordedCallAsksFirst() async throws {
        let transport = FakeTransport()
        transport.on("/api/display/call/join", 428, json: #"{"code":"consent"}"#)
        transport.on("/api/display/call/join", json: Self.join)
        transport.on("/api/display/call/alive", json: #"{"ok":true}"#)
        let (model, engine) = try await paired(transport)
        let call = model.call
        call.openLobby(booking: model.state?.room?.current)
        call.join()
        await until { call.phase == .consent }
        #expect(call.phase == .consent)
        #expect(engine.connects.isEmpty)
        call.join()
        await until { call.phase == .inCall }
        let sent = bodies(transport, "/api/display/call/join")
        #expect(sent.count == 2)
        #expect(sent[0]["consent"] == nil)
        #expect(sent[1]["consent"] as? Bool == true)
        #expect(call.recording, "the mark stays while recorded")
        model.changeServer()
    }

    @Test func declinedConsentStaysOut() async throws {
        let transport = FakeTransport()
        transport.on("/api/display/call/join", 428, json: #"{"code":"consent"}"#)
        let (model, engine) = try await paired(transport)
        model.call.openLobby(booking: model.state?.room?.current)
        model.call.join()
        await until { model.call.phase == .consent }
        model.call.cancel()
        #expect(model.call.phase == .idle)
        #expect(engine.connects.isEmpty)
        model.changeServer()
    }

    @Test func notStartedWaitsAndTriesAgain() async throws {
        let transport = FakeTransport()
        transport.on("/api/display/call/join", 409, json: #"{"code":"not_started"}"#)
        transport.on("/api/display/call/join", 409, json: #"{"code":"not_started"}"#)
        transport.on("/api/display/call/join", json: Self.join)
        transport.on("/api/display/call/alive", json: #"{"ok":true}"#)
        let (model, _) = try await paired(transport)
        model.call.openLobby(booking: model.state?.room?.current)
        model.call.join()
        await until { model.call.phase == .waiting }
        #expect(model.call.phase == .waiting)
        await until { model.call.phase == .inCall }
        #expect(transport.count("/api/display/call/join") == 3)
        model.changeServer()
    }

    @Test func endedAt410() async throws {
        let transport = FakeTransport()
        transport.on("/api/display/call/join", json: Self.join)
        transport.on("/api/display/call/alive", 410, json: #"{"code":"ended"}"#)
        let (model, engine) = try await paired(transport)
        model.call.openLobby(booking: model.state?.room?.current)
        model.call.join()
        await until { model.call.phase == .ended(.ended) }
        #expect(model.call.phase == .ended(.ended))
        // The connection goes down in a task of its own, right after the phase.
        await until { engine.disconnects >= 1 }
        #expect(engine.disconnects >= 1)
        #expect(transport.count("/api/display/call/leave") == 0, "nothing to leave at 410")
        model.changeServer()
    }

    @Test func theMicrophoneIsNeverSwitchedOnByItself() async throws {
        let transport = FakeTransport()
        transport.on("/api/display/call/join", json: Self.join)
        transport.on("/api/display/call/alive", json: #"{"ok":true}"#)
        let (model, engine) = try await paired(transport)
        let call = model.call
        call.openLobby(booking: model.state?.room?.current)
        call.toggleMicrophone()
        call.join()
        await until { call.phase == .inCall }
        #expect(call.sendsMicrophone)
        // A moderator mutes the room.
        call.handle(.microphoneOff)
        #expect(!call.microphone)
        // The iPhone goes and comes back; a reconnect follows.
        call.update(devices: CallDevices(camera: false, microphone: false, pickerSupported: true))
        call.update(devices: CallDevices(camera: true, microphone: true, pickerSupported: true))
        call.handle(.reconnecting)
        call.handle(.reconnected)
        #expect(!call.microphone)
        #expect(!engine.microphone.contains(true))
        #expect(call.camera == false, "a camera that comes back stays off until pressed")
        // Only a press switches it on.
        call.toggleMicrophone()
        #expect(call.sendsMicrophone)
        await until { engine.microphone.last == true }
        #expect(engine.microphone.last == true)
        model.changeServer()
    }

    @Test func withoutIPhoneTheRoomIsAViewer() async throws {
        let transport = FakeTransport()
        transport.on("/api/display/call/join", json: Self.join)
        transport.on("/api/display/call/alive", json: #"{"ok":true}"#)
        let (model, engine) = try await paired(transport)
        model.call.update(devices: CallDevices(pickerSupported: false))
        model.call.openLobby(booking: model.state?.room?.current)
        #expect(model.call.devices.viewerOnly)
        model.call.join()
        await until { model.call.phase == .inCall }
        #expect(model.call.isViewer)
        #expect(engine.connects.first?.microphone == false)
        #expect(engine.connects.first?.camera == false)
        await until { !bodies(transport, "/api/display/call/media").isEmpty }
        let media = bodies(transport, "/api/display/call/media").last
        #expect(media?["mic"] as? Bool == false)
        #expect(media?["cam"] as? Bool == false)
        model.changeServer()
    }

    @Test func aBrokenConnectionReconnectsWithAFreshToken() async throws {
        let transport = FakeTransport()
        transport.on("/api/display/call/join", json: #"{"callId":"call0","media":{"url":"ws://lk","token":"old","expiresAt":1},"publish":{"microphone":true,"camera":true}}"#)
        transport.on("/api/display/call/token", json: #"{"media":{"url":"ws://lk","token":"fresh","expiresAt":9999999999999}}"#)
        transport.on("/api/display/call/alive", json: #"{"ok":true}"#)
        let (model, engine) = try await paired(transport)
        engine.fail = 1
        model.call.openLobby(booking: model.state?.room?.current)
        model.call.join()
        await until { model.call.phase == .inCall }
        // The join's token had ended already: a new one before connecting.
        #expect(engine.connects.map(\.token).allSatisfy { $0 == "fresh" })
        #expect(engine.connects.count == 2, "a failed connect tries again")
        // The engine gives up: again with a token.
        model.call.handle(.disconnected(final: false))
        #expect(model.call.phase == .reconnecting)
        await until { model.call.phase == .inCall }
        #expect(engine.connects.count == 3)
        model.call.handle(.disconnected(final: true))
        await until { model.call.phase == .ended(.ended) }
        model.changeServer()
    }

    @Test func captionsAndRecordingFromEvents() async throws {
        let transport = FakeTransport()
        transport.on("/api/display/call/join", json: Self.join)
        transport.on("/api/display/call/alive", json: #"{"ok":true}"#)
        let (model, _) = try await paired(transport)
        model.call.openLobby(booking: model.state?.room?.current)
        model.call.join()
        await until { model.call.phase == .inCall }
        #expect(!model.call.recording)
        model.handle(.call(event("call0", "captions", "Anna", "Hallo")))
        model.handle(.call(event("other", "captions", "Ben", "Falsch")))
        #expect(model.call.shownCaptions().map(\.text) == ["Hallo"])
        #expect(model.call.shownCaptions(at: Date().addingTimeInterval(7)).isEmpty)
        model.handle(.call(event("call0", "recording")))
        #expect(model.call.recording)
        model.handle(.call(event("call0", "ended")))
        await until { model.call.phase == .ended(.ended) }
        #expect(model.call.phase == .ended(.ended))
        model.changeServer()
    }

    @Test func standbyLeavesTheCall() async throws {
        let transport = FakeTransport()
        transport.on("/api/display/call/join", json: Self.join)
        transport.on("/api/display/call/alive", json: #"{"ok":true}"#)
        let (model, engine) = try await paired(transport)
        model.call.openLobby(booking: model.state?.room?.current)
        model.call.join()
        await until { model.call.phase == .inCall }
        await model.enteredBackground()
        #expect(model.call.phase == .idle)
        #expect(transport.count("/api/display/call/leave") == 1)
        #expect(engine.disconnects >= 1)
        model.changeServer()
    }

    @Test func joinedShowsTheCall() async throws {
        let transport = FakeTransport()
        transport.on("/api/display/call/join", json: Self.join)
        transport.on("/api/display/call/alive", json: #"{"ok":true}"#)
        let (model, _) = try await paired(transport)
        model.call.openLobby(booking: model.state?.room?.current)
        model.call.join()
        await until { model.call.phase == .inCall }
        var state = try #require(model.state)
        state.call = try JSONDecoder.display.decode(CallState.self, from: Data(#"{"callId":"call0","title":"Sprint-Planung","since":0}"#.utf8))
        model.apply(state, etag: nil)
        if case .call = model.screen() {} else { Issue.record("not the call: \(String(describing: model.screen()))") }
        // Another call in the state: this one is over.
        state.call = try JSONDecoder.display.decode(CallState.self, from: Data(#"{"callId":"call1","title":"Other","since":0}"#.utf8))
        model.apply(state, etag: nil)
        await until { model.call.phase == .ended(.ended) }
        #expect(model.call.phase == .ended(.ended))
        model.changeServer()
    }
}
