import Foundation
import Testing
@testable import FlowplanCore

/// What the contract settled after the app's first version (displays.md,
/// 22 December): a recording that starts during a call, "Join" over a
/// presentation or a laptop's screen, the laptop's code, webinars, external
/// calendars, a call taken over by another display, notes that only
/// announce a transcription, and an ended presentation.
@MainActor
@Suite("Contract: the last changes")
struct ContractTests {
    let server = try! ServerAddress.parse("http://localhost:4400", allowLocalHTTP: true).get()

    private func paired(_ transport: FakeTransport, state: String = "state-busy") async throws -> (DisplayModel, FakeEngine) {
        try transport.on("/api/display/state", fixture: state, headers: ["ETag": "\"e1\""])
        transport.on("/api/display/events", 503, json: #"{"code":"mock"}"#)
        transport.on("/api/display/heartbeat", json: #"{"ok":true}"#)
        transport.on("/api/display/call/media", json: #"{"ok":true}"#)
        transport.on("/api/display/call/leave", json: #"{"ok":true}"#)
        transport.on("/api/display/call/alive", json: #"{"ok":true}"#)
        transport.on("/api/display/notes", 404, json: #"{"code":"no_notes"}"#)
        let defaults = UserDefaults(suiteName: "contract-\(UUID().uuidString)")!
        let model = DisplayModel(
            device: DeviceInfo(model: "Apple TV (test)", appVersion: "1.5.0", build: "1050000", osVersion: "17.0", lang: "de"),
            allowLocalHTTP: true, transport: transport, store: MemoryPairingStore(Pairing(server: server, token: "fpt_x", name: "Alster")),
            preferences: DisplayPreferences(defaults: defaults),
            cache: StateCache(directory: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)),
            random: { 0.5 },
            sleep: { seconds in
                // The consent question's minute takes a second here, so that
                // a test can look at the question before it closes.
                let ms = seconds == CallModel.consentTimeout ? 1000 : seconds == CallEnd.shownFor ? 3000 : seconds >= 15 ? 60 : 5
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

    private func until(_ timeout: Duration = .seconds(5), _ condition: () -> Bool) async {
        let deadline = ContinuousClock.now + timeout
        while !condition(), ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(10)) }
    }

    private func bodies(_ transport: FakeTransport, _ path: String) -> [[String: Any]] {
        transport.requests.filter { $0.url?.path == path }.compactMap { $0.httpBody.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } }
    }

    private func event(_ name: String) throws -> CallEvent {
        try Fixture.decode(CallEvent.self, name)
    }

    /// A fixture as text; media tokens of the mock's answers are valid
    /// for 5 minutes from when they were written, here for ever.
    private func fixtureJSON(_ name: String) throws -> String {
        try String(decoding: Fixture.data(name), as: UTF8.self)
            .replacingOccurrences(of: #""expiresAt": \d+"#, with: #""expiresAt": 9999999999999"#, options: .regularExpression)
    }

    /// In the call of the fixture's running booking.
    private func joined(_ transport: FakeTransport, state: String = "state-busy") async throws -> (DisplayModel, FakeEngine) {
        transport.on("/api/display/call/join", json: try fixtureJSON("call-join"))
        let (model, engine) = try await paired(transport, state: state)
        model.call.openLobby(booking: model.state?.room?.current)
        model.call.toggleMicrophone()
        model.call.join()
        await until { model.call.phase == .inCall }
        #expect(model.call.phase == .inCall)
        return (model, engine)
    }

    // MARK: - 1. A recording that starts during the call (§8)

    @Test func recordingEventsDecode() throws {
        #expect(try event("event-recording-asking").recording == Recording(status: .asking, kind: .av, by: "Anna"))
        #expect(try event("event-recording-recording").recording?.status.known == .recording)
        #expect(try event("event-recording-stopping").recording?.isStopping == true)
        #expect(try event("event-recording-off").recording == nil, "null: no recording any more")
        // Without the field (an older server): a running recording.
        let bare = try JSONDecoder.display.decode(CallEvent.self, from: Data(#"{"callId":"c","type":"recording"}"#.utf8))
        #expect(bare.recording?.isRecording == true)
        // A status this app does not know is shown as recorded.
        let new = try JSONDecoder.display.decode(CallEvent.self, from: Data(#"{"callId":"c","type":"recording","recording":{"status":"paused","kind":"av"}}"#.utf8))
        #expect(new.recording?.isRecording == true)
        #expect(new.recording?.isAsking == false)
        // The join answer's recording.
        #expect(try Fixture.decode(CallJoin.self, "call-join-consent").recording?.status.known == .recording)
        #expect(try Fixture.decode(CallJoin.self, "call-join").recording == nil)
    }

    @Test func askingDuringTheCallIsAnsweredWithASecondJoin() async throws {
        let transport = FakeTransport()
        let (model, engine) = try await joined(transport)
        let call = model.call
        transport.clear("/api/display/call/join")
        transport.on("/api/display/call/join", json: try fixtureJSON("call-join-consent"))
        model.handle(.call(try event("event-recording-asking")))
        #expect(call.askingConsent, "the room is asked")
        #expect(!call.recording, "a question is not a recording yet")
        #expect(call.phase == .inCall, "the call goes on below the question")
        call.answerConsent(true)
        #expect(!call.askingConsent)
        await until { call.recording }
        let sent = bodies(transport, "/api/display/call/join")
        #expect(sent.count == 2)
        #expect(sent.last?["callId"] as? String == "call0")
        #expect(sent.last?["consent"] as? Bool == true)
        #expect(sent.last?["booking"] == nil)
        #expect(call.recordingState?.status.known == .recording)
        #expect(engine.connects.count == 1, "the running connection stays")
        #expect(engine.disconnects == 0)
        // The same recording asking again (an event that comes late) does not ask twice.
        model.handle(.call(try event("event-recording-asking")))
        #expect(!call.askingConsent)
        // Stopping keeps the sign; null takes it away.
        model.handle(.call(try event("event-recording-stopping")))
        #expect(call.recording)
        model.handle(.call(try event("event-recording-off")))
        #expect(!call.recording)
        #expect(call.recordingState == nil)
        // The next recording asks again.
        model.handle(.call(try event("event-recording-asking")))
        #expect(call.askingConsent)
        model.changeServer()
    }

    @Test func declinedDuringTheCall() async throws {
        let transport = FakeTransport()
        let (model, _) = try await joined(transport)
        let call = model.call
        transport.clear("/api/display/call/join")
        transport.on("/api/display/call/join", json: #"{"callId":"call0","media":{"url":"ws://lk","token":"jwt2","expiresAt":9999999999999},"publish":{"microphone":true,"camera":true},"recording":null}"#)
        model.handle(.call(try event("event-recording-asking")))
        call.answerConsent(false)
        await until { transport.count("/api/display/call/join") == 2 }
        await until { call.consentAnswer == nil }
        #expect(bodies(transport, "/api/display/call/join").last?["consent"] as? Bool == false)
        #expect(!call.recording)
        #expect(call.phase == .inCall)
        model.changeServer()
    }

    @Test func nobodyAnsweringIsANo() async throws {
        let transport = FakeTransport()
        let (model, _) = try await joined(transport)
        transport.clear("/api/display/call/join")
        transport.on("/api/display/call/join", json: #"{"callId":"call0","recording":null}"#)
        model.handle(.call(try event("event-recording-asking")))
        #expect(model.call.askingConsent)
        await until { transport.count("/api/display/call/join") == 2 }
        #expect(!model.call.askingConsent)
        #expect(bodies(transport, "/api/display/call/join").last?["consent"] as? Bool == false)
        model.changeServer()
    }

    @Test func aRecordingEventOutsideTheCallChangesNothing() async throws {
        let transport = FakeTransport()
        let (model, _) = try await paired(transport)
        model.handle(.call(try event("event-recording-asking")))
        #expect(!model.call.askingConsent)
        #expect(model.call.phase == .idle)
        model.changeServer()
    }

    @Test func endedWhileAskingLeavesWithoutAnAnswer() async throws {
        let transport = FakeTransport()
        let (model, _) = try await joined(transport)
        model.handle(.call(try event("event-recording-asking")))
        model.handle(.call(try event("event-ended")))
        await until { model.call.phase == .ended(.ended) }
        #expect(!model.call.askingConsent)
        #expect(transport.count("/api/display/call/join") == 1, "no answer after the end")
        model.changeServer()
    }

    // MARK: - 2. "Join" while a presentation or a laptop's screen covers the room (§3)

    @Test func joinOfferOverAPresentation() throws {
        let state = try Fixture.decode(DisplayState.self, "state-present-joinable")
        let now = state.at.date
        let screen = Screen.decide(state, now: now)
        guard case .present = screen else { Issue.record("not the presentation: \(screen)"); return }
        #expect(JoinOffer.booking(state, screen: screen, now: now, callIdle: true)?.id == state.room?.current?.id)
        #expect(JoinOffer.booking(state, screen: screen, now: now, callIdle: false) == nil, "not while in a call or the lobby")
        // The room view has its own button; only covering screens offer it in a corner.
        let busy = try Fixture.decode(DisplayState.self, "state-joinable")
        #expect(JoinOffer.booking(busy, screen: Screen.decide(busy, now: busy.at.date), now: busy.at.date, callIdle: true) == nil)
        var door = state
        door.display?.kind = Open(.door)
        #expect(JoinOffer.booking(door, screen: screen, now: now, callIdle: true) == nil, "a door does not offer to join")
        var noCalls = state
        noCalls.features?.calls = false
        #expect(JoinOffer.booking(noCalls, screen: screen, now: now, callIdle: true) == nil)
        var notYet = state
        notYet.room?.current?.join?.available = false
        notYet.room?.current?.join?.reason = "not_started"
        #expect(JoinOffer.booking(notYet, screen: screen, now: now, callIdle: true) == nil, "only when join.available")
        var external = state
        external.room?.current?.join?.kind = Open(.external)
        #expect(JoinOffer.booking(external, screen: screen, now: now, callIdle: true) == nil)
        #expect(JoinOffer.booking(state, screen: screen, now: state.room!.current!.end.date, callIdle: true) == nil, "the booking is over")
    }

    @Test func joinOfferOverALaptopsScreen() throws {
        var state = try Fixture.decode(DisplayState.self, "state-joinable")
        state.share?.active = try JSONDecoder.display.decode(ShareActive.self, from: Data(#"{"name":"Laptop von Ben","media":{"url":"ws://lk","token":"t","expiresAt":0}}"#.utf8))
        let screen = Screen.decide(state, now: state.at.date)
        guard case .share = screen else { Issue.record("not the laptop's screen: \(screen)"); return }
        #expect(JoinOffer.booking(state, screen: screen, now: state.at.date, callIdle: true) != nil)
    }

    @Test func joinOfferShowsForTwentySecondsAndAfterAPress() {
        let start = Date(timeIntervalSince1970: 1_000_000)
        #expect(!JoinOffer.visible(since: nil, now: start))
        #expect(JoinOffer.visible(since: start, now: start))
        #expect(JoinOffer.visible(since: start, now: start.addingTimeInterval(19.9)))
        #expect(!JoinOffer.visible(since: start, now: start.addingTimeInterval(20)))
    }

    @Test func joinFromTheCornerOpensTheLobby() async throws {
        let transport = FakeTransport()
        let (model, _) = try await paired(transport, state: "state-present-joinable")
        guard case .present = model.screen() else { Issue.record("not the presentation"); return }
        #expect(model.joinOfferBooking() != nil)
        #expect(model.joinOffer() == nil, "nothing until the offer starts")
        model.showJoinOffer()
        #expect(model.joinOffer()?.id == model.state?.room?.current?.id)
        #expect(model.joinOffer(at: Date().addingTimeInterval(21)) == nil, "gone after 20 seconds")
        #expect(model.joinOffer(at: Date().addingTimeInterval(21)) == nil)
        model.showJoinOffer()
        model.joinFromOffer()
        #expect(model.call.phase == .lobby)
        #expect(model.joinOfferBooking() == nil, "the lobby covers it now")
        model.call.cancel()
        // Leaving the lobby: the presentation is back, and so is the offer.
        guard case .present = model.screen() else { Issue.record("the presentation is not back"); return }
        model.changeServer()
    }

    // MARK: - 3. The laptop's code (§8)

    @Test func shareCodeInTwoGroupsAndReadAgainWhenItEnds() throws {
        let state = try Fixture.decode(DisplayState.self, "state-busy")
        let code = try #require(state.share?.code)
        #expect(code.count == 8)
        #expect(code.allSatisfy { $0.isLetter || $0.isNumber })
        #expect(PairStart.group("7K4M2QXP") == "7K4M 2QXP")
        #expect(PairStart.group(code).count == 9)
        // The state is read again a second after the code ends.
        var soon = state
        soon.share?.expiresAt = Millis(state.at + 30_000)
        soon.power?.until = nil
        soon.playlist?.until = nil
        soon.message = nil
        soon.room?.statusUntil = nil
        soon.room?.current?.checkin = nil
        #expect(abs(RefreshPlan.next(soon, now: state.at.date, fallback: 15 * 60) - 31) < 0.01)
    }

    // MARK: - 4. Webinars (§8)

    @Test func aWebinarJoinsAndOnlyListens() async throws {
        let transport = FakeTransport()
        transport.on("/api/display/call/join", json: try fixtureJSON("call-join-webinar"))
        let (model, engine) = try await paired(transport, state: "state-webinar")
        let current = try #require(model.state?.room?.current)
        #expect(current.join?.reason == "listeners_only")
        #expect(current.joinable(model.state?.features), "available stays true")
        let call = model.call
        call.openLobby(booking: current)
        #expect(call.listenOnly)
        call.toggleMicrophone()
        call.toggleCamera()
        #expect(!call.microphone && !call.camera, "nothing to switch on in a webinar")
        call.join()
        await until { call.phase == .inCall }
        #expect(call.listenOnly)
        #expect(!call.isViewer, "a webinar says so, not the viewer's sentence")
        #expect(!call.sendsMicrophone && !call.sendsCamera)
        #expect(engine.connects.first?.microphone == false)
        #expect(engine.connects.first?.camera == false)
        model.changeServer()
    }

    @Test func publishAllOffInTheAnswerIsListeningToo() async throws {
        let transport = FakeTransport()
        transport.on("/api/display/call/join", json: try fixtureJSON("call-join-webinar"))
        let (model, _) = try await paired(transport)
        model.call.openLobby(booking: model.state?.room?.current)
        #expect(!model.call.listenOnly)
        model.call.toggleMicrophone()
        model.call.join()
        await until { model.call.phase == .inCall }
        #expect(model.call.listenOnly)
        #expect(!model.call.sendsMicrophone)
        model.changeServer()
    }

    // MARK: - 5. External calendars (§4)

    @Test func externalBookingsHaveNoButtons() throws {
        let state = try Fixture.decode(DisplayState.self, "state-external")
        let room = try #require(state.room)
        #expect(room.source.known == .external)
        let info = RoomNow.evaluate(room, now: state.at.date, features: state.features, stale: false)
        let current = try #require(info.current)
        #expect(current.private)
        #expect(current.shownTitle == nil && current.shownOrganizer == nil, "private unless shown")
        #expect(!info.canCheckin)
        #expect(!info.canEnd)
        #expect(info.extendMinutes.isEmpty)
        #expect(!current.joinable(state.features))
        // Even when a field says otherwise, an external calendar's booking has none of them.
        var wrong = room
        wrong.current?.canEnd = true
        wrong.current?.canExtend = [15]
        wrong.current?.checkin = try JSONDecoder.display.decode(Checkin.self, from: Data(#"{"required":true,"done":false,"by":\#(state.at + 60_000)}"#.utf8))
        wrong.current?.join = try JSONDecoder.display.decode(Join.self, from: Data(#"{"kind":"flowplan","available":true}"#.utf8))
        let checked = RoomNow.evaluate(wrong, now: state.at.date, features: state.features, stale: false)
        #expect(checked.status == .busy)
        #expect(!checked.canCheckin && !checked.canEnd && checked.extendMinutes.isEmpty)
        #expect(checked.current?.join == nil)
    }

    // MARK: - 6. Another display of the room in the call (§3, §8)

    @Test func anotherDisplaysCallChangesNothingHere() async throws {
        let transport = FakeTransport()
        let (model, _) = try await paired(transport, state: "state-call-elsewhere")
        #expect(model.state?.call?.callId == "call0")
        guard case .room = model.screen() else { Issue.record("not the room view: \(String(describing: model.screen()))"); return }
        #expect(model.call.phase == .idle)
        #expect(model.screen()?.showing == "room")
        model.changeServer()
    }

    @Test func takenOverByAnotherDisplay() async throws {
        let transport = FakeTransport()
        let (model, engine) = try await joined(transport)
        // The state names the same call (the other display is in it now): that alone changes nothing.
        model.apply(try Fixture.decode(DisplayState.self, "state-taken-over"), etag: nil)
        #expect(model.call.phase == .inCall)
        // `ended` goes to the display before: it leaves.
        model.handle(.call(try event("event-ended")))
        await until { model.call.phase == .ended(.ended) }
        await until { engine.disconnects >= 1 }
        #expect(engine.disconnects >= 1)
        #expect(transport.count("/api/display/call/leave") == 0, "the other display stays in the call")
        model.changeServer()
    }

    // MARK: - Displays switched off, a newer state (§2, §3)

    @Test func displaysOffKeepsTheTokenAndHidesTheContent() async throws {
        let transport = FakeTransport()
        let (model, _) = try await joined(transport)
        transport.clear("/api/display/state")
        transport.on("/api/display/state", 403, json: #"{"code":"displays_off"}"#)
        await model.refreshState()
        #expect(model.displaysOff)
        #expect(model.phase == .display, "the token stays")
        await until { model.call.phase != .inCall }
        #expect(model.call.phase != .inCall, "the call is left")
        transport.clear("/api/display/state")
        try transport.on("/api/display/state", fixture: "state-busy", headers: ["ETag": "\"e2\""])
        await model.refreshState()
        #expect(!model.displaysOff, "on again with the next state")
        model.changeServer()
    }

    @Test func aNewerStateKeepsTheLastView() async throws {
        let transport = FakeTransport()
        let (model, _) = try await paired(transport)
        let before = model.state
        var newer = try Fixture.decode(DisplayState.self, "state-free")
        newer.version = 2
        model.apply(newer, etag: nil)
        #expect(model.needsUpdate)
        // Read again: the tag of the newer state, the known one comes back with 200.
        transport.clear("/api/display/state")
        transport.on("/api/display/state", json: try String(decoding: JSONEncoder().encode(newer), as: UTF8.self), headers: ["ETag": "\"v2\""])
        await model.refreshState()
        #expect(model.needsUpdate)
        transport.clear("/api/display/state")
        transport.on("/api/display/state", 304)
        await model.refreshState()
        #expect(transport.requests.last { $0.url?.path == "/api/display/state" }?.value(forHTTPHeaderField: "If-None-Match") == "\"v2\"", "the newer state's tag is kept")
        #expect(model.state == before, "the last view stays")
        model.apply(try Fixture.decode(DisplayState.self, "state-free"), etag: nil)
        #expect(!model.needsUpdate)
        #expect(model.state?.room?.status.known == .free)
        model.changeServer()
    }

    // MARK: - An ended presentation (§7)

    @Test func anEndedPresentationReadsTheState() async throws {
        var refreshed = 0
        var asked = 0
        let player = PresentModel(sleep: { _ in try await Task.sleep(for: .milliseconds(5)) })
        player.configure(
            loader: { _, _, _ in
                asked += 1
                throw APIError.status(410, code: "ended", retryAfter: nil)
            },
            mover: { _, _ in },
            refresh: { refreshed += 1 }
        )
        player.update(try JSONDecoder.display.decode(Present.self, from: Data(#"{"id":"p1","kind":"slides","count":3,"index":0}"#.utf8)))
        await until { refreshed > 0 }
        #expect(refreshed > 0, "410 ended: read the state")
        try await Task.sleep(for: .milliseconds(100))
        #expect(asked <= 3, "no slide is asked for again and again")
        player.clear()
    }

    // MARK: - Notes that only announce a transcription (§9)

    @Test func transcribingWithoutNotesShowsOnlyTheNotice() throws {
        let empty = try JSONDecoder.display.decode(Notes.self, from: Data(#"{"rev":"r","title":"","agenda":[],"tasks":[],"decisions":[],"transcribing":true,"summary":[]}"#.utf8))
        #expect(!empty.hasContent)
        #expect(empty.transcribing)
        #expect(try Fixture.decode(Notes.self, "notes").hasContent)
        let state = try Fixture.decode(DisplayState.self, "state-busy")
        guard case .room = Screen.decide(state, now: state.at.date, notes: empty.hasContent) else { Issue.record("not the room view"); return }
    }
}
