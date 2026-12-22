import XCTest

/// Another laptop that shares its screen (displays.md §8) and a slide that
/// changes while it is presented (§7), against the running mock.
///   node tools/display-mock.mjs 4400 &
///   TEST_RUNNER_FLOWPLAN_MOCK=http://localhost:4400 xcodebuild … -scheme FlowplanUITests -only-testing:FlowplanUITests/ShareSlidesUITests test
/// testAnotherLaptop needs the mock with a media server (as CallUITests) and
/// somebody who publishes in the rooms display-mock and share-<n>.
/// With TEST_RUNNER_FLOWPLAN_SHOTS=<folder> it saves screenshots there.
@MainActor
final class ShareSlidesUITests: XCTestCase {
    private let environment = ProcessInfo.processInfo.environment

    @discardableResult
    private func mock(_ path: String) throws -> [String: Any] {
        let base = try XCTUnwrap(environment["FLOWPLAN_MOCK"])
        let data = try Data(contentsOf: XCTUnwrap(URL(string: base + path)))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func count(_ what: String, _ kind: String) throws -> Int { (try mock("/mock")[what] as? [String: Any])?[kind] as? Int ?? -1 }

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

    private func launch(_ paths: [String]) throws -> XCUIApplication {
        guard let base = environment["FLOWPLAN_MOCK"] else { throw XCTSkip("FLOWPLAN_MOCK names no mock") }
        for path in ["/mock/fail/0", "/mock/slow/0", "/mock/kind/room", "/mock/appearance/dark", "/mock/content/normal", "/mock/slide/original"] + paths { try mock(path) }
        let app = XCUIApplication()
        app.launchArguments = ["-FlowplanServer", base]
        app.launch()
        return app
    }

    private func label(_ app: XCUIApplication, _ text: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }

    func testAnotherLaptop() throws {
        guard environment["FLOWPLAN_MOCK"] != nil else { throw XCTSkip("FLOWPLAN_MOCK names no mock") }
        guard try mock("/mock")["livekit"] as? Bool == true else { throw XCTSkip("the mock has no media server") }
        let app = try launch(["/mock/sharetoken/3600", "/mock/scene/share"])
        XCTAssert(app.buttons["share.stop"].waitForExistence(timeout: 40))
        sleep(6)
        shot("70-share-first")
        let full = try count("stateReads", "full")
        try mock("/mock/laptop/Mara")
        XCTAssert(label(app, "Laptop von Mara").waitForExistence(timeout: 10), "the other laptop's name")
        sleep(8)
        shot("71-share-second")
        XCTAssertEqual(try count("stateReads", "full"), full, "a valid token needs no full read")
    }

    /// The shown slide is asked for every 60 seconds.
    func testAChangedSlide() throws {
        let app = try launch(["/mock/scene/present"])
        XCTAssert(app.staticTexts["Quartalsbericht"].waitForExistence(timeout: 40))
        shot("72-slide-before")
        try mock("/mock/slide/Neue%20Zahlen")
        var emptied = 0
        let deadline = Date().addingTimeInterval(80)
        while !app.staticTexts["Neue Zahlen"].exists, Date() < deadline {
            // Either the old one or the new one, never an empty screen.
            if !app.staticTexts["Quartalsbericht"].exists, !app.staticTexts["Neue Zahlen"].exists { emptied += 1 }
            RunLoop.current.run(until: Date().addingTimeInterval(0.1))
        }
        XCTAssert(app.staticTexts["Neue Zahlen"].exists, "the new content, without any event")
        XCTAssertEqual(emptied, 0)
        shot("73-slide-after")
        try mock("/mock/slide/original")
    }

    /// A whiteboard's new picture is loaded before it takes the old one's place.
    func testAChangedWhiteboard() throws {
        let app = try launch(["/mock/scene/board-present"])
        XCTAssert(app.descendants(matching: .any)["present"].firstMatch.waitForExistence(timeout: 40))
        sleep(4)
        shot("74-board-before")
        try mock("/mock/slide/new")
        let fresh = try count("slideReads", "fresh")
        let deadline = Date().addingTimeInterval(75)
        while try count("slideReads", "fresh") == fresh, Date() < deadline { RunLoop.current.run(until: Date().addingTimeInterval(0.1)) }
        for frame in 0..<4 { shot("75-board-change-\(frame)") }
        sleep(2)
        shot("76-board-after")
        XCTAssertGreaterThan(try count("slideReads", "fresh"), fresh)
        try mock("/mock/slide/original")
    }
}
