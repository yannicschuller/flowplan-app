import XCTest

/// A call that somebody sends to the display (displays.md §8, #1518), with
/// the Siri Remote against the running mock with a media server, as
/// CallUITests:
///   livekit-server --dev &
///   LIVEKIT_URL=ws://<address>:7880 LIVEKIT_KEY=devkey LIVEKIT_SECRET=secret node tools/display-mock.mjs 4400 &
///   TEST_RUNNER_FLOWPLAN_MOCK=http://localhost:4400 xcodebuild … -scheme FlowplanUITests -only-testing:FlowplanUITests/SentCallUITests test
/// TEST_RUNNER_FLOWPLAN_APPEARANCE=light shows everything in the light
/// appearance; TEST_RUNNER_FLOWPLAN_SHOTS=<folder> saves screenshots there.
@MainActor
final class SentCallUITests: XCTestCase {
    private let environment = ProcessInfo.processInfo.environment
    private let remote = XCUIRemote.shared

    private var appearance: String { environment["FLOWPLAN_APPEARANCE"] == "light" ? "light" : "dark" }

    @discardableResult
    private func mock(_ path: String) throws -> [String: Any] {
        let base = try XCTUnwrap(environment["FLOWPLAN_MOCK"])
        let data = try Data(contentsOf: XCTUnwrap(URL(string: base + path)))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    /// How often the display joined, asked to speak and left.
    private func asked(_ what: String) throws -> Int? { (try mock("/mock")["sentLog"] as? [String: Any])?[what] as? Int }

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

    private func any(_ app: XCUIApplication, _ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }

    /// All of it is on the screen, not only in the tree.
    private func visible(_ element: XCUIElement, _ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        let screen = app.windows.firstMatch.frame
        XCTAssert(element.exists && screen.contains(element.frame), "\(element) \(element.frame) is not on \(screen)", file: file, line: line)
    }

    private func bars(_ app: XCUIApplication, file: StaticString = #filePath, line: UInt = #line) {
        for id in ["call.sender", "call.mic.state", "call.mic", "call.camera", "call.view", "call.leave"] { visible(any(app, id), app, file: file, line: line) }
    }

    private func launch(_ paths: [String]) throws -> XCUIApplication {
        guard let base = environment["FLOWPLAN_MOCK"] else { throw XCTSkip("FLOWPLAN_MOCK names no mock") }
        guard try mock("/mock")["livekit"] as? Bool == true else { throw XCTSkip("the mock has no media server") }
        for path in ["/mock/fail/0", "/mock/on", "/mock/version/1", "/mock/kind/room", "/mock/appearance/\(appearance)", "/mock/join/ok", "/mock/speak/ok", "/mock/source/flowplan"] + paths + ["/mock/notes/hidden"] { try mock(path) }
        let app = XCUIApplication()
        app.launchArguments = ["-FlowplanServer", base]
        app.launch()
        return app
    }

    /// Joined over a presentation without a press, ended with the remote,
    /// not joined again; a new sending is.
    func testComesByItselfAndEndsHere() throws {
        let app = try launch(["/mock/scene/present"])
        XCTAssert(any(app, "present").waitForExistence(timeout: 40))
        try mock("/mock/sent/anna")
        let sender = any(app, "call.sender")
        XCTAssert(any(app, "call.mic.state").waitForExistence(timeout: 30), "in the call without a press")
        XCTAssert(sender.exists)
        XCTAssert(sender.label.contains("Anna Berg"), sender.label)
        XCTAssertFalse(app.buttons["call.mic"].hasFocus, "a stray press must not switch the microphone on")
        sleep(2)
        shot("60-sent-call")
        bars(app)
        sleep(9)
        visible(sender, app)
        XCTAssertEqual(try asked("speaks"), 0)
        remote.press(.select)
        let leave = app.buttons["call.leave"]
        XCTAssert(leave.waitForExistence(timeout: 5))
        focus(leave)
        remote.press(.select)
        XCTAssert(any(app, "call.status").waitForExistence(timeout: 5), "a word that it has ended")
        shot("61-sent-ended")
        XCTAssert(any(app, "present").waitForExistence(timeout: 15), "what is due comes back")
        XCTAssertEqual(try asked("leaves"), 1)
        XCTAssertEqual(try asked("joins"), 1)

        try mock("/mock/sent/unnamed")
        XCTAssert(any(app, "call.mic.state").waitForExistence(timeout: 30), "a new one is joined")
        XCTAssertFalse(any(app, "call.sender").label.contains("Anna"))
        sleep(1)
        shot("62-sent-unnamed")
        try mock("/mock/sent/off")
        XCTAssert(gone(any(app, "call.mic.state"), timeout: 20))
    }

    /// The microphone goes on only after a press; the media server's right
    /// arrives on the running connection, or the display connects anew.
    func testMicrophoneAfterAPress() throws {
        let app = try launch(["/mock/scene/busy"])
        XCTAssert(any(app, "room.status").waitForExistence(timeout: 40))
        for answer in ["ok", "late"] {
            try mock("/mock/speak/\(answer)")
            try mock("/mock/sent/anna")
            XCTAssert(any(app, "call.mic.state").waitForExistence(timeout: 30))
            let mic = app.buttons["call.mic"]
            XCTAssert(mic.waitForExistence(timeout: 5))
            guard mic.isEnabled else { throw XCTSkip("this simulator has no microphone") }
            let off = any(app, "call.mic.state").label
            focus(mic)
            remote.press(.select)
            let deadline = Date().addingTimeInterval(20)
            while any(app, "call.mic.state").label == off, Date() < deadline { usleep(200_000) }
            XCTAssertNotEqual(any(app, "call.mic.state").label, off, "on after a press (\(answer))")
            XCTAssertEqual(try asked("speaks"), 1)
            XCTAssertEqual(try asked("joins"), 1)
            sleep(1)
            bars(app)
            shot("63-sent-microphone-\(answer)")
            try mock("/mock/sent/off")
            XCTAssert(gone(any(app, "call.mic.state"), timeout: 20))
        }
        // Refused: a word, and it stays off.
        try mock("/mock/speak/denied")
        try mock("/mock/sent/anna")
        XCTAssert(any(app, "call.mic.state").waitForExistence(timeout: 30))
        let off = any(app, "call.mic.state").label
        focus(app.buttons["call.mic"])
        remote.press(.select)
        sleep(2)
        XCTAssertEqual(any(app, "call.mic.state").label, off)
        XCTAssert(any(app, "call.note").exists)
        shot("64-sent-refused")
        try mock("/mock/sent/off")
        try mock("/mock/speak/ok")
    }

    /// The bar fits in every language.
    func testLanguages() throws {
        let app = try launch(["/mock/scene/busy"])
        defer { _ = try? mock("/mock/lang/none") }
        let words = ["en": "Sent by", "es": "Enviado por", "fr": "Envoyé par", "hi": "ने भेजा", "pl": "Wysłane przez", "pt": "Enviado por", "ru": "Отправитель", "zh": "发送"]
        for (language, word) in words.sorted(by: { $0.key < $1.key }) {
            try mock("/mock/lang/\(language)")
            try mock("/mock/sent/anna")
            XCTAssert(any(app, "call.mic").waitForExistence(timeout: 40))
            sleep(2)
            bars(app)
            XCTAssert(any(app, "call.sender").label.contains(word), any(app, "call.sender").label)
            if ["fr", "ru"].contains(language) { shot("68-sent-\(language)") }
            try mock("/mock/sent/off")
            XCTAssert(gone(any(app, "call.mic.state"), timeout: 20))
        }
    }

    /// A recorded call asks first, on a black screen too; "no" ends it.
    func testRecordedCallAsks() throws {
        let app = try launch(["/mock/scene/off"])
        sleep(8)
        try mock("/mock/sent/recorded")
        let decline = app.buttons["consent.decline"]
        XCTAssert(decline.waitForExistence(timeout: 30))
        XCTAssert(any(app, "call.sender").label.contains("Anna Berg"))
        XCTAssert(decline.hasFocus)
        sleep(1)
        shot("65-sent-recorded")
        focus(app.buttons["consent.join"])
        remote.press(.select)
        XCTAssert(any(app, "call.recording").waitForExistence(timeout: 30), "in the call, with the sign")
        sleep(1)
        shot("66-sent-recording")
        try mock("/mock/sent/recorded")
        XCTAssert(decline.waitForExistence(timeout: 30))
        remote.press(.menu)
        XCTAssert(gone(decline))
        sleep(1)
        XCTAssertEqual(try asked("leaves"), 1)
        XCTAssertEqual(try asked("joins"), 1)
    }

    /// A display of one's own (no room): it only watches and listens.
    func testDisplayWithoutARoom() throws {
        let app = try launch(["/mock/scene/wall"])
        sleep(8)
        try mock("/mock/sent/recorded")
        XCTAssert(any(app, "call.watches").waitForExistence(timeout: 30), "joined without a question")
        XCTAssertFalse(app.buttons["call.mic"].exists)
        XCTAssertFalse(app.buttons["call.camera"].exists)
        for id in ["call.sender", "call.watches", "call.view", "call.leave"] { visible(any(app, id), app) }
        sleep(2)
        shot("67-sent-own-display")
        try mock("/mock/event/ended")
        XCTAssert(gone(any(app, "call.watches"), timeout: 20))
    }
}
