import XCTest

/// Calls and screen sharing with the Siri Remote against the running mock
/// with a media server (§8):
///   livekit-server --dev &
///   LIVEKIT_URL=ws://<address>:7880 LIVEKIT_KEY=devkey LIVEKIT_SECRET=secret node tools/display-mock.mjs 4400 &
///   lk room join --publish-demo … display-mock   (somebody else in the call)
///   TEST_RUNNER_FLOWPLAN_MOCK=http://localhost:4400 xcodebuild … -scheme FlowplanUITests -only-testing:FlowplanUITests/CallUITests test
/// The simulator has no Continuity Camera; the Mac's microphone stands in
/// for the iPhone's. Allow both first, so no system question is in the way:
///   xcrun simctl privacy <simulator> grant camera app.flowplan.mobile (and microphone)
/// With TEST_RUNNER_FLOWPLAN_SHOTS=<folder> it saves screenshots there.
@MainActor
final class CallUITests: XCTestCase {
    private let environment = ProcessInfo.processInfo.environment
    private let remote = XCUIRemote.shared

    @discardableResult
    private func mock(_ path: String) throws -> [String: Any] {
        let base = try XCTUnwrap(environment["FLOWPLAN_MOCK"])
        let data = try Data(contentsOf: XCTUnwrap(URL(string: base + path)))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func shot(_ name: String) {
        let screenshot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let folder = environment["FLOWPLAN_SHOTS"] {
            try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: folder).appendingPathComponent("\(name).png"))
        }
    }

    private func focus(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
        // Twice around: a button in another row may need a turn after a step down.
        for direction in [XCUIRemote.Button.left, .right, .up, .down, .left, .right, .up, .down] {
            for _ in 0..<6 where !element.hasFocus { remote.press(direction) }
            if element.hasFocus { return }
        }
        XCTFail("no focus on \(element)", file: file, line: line)
    }

    private func gone(_ element: XCUIElement, timeout: TimeInterval = 10) -> Bool {
        let deadline = Date().addingTimeInterval(timeout)
        while element.exists, Date() < deadline { RunLoop.current.run(until: Date().addingTimeInterval(0.2)) }
        return !element.exists
    }

    private func joinFromRoom(_ app: XCUIApplication) {
        let join = app.buttons["room.join"]
        XCTAssert(join.waitForExistence(timeout: 40), "Join now in the room view")
        focus(join)
        remote.press(.select)
    }

    func testCall() throws {
        guard let base = environment["FLOWPLAN_MOCK"] else { throw XCTSkip("FLOWPLAN_MOCK names no mock") }
        guard try mock("/mock")["livekit"] as? Bool == true else { throw XCTSkip("the mock has no media server") }
        for path in ["/mock/fail/0", "/mock/kind/room", "/mock/appearance/dark", "/mock/join/ok", "/mock/scene/busy"] { try mock(path) }
        let app = XCUIApplication()
        app.launchArguments = ["-FlowplanServer", base]
        app.launch()

        // The room view offers the call and the laptop's code.
        XCTAssert(app.buttons["room.join"].waitForExistence(timeout: 40))
        // With live notes the booking shows them; the room view has the laptop's code.
        let notesRoom = app.buttons["notes.room"]
        if notesRoom.exists {
            sleep(1)
            shot("20-notes-join")
            focus(notesRoom)
            remote.press(.select)
        }
        XCTAssert(app.descendants(matching: .any)["room.share"].waitForExistence(timeout: 5), "code and address for a laptop")
        sleep(1)
        shot("21-room-join")

        // The lobby: where camera and microphone come from.
        joinFromRoom(app)
        let lobbyJoin = app.buttons["lobby.join"]
        XCTAssert(lobbyJoin.waitForExistence(timeout: 5))
        XCTAssert(app.descendants(matching: .any)["lobby.devices"].exists)
        sleep(1)
        shot("22-lobby")
        // Back leaves the lobby, nothing was sent.
        remote.press(.menu)
        XCTAssert(gone(lobbyJoin))
        XCTAssertEqual(try mock("/mock")["call"] as? Bool, false)

        // Joining; the call nobody started waits by itself.
        try mock("/mock/join/not_started")
        joinFromRoom(app)
        XCTAssert(lobbyJoin.waitForExistence(timeout: 5))
        focus(lobbyJoin)
        remote.press(.select)
        let status = app.descendants(matching: .any)["call.status"]
        XCTAssert(status.waitForExistence(timeout: 10))
        sleep(1)
        shot("23-waiting")
        try mock("/mock/join/ok")
        let micState = app.descendants(matching: .any)["call.mic.state"]
        XCTAssert(micState.waitForExistence(timeout: 30), "in the call after the start")
        XCTAssertEqual(try mock("/mock")["call"] as? Bool, true)
        sleep(4)
        shot("24-call")

        // Captions for 6 seconds.
        try mock("/mock/event/caption")
        sleep(1)
        shot("25-captions")

        // The bar hides; the microphone's state stays; a press brings it back.
        sleep(9)
        XCTAssertFalse(app.buttons["call.leave"].exists)
        XCTAssert(micState.exists)
        shot("26-bar-hidden")
        remote.press(.select)
        let leave = app.buttons["call.leave"]
        XCTAssert(leave.waitForExistence(timeout: 3))

        // Gallery and speaker view.
        let view = app.buttons["call.view"]
        focus(view)
        remote.press(.select)
        sleep(2)
        shot("27-speaker")
        remote.press(.select)

        // Back never leaves the call.
        remote.press(.menu)
        remote.press(.menu)
        XCTAssert(micState.exists)

        // Leave.
        remote.press(.select)
        XCTAssert(leave.waitForExistence(timeout: 3))
        focus(leave)
        remote.press(.select)
        XCTAssert(gone(micState))
        sleep(1)
        XCTAssertEqual(try mock("/mock")["call"] as? Bool, false)
        shot("28-left")

        // A recorded call asks first, and shows the mark all the time.
        try mock("/mock/scene/recording")
        joinFromRoom(app)
        XCTAssert(lobbyJoin.waitForExistence(timeout: 5))
        focus(lobbyJoin)
        remote.press(.select)
        let agree = app.buttons["consent.join"]
        XCTAssert(agree.waitForExistence(timeout: 10))
        XCTAssert(app.buttons["consent.decline"].hasFocus, "the safe answer has the focus")
        shot("29-consent")
        focus(agree)
        remote.press(.select)
        let recording = app.descendants(matching: .any)["call.recording"]
        XCTAssert(recording.waitForExistence(timeout: 30))
        sleep(10)
        XCTAssert(recording.exists, "still there when the bar is gone")
        shot("30-recording")

        // The call ends at the server: the room leaves by itself.
        try mock("/mock/event/ended")
        XCTAssert(gone(recording, timeout: 30))
        sleep(2)
        shot("31-ended")
    }

    func testShare() throws {
        guard let base = environment["FLOWPLAN_MOCK"] else { throw XCTSkip("FLOWPLAN_MOCK names no mock") }
        guard try mock("/mock")["livekit"] as? Bool == true else { throw XCTSkip("the mock has no media server") }
        for path in ["/mock/fail/0", "/mock/kind/room", "/mock/appearance/dark", "/mock/scene/share"] { try mock(path) }
        let app = XCUIApplication()
        app.launchArguments = ["-FlowplanServer", base]
        app.launch()

        // Full screen; a press shows "End sharing", which ends it.
        let stop = app.buttons["share.stop"]
        XCTAssert(stop.waitForExistence(timeout: 40))
        sleep(4)
        shot("32-share")
        sleep(9)
        XCTAssertFalse(stop.exists, "the button hides")
        shot("33-share-clean")
        remote.press(.menu)
        XCTAssert(stop.waitForExistence(timeout: 3), "Back shows it, never leaves")
        focus(stop)
        remote.press(.select)
        XCTAssert(app.buttons["room.join"].waitForExistence(timeout: 20), "back in the room view or the notes")
        XCTAssertEqual(try mock("/mock")["scene"] as? String, "busy")
    }
}
