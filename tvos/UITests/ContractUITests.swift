import XCTest

/// What the contract settled last (displays.md, 22 December), with the Siri
/// Remote against the running mock with a media server, as CallUITests:
///   livekit-server --dev &
///   LIVEKIT_URL=ws://<address>:7880 LIVEKIT_KEY=devkey LIVEKIT_SECRET=secret node tools/display-mock.mjs 4400 &
///   TEST_RUNNER_FLOWPLAN_MOCK=http://localhost:4400 xcodebuild … -scheme FlowplanUITests -only-testing:FlowplanUITests/ContractUITests test
/// TEST_RUNNER_FLOWPLAN_APPEARANCE=light shows everything in the light
/// appearance; TEST_RUNNER_FLOWPLAN_SHOTS=<folder> saves screenshots there.
@MainActor
final class ContractUITests: XCTestCase {
    private let environment = ProcessInfo.processInfo.environment
    private let remote = XCUIRemote.shared

    private var appearance: String { environment["FLOWPLAN_APPEARANCE"] == "light" ? "light" : "dark" }

    @discardableResult
    private func mock(_ path: String) throws -> [String: Any] {
        let base = try XCTUnwrap(environment["FLOWPLAN_MOCK"])
        let data = try Data(contentsOf: XCTUnwrap(URL(string: base + path)))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func shot(_ name: String) {
        let screenshot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = "\(name)-\(appearance)"
        attachment.lifetime = .keepAlways
        add(attachment)
        if let folder = environment["FLOWPLAN_SHOTS"] {
            try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: folder).appendingPathComponent("\(name)-\(appearance).png"))
        }
    }

    private func focus(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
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

    private func launch(_ paths: [String]) throws -> XCUIApplication {
        guard let base = environment["FLOWPLAN_MOCK"] else { throw XCTSkip("FLOWPLAN_MOCK names no mock") }
        guard try mock("/mock")["livekit"] as? Bool == true else { throw XCTSkip("the mock has no media server") }
        for path in ["/mock/fail/0", "/mock/on", "/mock/version/1", "/mock/kind/room", "/mock/appearance/\(appearance)", "/mock/join/ok", "/mock/source/flowplan"] + paths + ["/mock/notes/hidden"] { try mock(path) }
        let app = XCUIApplication()
        app.launchArguments = ["-FlowplanServer", base]
        app.launch()
        return app
    }

    private func joinCall(_ app: XCUIApplication) {
        let join = app.buttons["room.join"]
        XCTAssert(join.waitForExistence(timeout: 40), "Join now in the room view")
        focus(join)
        remote.press(.select)
        let lobbyJoin = app.buttons["lobby.join"]
        XCTAssert(lobbyJoin.waitForExistence(timeout: 5))
        focus(lobbyJoin)
        remote.press(.select)
        XCTAssert(app.descendants(matching: .any)["call.mic.state"].waitForExistence(timeout: 30), "in the call")
    }

    /// 1. A recording that starts during the call asks the room; the
    /// answer goes to the server; null takes the sign away (§8).
    func testRecordingDuringTheCall() throws {
        let app = try launch(["/mock/scene/busy"])
        joinCall(app)
        let sign = app.descendants(matching: .any)["call.recording"]
        XCTAssertFalse(sign.exists)

        try mock("/mock/event/recording-ask")
        let question = app.descendants(matching: .any)["recording.question"]
        XCTAssert(question.waitForExistence(timeout: 10), "the room is asked")
        let agree = app.buttons["recording.agree"]
        let decline = app.buttons["recording.decline"]
        XCTAssert(decline.hasFocus, "the safe answer has the focus")
        XCTAssertFalse(sign.exists, "a question is not a recording yet")
        sleep(1)
        shot("40-recording-question")
        focus(agree)
        remote.press(.select)
        XCTAssert(gone(question))
        XCTAssert(sign.waitForExistence(timeout: 10), "recorded: the sign")
        XCTAssertEqual(try mock("/mock")["consents"] as? [Bool], [true])
        XCTAssertEqual(try mock("/mock")["call"] as? Bool, true, "still in the call")
        sleep(10)
        XCTAssert(sign.exists, "still there when the bar is gone")
        shot("41-recording-sign")

        // Stopping keeps it, null takes it away.
        try mock("/mock/event/recording-stop")
        sleep(1)
        XCTAssert(sign.exists)
        try mock("/mock/event/recording-off")
        XCTAssert(gone(sign), "no recording any more")

        // Asked again; Back is "no".
        try mock("/mock/event/recording-ask")
        XCTAssert(question.waitForExistence(timeout: 10))
        remote.press(.menu)
        XCTAssert(gone(question))
        XCTAssertEqual(try mock("/mock")["consents"] as? [Bool], [true, false])
        XCTAssertFalse(sign.exists)

        // Another display of the room takes over: this one leaves.
        try mock("/mock/event/takeover")
        XCTAssert(gone(app.descendants(matching: .any)["call.mic.state"], timeout: 20))
        XCTAssertEqual(try mock("/mock")["call"] as? Bool, true, "the other display stays in the call")
    }

    /// 2. "Join" in the corner of a presentation for 20 seconds, and again
    /// after a press; the lobby opens over it (§3).
    func testJoinOverAPresentation() throws {
        let app = try launch(["/mock/scene/present"])
        let offer = app.buttons["offer.join"]
        XCTAssert(app.descendants(matching: .any)["present"].waitForExistence(timeout: 40))
        XCTAssert(offer.waitForExistence(timeout: 10), "Join in the corner")
        sleep(2)
        shot("42-present-join")
        XCTAssert(gone(offer, timeout: 25), "gone after 20 seconds")
        // A press: the slide moves, and the offer is back.
        remote.press(.right)
        XCTAssert(offer.waitForExistence(timeout: 5), "back after a press")
        sleep(1)
        XCTAssertEqual(try mock("/mock")["slide"] as? Int, 1, "right still moves the slides")
        // While shown, right still moves the slides.
        remote.press(.right)
        sleep(1)
        XCTAssertEqual(try mock("/mock")["slide"] as? Int, 2)
        XCTAssert(offer.hasFocus)
        remote.press(.select)
        let lobbyJoin = app.buttons["lobby.join"]
        XCTAssert(lobbyJoin.waitForExistence(timeout: 5), "the lobby over the presentation")
        remote.press(.menu)
        XCTAssert(gone(lobbyJoin))
        XCTAssert(app.descendants(matching: .any)["present"].waitForExistence(timeout: 5), "the presentation is back")
        XCTAssertEqual(try mock("/mock")["slide"] as? Int, 2, "at its slide")

        // A laptop's screen: Join next to End sharing.
        try mock("/mock/scene/share")
        XCTAssert(app.buttons["share.stop"].waitForExistence(timeout: 30))
        XCTAssert(offer.waitForExistence(timeout: 10), "Join over the laptop's screen")
        sleep(3)
        shot("43-share-join")
        focus(offer)
        remote.press(.select)
        XCTAssert(lobbyJoin.waitForExistence(timeout: 5))
        focus(lobbyJoin)
        remote.press(.select)
        XCTAssert(app.descendants(matching: .any)["call.mic.state"].waitForExistence(timeout: 30), "in the call; the laptop moves into it")
        try mock("/mock/event/ended")
    }

    /// The screens of the other changes, for the pull request: the
    /// laptop's code in two groups, a webinar, an external calendar.
    func testScreens() throws {
        let app = try launch(["/mock/scene/busy"])
        let share = app.descendants(matching: .any)["room.share"]
        XCTAssert(share.waitForExistence(timeout: 40))
        let code = try XCTUnwrap(try mock("/mock")["share"] as? String)
        XCTAssert(share.label.contains("\(code.prefix(4)) \(code.suffix(4))"), "the code in two groups: \(share.label)")
        sleep(1)
        shot("44-share-code")
        // A new code at expiresAt.
        try mock("/mock/sharecode/3")
        let next = try XCTUnwrap(try mock("/mock")["share"] as? String)
        sleep(6)
        let newer = try XCTUnwrap(try mock("/mock")["share"] as? String)
        XCTAssertNotEqual(next, newer)
        XCTAssert(share.label.contains("\(newer.prefix(4)) \(newer.suffix(4))"), "read again at expiresAt: \(share.label)")

        // A webinar: said in words.
        try mock("/mock/join/listeners")
        XCTAssert(app.descendants(matching: .any)["room.join.listen"].waitForExistence(timeout: 10))
        sleep(1)
        shot("45-webinar-room")
        let join = app.buttons["room.join"]
        focus(join)
        remote.press(.select)
        let lobbyJoin = app.buttons["lobby.join"]
        XCTAssert(lobbyJoin.waitForExistence(timeout: 5))
        XCTAssertFalse(app.switches["lobby.microphone"].exists, "nothing to switch on")
        sleep(1)
        shot("46-webinar-lobby")
        focus(lobbyJoin)
        remote.press(.select)
        XCTAssert(app.descendants(matching: .any)["call.listening"].waitForExistence(timeout: 30))
        sleep(2)
        shot("47-webinar-call")
        try mock("/mock/event/ended")
        XCTAssert(gone(app.descendants(matching: .any)["call.listening"], timeout: 20))
        XCTAssert(gone(app.descendants(matching: .any)["call.status"], timeout: 20), "the sentence after the end goes")
        try mock("/mock/join/ok")

        // An external calendar: no check-in, end or extend.
        try mock("/mock/source/external")
        XCTAssert(gone(app.buttons["room.end"], timeout: 10))
        sleep(2)
        XCTAssertFalse(app.buttons["room.end"].exists)
        XCTAssertFalse(app.buttons["room.extend.15"].exists)
        XCTAssertFalse(app.buttons["room.join"].exists)
        shot("48-external")
        try mock("/mock/source/flowplan")

        // A state of a newer version: the last view stays, a line says why.
        try mock("/mock/version/2")
        XCTAssert(app.descendants(matching: .any)["display.update"].waitForExistence(timeout: 10))
        XCTAssert(app.descendants(matching: .any)["room.status"].exists, "the last view stays")
        sleep(1)
        shot("49-update")
        try mock("/mock/version/1")
        XCTAssert(gone(app.descendants(matching: .any)["display.update"], timeout: 10))

        // Displays switched off: nothing of the old content.
        try mock("/mock/off")
        XCTAssert(app.descendants(matching: .any)["display.off"].waitForExistence(timeout: 70))
        XCTAssertFalse(app.descendants(matching: .any)["room.status"].exists)
        shot("50-displays-off")
        try mock("/mock/on")
    }
}
