import XCTest

/// The room view with the Siri Remote against the running mock: the way
/// from the playlist, booking (two quick presses, a lost answer), ending
/// with the question, check-in, private bookings and the door display.
///   node tools/display-mock.mjs 4400 &
///   TEST_RUNNER_FLOWPLAN_MOCK=http://localhost:4400 xcodebuild … -scheme FlowplanUITests test
/// With TEST_RUNNER_FLOWPLAN_SHOTS=<folder> it saves screenshots there.
@MainActor
final class RoomUITests: XCTestCase {
    private let environment = ProcessInfo.processInfo.environment
    private let remote = XCUIRemote.shared

    @discardableResult
    private func mock(_ path: String) throws -> [String: Any] {
        let base = try XCTUnwrap(environment["FLOWPLAN_MOCK"])
        let data = try Data(contentsOf: XCTUnwrap(URL(string: base + path)))
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private func bookings() throws -> Int { try mock("/mock")["bookings"] as? Int ?? -1 }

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

    /// Moves the focus to `element` with the arrows.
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

    func testRoom() throws {
        guard let base = environment["FLOWPLAN_MOCK"] else { throw XCTSkip("FLOWPLAN_MOCK names no mock") }
        for path in ["/mock/fail/0", "/mock/drop/0", "/mock/slow/0", "/mock/kind/room", "/mock/appearance/dark", "/mock/scene/free"] { try mock(path) }
        let app = XCUIApplication()
        app.launchArguments = ["-FlowplanServer", base]
        app.launch()

        // Free with a playlist: a button leads to the room.
        let shortcut = app.buttons["room.shortcut"]
        XCTAssert(shortcut.waitForExistence(timeout: 40), "the playlist's way to the room")
        shot("01-playlist")
        focus(shortcut)
        remote.press(.select)
        let book15 = app.buttons["room.book.15"]
        XCTAssert(book15.waitForExistence(timeout: 5))
        sleep(1)
        shot("02-free")

        // Two quick presses on "Book": one booking. The view waits for the answer.
        var before = try bookings()
        try mock("/mock/slow/2000")
        focus(book15)
        remote.press(.select)
        remote.press(.select)
        sleep(1)
        shot("03-booking")
        XCTAssert(book15.exists, "nothing changes before the answer")
        let end = app.buttons["room.end"]
        XCTAssert(end.waitForExistence(timeout: 10))
        XCTAssertEqual(try bookings(), before + 1)
        try mock("/mock/slow/0")
        sleep(1)
        shot("04-booked")

        // The answer of a booking gets lost: the app asks again with the same key.
        try mock("/mock/scene/free")
        XCTAssert(book15.waitForExistence(timeout: 10))
        before = try bookings()
        try mock("/mock/drop/1")
        focus(book15)
        remote.press(.select)
        XCTAssert(end.waitForExistence(timeout: 20))
        XCTAssertEqual(try bookings(), before + 1)
        XCTAssertEqual(try mock("/mock")["drop"] as? Int, 0)

        // Ending asks first; Back closes the question.
        focus(end)
        remote.press(.select)
        let keep = app.buttons["room.end.keep"]
        XCTAssert(keep.waitForExistence(timeout: 5))
        XCTAssert(keep.hasFocus, "the safe answer has the focus")
        shot("05-end-question")
        remote.press(.menu)
        XCTAssert(gone(keep))
        XCTAssert(end.waitForExistence(timeout: 5))
        focus(end)
        remote.press(.select)
        let confirm = app.buttons["room.end.confirm"]
        XCTAssert(confirm.waitForExistence(timeout: 5))
        focus(confirm)
        remote.press(.select)
        XCTAssert(book15.waitForExistence(timeout: 10), "free again")

        // Someone else is faster: the answer's state and a sentence.
        try mock("/mock/slow/3000")
        focus(book15)
        remote.press(.select)
        try mock("/mock/scene/busy")
        let notice = app.descendants(matching: .any)["room.notice"]
        XCTAssert(notice.waitForExistence(timeout: 10), "a sentence about the conflict")
        XCTAssert(end.exists)
        shot("06-conflict")
        try mock("/mock/slow/0")

        // Check-in with its countdown.
        try mock("/mock/scene/checkin")
        let checkin = app.buttons["room.checkin"]
        XCTAssert(checkin.waitForExistence(timeout: 10))
        sleep(1)
        shot("07-checkin")
        focus(checkin)
        remote.press(.select)
        XCTAssert(gone(checkin))
        sleep(1)
        shot("08-checked-in")

        // Busy, private, the door and the light appearance.
        try mock("/mock/scene/busy")
        sleep(2)
        shot("09-busy")
        try mock("/mock/scene/private")
        sleep(2)
        shot("10-private")
        try mock("/mock/kind/door")
        try mock("/mock/scene/busy")
        sleep(2)
        shot("11-door-busy")
        try mock("/mock/scene/checkin")
        sleep(2)
        shot("12-door-checkin")
        try mock("/mock/kind/room")
        try mock("/mock/appearance/light")
        try mock("/mock/scene/busy")
        sleep(2)
        shot("13-busy-light")
        try mock("/mock/scene/free")
        if shortcut.waitForExistence(timeout: 5) {
            focus(shortcut)
            remote.press(.select)
        }
        sleep(2)
        shot("14-free-light")
        try mock("/mock/appearance/dark")
    }
}
