import XCTest

/// Presenting and the live notes with the Siri Remote against the running
/// mock: slides and a whiteboard full screen, left and right move the
/// server's presentation, pointer and zoom, very full slides, the notes as
/// their own view with what is new and the transcription notice.
///   node tools/display-mock.mjs 4400 &
///   TEST_RUNNER_FLOWPLAN_MOCK=http://localhost:4400 xcodebuild … -scheme FlowplanUITests test
/// With TEST_RUNNER_FLOWPLAN_SHOTS=<folder> it saves screenshots there.
@MainActor
final class PresentUITests: XCTestCase {
    private let environment = ProcessInfo.processInfo.environment
    private let remote = XCUIRemote.shared

    @discardableResult
    private func mock(_ path: String) throws -> [String: Any] {
        let base = try XCTUnwrap(environment["FLOWPLAN_MOCK"])
        let data = try Data(contentsOf: XCTUnwrap(URL(string: base + path)))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func slide() throws -> Int { try mock("/mock")["slide"] as? Int ?? -1 }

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

    private func wait(_ seconds: TimeInterval = 10, until condition: () throws -> Bool) rethrows -> Bool {
        let deadline = Date().addingTimeInterval(seconds)
        while try !condition(), Date() < deadline { RunLoop.current.run(until: Date().addingTimeInterval(0.2)) }
        return try condition()
    }

    func testPresentingAndNotes() throws {
        guard let base = environment["FLOWPLAN_MOCK"] else { throw XCTSkip("FLOWPLAN_MOCK names no mock") }
        for path in ["/mock/fail/0", "/mock/drop/0", "/mock/slow/0", "/mock/kind/room", "/mock/appearance/dark", "/mock/content/normal", "/mock/scene/present"] { try mock(path) }
        let app = XCUIApplication()
        app.launchArguments = ["-FlowplanServer", base]
        app.launch()

        // Slides full screen; the first one is a title slide.
        XCTAssert(app.staticTexts["Quartalsbericht"].waitForExistence(timeout: 40), "the first slide")
        XCTAssert(app.staticTexts["transcribing"].waitForExistence(timeout: 10) || app.otherElements["transcribing"].exists, "the transcription notice")
        shot("01-slide-title")

        // The presenter moves on: the next slide is there at once.
        try mock("/mock/next")
        XCTAssert(app.staticTexts["Folie 2"].waitForExistence(timeout: 5))
        sleep(1)
        shot("02-slide-picture")

        // The remote moves the server's presentation.
        remote.press(.right)
        XCTAssert(app.staticTexts["Folie 3"].waitForExistence(timeout: 5))
        XCTAssert(try wait { try slide() == 2 }, "the server follows the remote")
        remote.press(.left)
        XCTAssert(try wait { try slide() == 1 })

        // Pointer, then zoom around it.
        try mock("/mock/event/point")
        sleep(1)
        shot("03-pointer")
        try mock("/mock/event/zoom")
        sleep(1)
        shot("04-zoom")
        try mock("/mock/event/clear")

        // Very full slides still fit whole.
        try mock("/mock/content/long")
        try mock("/mock/scene/present")
        XCTAssert(app.staticTexts["Quartalsbericht"].waitForExistence(timeout: 10))
        try mock("/mock/next")
        XCTAssert(app.staticTexts["Alles auf einer Folie"].waitForExistence(timeout: 10))
        sleep(1)
        shot("05-slide-full")
        try mock("/mock/next")
        XCTAssert(app.staticTexts["Tabelle und Bild"].waitForExistence(timeout: 10))
        sleep(2)
        shot("06-slide-table")
        try mock("/mock/content/normal")

        // A whiteboard.
        try mock("/mock/scene/board-present")
        sleep(3)
        shot("07-board")

        // The meeting goes on without presenting: the live notes.
        try mock("/mock/scene/busy")
        XCTAssert(app.otherElements["notes"].waitForExistence(timeout: 10) || app.staticTexts["Entscheidungen"].waitForExistence(timeout: 5), "the notes")
        XCTAssert(app.staticTexts["Start ist am Montag"].waitForExistence(timeout: 5))
        shot("08-notes")
        try mock("/mock/notes/add")
        XCTAssert(app.staticTexts["Aufgabe 3 aus dem Gespräch"].waitForExistence(timeout: 10))
        sleep(1)
        shot("09-notes-new")
        try mock("/mock/notes/long")
        sleep(3)
        shot("10-notes-long")

        // The room view is one press away, and Back returns.
        let room = app.buttons["notes.room"]
        XCTAssert(room.waitForExistence(timeout: 5))
        remote.press(.select)
        XCTAssert(try wait(5) { !app.otherElements["notes"].exists }, "the room view")
        sleep(2)
        shot("11-room-from-notes")
        remote.press(.menu)
        XCTAssert(app.otherElements["notes"].waitForExistence(timeout: 10) || app.buttons["notes.room"].waitForExistence(timeout: 5), "back to the notes")

        // Not transcribed any more: the notice goes.
        try mock("/mock/notes/transcribing")
        XCTAssert(try wait(10) { !app.staticTexts["This meeting is being transcribed"].exists && !app.staticTexts["Dieses Meeting wird mitgeschrieben"].exists })
        try mock("/mock/notes/reset")
        try mock("/mock/scene/busy")
    }
}
