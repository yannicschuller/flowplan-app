import Foundation
import Testing
@testable import FlowplanCore

/// The order "what is on screen" (displays.md §3), one test per level.
@Suite("What is on screen")
struct ScreenTests {
    let base: DisplayState
    let now: Date

    init() throws {
        base = try Fixture.decode(DisplayState.self, "state-free")
        now = base.at.date
    }

    private func booking(from: TimeInterval, to: TimeInterval) throws -> Booking {
        try JSONDecoder.display.decode(Booking.self, from: Data(#"{"id":"b","start":\#(Millis(date: now.addingTimeInterval(from))),"end":\#(Millis(date: now.addingTimeInterval(to))),"private":false}"#.utf8))
    }

    private func message(_ level: String, until: TimeInterval? = 600) throws -> AdminMessage {
        let untilJSON = until.map { #","until":\#(Millis(date: now.addingTimeInterval($0)))"# } ?? ""
        return try JSONDecoder.display.decode(AdminMessage.self, from: Data(#"{"id":"m","text":"Probealarm","level":"\#(level)"\#(untilJSON)}"#.utf8))
    }

    /// Everything at once: each level must win over all below it.
    private func everything() throws -> DisplayState {
        var state = base
        state.message = try message("urgent")
        state.call = try JSONDecoder.display.decode(CallState.self, from: Data(#"{"callId":"c1","title":"Sprint"}"#.utf8))
        state.present = try Fixture.decode(DisplayState.self, "state-present").present
        state.share = try JSONDecoder.display.decode(Share.self, from: Data(#"{"code":"1","active":{"name":"Ben"}}"#.utf8))
        state.power?.on = false
        state.room?.current = try booking(from: -60, to: 600)
        return state
    }

    @Test func urgentMessageIsFirst() throws {
        let screen = Screen.decide(try everything(), now: now, joinedCall: "c1")
        guard case .message(let message) = screen else { Issue.record("\(screen)"); return }
        #expect(message.text == "Probealarm")
        #expect(screen.showing == "message")
    }

    @Test func expiredMessageIsGone() throws {
        var state = try everything()
        state.message = try message("urgent", until: -1)
        #expect(Screen.decide(state, now: now, joinedCall: "c1").showing == "call")
    }

    @Test func infoMessageIsABanner() throws {
        var state = try everything()
        state.message = try message("info")
        let screen = Screen.decide(state, now: now, joinedCall: "c1")
        #expect(screen.showing == "call")
        #expect(Screen.banner(state, screen: screen, now: now)?.text == "Probealarm")
        #expect(Screen.banner(state, screen: .black, now: now) == nil)
    }

    @Test func callTheDisplayIsIn() throws {
        var state = try everything()
        state.message = nil
        #expect(Screen.decide(state, now: now, joinedCall: "c1").showing == "call")
        // A call of the room the display has not joined is not on screen.
        #expect(Screen.decide(state, now: now, joinedCall: nil).showing == "present")
        #expect(Screen.decide(state, now: now, joinedCall: "other").showing == "present")
    }

    @Test func presentBeforeShare() throws {
        var state = try everything()
        state.message = nil
        state.call = nil
        #expect(Screen.decide(state, now: now).showing == "present")
    }

    @Test func shareBeforeBlack() throws {
        var state = try everything()
        state.message = nil
        state.call = nil
        state.present = nil
        guard case .share(let share) = Screen.decide(state, now: now) else { Issue.record("no share"); return }
        #expect(share.name == "Ben")
    }

    @Test func blackBeforeRoom() throws {
        var state = try everything()
        state.message = nil
        state.call = nil
        state.present = nil
        state.share = nil
        #expect(Screen.decide(state, now: now) == .black)
        #expect(Screen.black.showing == "off")
        #expect(try Screen.decide(Fixture.decode(DisplayState.self, "state-off"), now: now) == .black)
    }

    @Test func roomDuringBooking() throws {
        var state = base
        state.room?.current = try booking(from: -60, to: 600)
        #expect(Screen.decide(state, now: now).showing == "room")
    }

    @Test func roomTenMinutesBefore() throws {
        var state = base
        state.room?.current = nil
        state.room?.next = [try booking(from: 9 * 60, to: 3600)]
        #expect(Screen.decide(state, now: now).showing == "room")
        state.room?.next = [try booking(from: 11 * 60, to: 3600)]
        #expect(Screen.decide(state, now: now).showing != "room")
    }

    @Test func finishedBookingIsNotCurrent() throws {
        var state = base
        state.room?.current = try booking(from: -3600, to: -60)
        state.room?.next = []
        #expect(Screen.decide(state, now: now).showing != "room")
    }

    @Test func playlistWithoutBooking() throws {
        let state = base
        guard case .playlist(let item) = Screen.decide(state, now: now, shownSince: now) else { Issue.record("no playlist"); return }
        #expect(item.id == "dashboard")
        #expect(Screen.playlist(item).showing == "dashboard")
    }

    @Test func roomWithoutPlaylist() throws {
        var state = base
        state.playlist?.items = []
        guard case .room(let room) = Screen.decide(state, now: now) else { Issue.record("no room"); return }
        #expect(room.name == "Alster")
        // Skipped (unavailable) items count as no playlist.
        var skipping = base
        skipping.playlist?.items = Array(base.playlist!.items.prefix(1))
        #expect(Screen.decide(skipping, now: now, skipped: ["dashboard"]).showing == "room")
    }

    @Test func doorIsARoomToo() throws {
        var state = base
        state.playlist = nil
        state.display?.kind = Open(raw: "door")
        #expect(Screen.decide(state, now: now).showing == "room")
    }

    @Test func welcomeLast() throws {
        var wall = try Fixture.decode(DisplayState.self, "state-wall")
        wall.playlist = nil
        #expect(Screen.decide(wall, now: now) == .welcome)
        var noRoom = base
        noRoom.room = nil
        noRoom.playlist = nil
        #expect(Screen.decide(noRoom, now: now) == .welcome)
        #expect(Screen.welcome.showing == "welcome")
    }

    @Test func mockScenes() throws {
        let expected = ["free": "dashboard", "busy": "room", "private": "room", "checkin": "room", "wall": "dashboard", "off": "off", "present": "present", "board-present": "present", "message": "message", "share": "room", "call": "room", "recording": "room"]
        for (scene, showing) in expected {
            let state = try Fixture.decode(DisplayState.self, "state-\(scene)")
            #expect(Screen.decide(state, now: state.at.date, shownSince: state.at.date).showing == showing, "\(scene)")
        }
    }
}

@Suite("Playlist rotation")
struct PlaylistTests {
    private func playlist(_ seconds: [Double?], rotate: Double? = 10) throws -> Playlist {
        let items = seconds.enumerated().map { index, value in #"{"id":"i\#(index)","type":"page","seconds":\#(value.map { String($0) } ?? "null")}"# }
        let rotateJSON = rotate.map { String($0) } ?? "null"
        return try JSONDecoder.display.decode(Playlist.self, from: Data(#"{"rotateSeconds":\#(rotateJSON),"items":[\#(items.joined(separator: ","))]}"#.utf8))
    }

    @Test func rotatesByOwnSecondsOrRotateSeconds() throws {
        let list = try playlist([5, nil, 20])
        let start = Date(timeIntervalSince1970: 1000)
        let at = { (s: TimeInterval) in PlaylistClock.current(list, now: start.addingTimeInterval(s), since: start)?.id }
        #expect(at(0) == "i0")
        #expect(at(4.9) == "i0")
        #expect(at(5) == "i1")
        #expect(at(14.9) == "i1")
        #expect(at(15) == "i2")
        #expect(at(34.9) == "i2")
        #expect(at(35) == "i0")
    }

    @Test func oneItemDoesNotRotate() throws {
        let list = try playlist([5])
        #expect(PlaylistClock.current(list, now: Date(timeIntervalSince1970: 999_999), since: .distantPast)?.id == "i0")
    }

    @Test func skipsUnavailableAndUsesFallback() throws {
        let list = try playlist([nil, nil, nil], rotate: nil)
        let start = Date(timeIntervalSince1970: 0)
        #expect(PlaylistClock.current(list, now: start.addingTimeInterval(31), skipped: ["i1"], since: start)?.id == "i2")
        #expect(PlaylistClock.current(list, now: start, skipped: ["i0", "i1", "i2"], since: start) == nil)
        #expect(PlaylistClock.current(nil, now: start, since: start) == nil)
    }
}

@Suite("Timing and health")
struct TimingTests {
    @Test func backoffGrowsToSixtySecondsWithJitter() {
        #expect(Backoff.delay(attempt: 0, random: 1) == 1)
        #expect(Backoff.delay(attempt: 0, random: 0) == 1) // never below a second
        #expect(Backoff.delay(attempt: 3, random: 1) == 8)
        #expect(Backoff.delay(attempt: 3, random: 0) == 4)
        #expect(Backoff.delay(attempt: 6, random: 1) == 60)
        #expect(Backoff.delay(attempt: 50, random: 1) == 60)
        #expect(Backoff.delay(attempt: 50, random: 0) == 30)
        for attempt in 0..<20 {
            let delay = Backoff.delay(attempt: attempt, random: Double.random(in: 0...1))
            #expect(delay >= 1 && delay <= 60)
        }
    }

    @Test func markAfterTwoMinutesOfFailure() {
        let start = Date(timeIntervalSince1970: 1000)
        var health = ConnectionHealth()
        health.succeeded(at: start)
        #expect(!health.showsMark(now: start.addingTimeInterval(500)))
        health.failed("http_503")
        #expect(!health.showsMark(now: start.addingTimeInterval(119)))
        #expect(health.showsMark(now: start.addingTimeInterval(120)))
        health.succeeded(at: start.addingTimeInterval(130))
        #expect(!health.showsMark(now: start.addingTimeInterval(131)))
        #expect(health.lastError == nil)
        #expect(!health.isStale(now: start.addingTimeInterval(130 + 14 * 60)))
        #expect(health.isStale(now: start.addingTimeInterval(130 + 15 * 60)))
    }

    @Test func refreshAtTheNextChange() throws {
        var state = try Fixture.decode(DisplayState.self, "state-free")
        let now = state.at.date
        state.power?.until = Millis(date: now.addingTimeInterval(20))
        #expect(RefreshPlan.next(state, now: now, fallback: 60) == 21)
        state.power?.until = Millis(date: now.addingTimeInterval(-20))
        state.playlist?.until = nil
        state.room?.statusUntil = nil
        state.share = nil
        #expect(RefreshPlan.next(state, now: now, fallback: 60) == 60)
        #expect(RefreshPlan.next(nil, now: now, fallback: 60) == 60)
    }

    @Test func serverClock() {
        let local = Date(timeIntervalSince1970: 1000)
        let clock = ServerClock(serverAt: Millis(date: local.addingTimeInterval(300)), receivedAt: local)
        #expect(clock.now(local.addingTimeInterval(10)) == local.addingTimeInterval(310))
        #expect(ServerClock(serverAt: 0, receivedAt: local).offset == 0)
    }

    @Test func pixelShiftIsSmallAndSlow() {
        let start = Date(timeIntervalSince1970: 1_800_000_000)
        var seen = Set<String>()
        for minute in 0..<60 {
            let shift = PixelShift.offset(at: start.addingTimeInterval(Double(minute) * 60))
            #expect(abs(shift.x) <= PixelShift.amplitude && abs(shift.y) <= PixelShift.amplitude)
            seen.insert("\(shift.x),\(shift.y)")
        }
        #expect(seen.count > 4)
        // Constant within one step.
        let a = PixelShift.offset(at: Date(timeIntervalSince1970: 180 * 1000))
        let b = PixelShift.offset(at: Date(timeIntervalSince1970: 180 * 1000 + 179))
        #expect(a.x == b.x && a.y == b.y)
    }

    @Test func hexColors() {
        #expect(HexColor.parse("#4146E6")?.red == Double(0x41) / 255)
        #expect(HexColor.parse("#fff")?.green == 1)
        #expect(HexColor.parse("blue") == nil)
        #expect(HexColor.parse("#12345") == nil)
        #expect(HexColor.parse(nil) == nil)
    }
}
