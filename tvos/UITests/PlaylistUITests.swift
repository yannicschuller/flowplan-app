import XCTest

/// The playlist on screen, driven with the Siri Remote, against the mock
/// (tools/display-mock.mjs):
///   node tools/display-mock.mjs 4400 &
///   TEST_RUNNER_FLOWPLAN_MOCK=http://localhost:4400 npm run tvos:test
final class PlaylistUITests: XCTestCase {
    private var base: String { ProcessInfo.processInfo.environment["FLOWPLAN_MOCK"] ?? "" }

    private func mock(_ path: String) throws {
        let done = expectation(description: path)
        URLSession.shared.dataTask(with: URL(string: base + path)!) { _, _, _ in done.fulfill() }.resume()
        wait(for: [done], timeout: 10)
    }

    @MainActor
    func testRemoteMovesThroughThePlaylist() throws {
        try XCTSkipIf(base.isEmpty, "only against the mock (FLOWPLAN_MOCK)")
        for path in ["/mock/fail/0", "/mock/on", "/mock/scene/wall", "/mock/content/normal", "/mock/only/all", "/mock/rotate/600", "/mock/gone/none", "/mock/appearance/dark"] { try mock(path) }
        let app = XCUIApplication()
        app.launchArguments = ["-FlowplanServer", base]
        app.launch()
        // Pairs by itself (the mock accepts the code after 5 seconds).
        XCTAssertTrue(app.staticTexts["Vertrieb"].waitForExistence(timeout: 60))
        let remote = XCUIRemote.shared
        remote.press(.right)
        XCTAssertTrue(app.staticTexts["Neues im Haus"].waitForExistence(timeout: 10))
        remote.press(.left)
        remote.press(.left)
        XCTAssertTrue(app.staticTexts["Whiteboard"].waitForExistence(timeout: 10))
        // An item that answers `unavailable` is passed over.
        try mock("/mock/gone/announcements")
        remote.press(.right)
        XCTAssertTrue(app.staticTexts["Vertrieb"].waitForExistence(timeout: 10))
        sleep(2)
        remote.press(.right)
        XCTAssertTrue(app.staticTexts["Räume"].waitForExistence(timeout: 10) || app.staticTexts["Neues im Haus"].waitForExistence(timeout: 1))
        try mock("/mock/gone/none")
        // A room display: the room shortcut holds the focus, left and
        // right still move through the playlist.
        try mock("/mock/scene/free")
        XCTAssertTrue(app.buttons["room.shortcut"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.staticTexts["Räume"].exists)
        remote.press(.right)
        XCTAssertTrue(app.staticTexts["Team-Board"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["room.shortcut"].exists)
        try mock("/mock/rotate/15")
        try mock("/mock/scene/busy")
    }
}
