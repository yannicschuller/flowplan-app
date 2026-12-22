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
    private func shot(_ name: String) -> XCUIScreenshot {
        let screenshot = XCUIScreen.main.screenshot()
        let attachment = XCTAttachment(screenshot: screenshot)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        if let folder = ProcessInfo.processInfo.environment["FLOWPLAN_SHOTS"] {
            try? screenshot.pngRepresentation.write(to: URL(fileURLWithPath: folder).appendingPathComponent("\(name).png"))
        }
        return screenshot
    }

    /// The colour of a screenshot at a point given in fractions of its size.
    private func color(_ screenshot: XCUIScreenshot, x: Double, y: Double) -> (red: Double, green: Double, blue: Double)? {
        guard let image = screenshot.image.cgImage else { return nil }
        var pixel = [UInt8](repeating: 0, count: 4)
        guard let context = CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        let px = (Double(image.width) * x).rounded(.down), py = (Double(image.height) * y).rounded(.down)
        context.draw(image, in: CGRect(x: -px, y: py - Double(image.height) + 1, width: Double(image.width), height: Double(image.height)))
        return (Double(pixel[0]) / 255, Double(pixel[1]) / 255, Double(pixel[2]) / 255)
    }

    /// The dashboard's first page holds as many rows as fit at their least
    /// height (DashboardGrid): both of the mock's first rows, not one of
    /// them above an empty half.
    @MainActor
    func testDashboardFillsItsPage() throws {
        try XCTSkipIf(base.isEmpty, "only against the mock (FLOWPLAN_MOCK)")
        for path in ["/mock/fail/0", "/mock/on", "/mock/scene/wall", "/mock/content/normal", "/mock/only/dashboard", "/mock/rotate/600", "/mock/gone/none", "/mock/appearance/dark"] { try mock(path) }
        let app = XCUIApplication()
        app.launchArguments = ["-FlowplanServer", base]
        app.launch()
        XCTAssertTrue(app.staticTexts["Vertrieb"].waitForExistence(timeout: 60))
        XCTAssertTrue(app.staticTexts["Umsatz im Dezember"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.staticTexts["Quellen"].exists, "the second row on the first page")
        XCTAssertTrue(app.staticTexts["Nächste Abschlüsse"].exists)
        sleep(1)
        _ = shot("dashboard-first-page")
        try mock("/mock/only/all")
        try mock("/mock/rotate/15")
        try mock("/mock/scene/busy")
    }

    /// An urgent message is red to every edge, also while the transcription
    /// notice shows on top of it in its strip at the bottom.
    @MainActor
    func testUrgentMessageFillsTheScreen() throws {
        try XCTSkipIf(base.isEmpty, "only against the mock (FLOWPLAN_MOCK)")
        // A new scene starts with a running booking whose notes are transcribed.
        for path in ["/mock/fail/0", "/mock/on", "/mock/kind/room", "/mock/content/normal", "/mock/only/all", "/mock/appearance/dark", "/mock/scene/message"] { try mock(path) }
        let app = XCUIApplication()
        app.launchArguments = ["-FlowplanServer", base]
        app.launch()
        XCTAssertTrue(app.staticTexts["transcribing"].waitForExistence(timeout: 60) || app.otherElements["transcribing"].exists, "the transcription notice")
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Probealarm")).firstMatch.waitForExistence(timeout: 10))
        sleep(2)
        let screenshot = shot("message-transcribing")
        // Red in the corners and along the bottom edge, below the notice's strip.
        for (x, y) in [(0.005, 0.005), (0.005, 0.995), (0.5, 0.995), (0.995, 0.995), (0.995, 0.005)] {
            let pixel = try XCTUnwrap(color(screenshot, x: x, y: y))
            XCTAssertTrue(pixel.red > 0.5 && pixel.green < 0.3 && pixel.blue < 0.3, "red at \(x), \(y): \(pixel)")
        }
        try mock("/mock/scene/busy")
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
