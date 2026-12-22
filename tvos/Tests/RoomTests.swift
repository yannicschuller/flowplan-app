import Foundation
import Testing
@testable import FlowplanCore

/// The room view's decisions (§4, §10) as pure functions.
@Suite("Room")
struct RoomTests {
    static let t0 = Date(timeIntervalSince1970: 1_800_000_000)
    static let all = Features(book: true, checkin: true)

    /// A time `minutes` after t0, in epoch milliseconds.
    static func at(_ minutes: Double) -> Int { Int(Millis(date: t0.addingTimeInterval(minutes * 60))) }

    static func booking(_ id: String, _ from: Double, _ to: Double, private isPrivate: Bool = false, checkin: String = "null", extend: String = "[15, 30]") -> String {
        #"{ "id": "\#(id)", "start": \#(at(from)), "end": \#(at(to)), "private": \#(isPrivate), \#(isPrivate ? "" : #""title": "Sprint planning", "organizer": "Anna Berg","#) "checkin": \#(checkin), "join": null, "canEnd": true, "canExtend": \#(extend) }"#
    }

    static func room(status: String, until: Double?, current: String = "null", next: [String] = [], minutes: String = "[15, 30, 60]", max: Int = 60) throws -> Room {
        let json = #"""
        { "id": "r", "name": "Alster", "capacity": 8, "equipment": ["screen", "hologram", "phone"],
          "status": "\#(status)", "statusUntil": \#(until.map { String(at($0)) } ?? "null"),
          "current": \#(current), "next": [\#(next.joined(separator: ","))],
          "book": { "minutes": \#(minutes), "maxMinutes": \#(max) }, "guestQr": [], "source": "flowplan" }
        """#
        return try JSONDecoder.display.decode(Room.self, from: Data(json.utf8))
    }

    static func now(_ minutes: Double) -> Date { t0.addingTimeInterval(minutes * 60) }

    @Test func freeRoomOffersWhatFitsBeforeTheNextBooking() throws {
        let room = try Self.room(status: "free", until: 40, next: [Self.booking("b1", 40, 70)])
        let now = RoomNow.evaluate(room, now: Self.now(0), features: Self.all, stale: false)
        #expect(now.status == .free)
        #expect(now.until == Self.now(40))
        #expect(now.bookMinutes == [15, 30])
        #expect(now.upcoming.map(\.id) == ["b1"])
        #expect(now.equipment == [.screen, .phone])
        // Twenty minutes later only 15 fit.
        #expect(RoomNow.evaluate(room, now: Self.now(20), features: Self.all, stale: false).bookMinutes == [15])
        // Without the feature, no button.
        #expect(RoomNow.evaluate(room, now: Self.now(0), features: Features(), stale: false).bookMinutes == [])
    }

    @Test func freeAllDayKeepsMaxMinutes() throws {
        let room = try Self.room(status: "free", until: nil, max: 30)
        let now = RoomNow.evaluate(room, now: Self.now(0), features: Self.all, stale: false)
        #expect(now.until == nil)
        #expect(now.bookMinutes == [15, 30])
    }

    @Test func busyRoomExtendsOnlyIntoFreeTime() throws {
        let room = try Self.room(status: "busy", until: 30, current: Self.booking("c", -10, 30), next: [Self.booking("n", 50, 80)])
        let now = RoomNow.evaluate(room, now: Self.now(0), features: Self.all, stale: false)
        #expect(now.status == .busy)
        #expect(now.until == Self.now(30))
        #expect(now.current?.id == "c")
        #expect(now.bookMinutes == [])
        #expect(now.extendMinutes == [15])
        #expect(now.canEnd)
        #expect(!now.canCheckin)
    }

    @Test func theEndOfABookingFreesTheRoomOnTimeWithoutAnEvent() throws {
        let room = try Self.room(status: "busy", until: 30, current: Self.booking("c", -10, 30), next: [Self.booking("n", 60, 90)])
        let before = RoomNow.evaluate(room, now: Self.now(29.9), features: Self.all, stale: false)
        #expect(before.status == .busy)
        let after = RoomNow.evaluate(room, now: Self.now(30), features: Self.all, stale: false)
        #expect(after.status == .free)
        #expect(after.current == nil)
        #expect(after.until == Self.now(60))
        #expect(after.bookMinutes == [15, 30])
        // And the next one starts on time.
        let next = RoomNow.evaluate(room, now: Self.now(60), features: Self.all, stale: false)
        #expect(next.status == .busy)
        #expect(next.current?.id == "n")
        #expect(next.until == Self.now(90))
    }

    @Test func checkinCountsDownAndFreesTheRoomWhenMissed() throws {
        let checkin = #"{ "required": true, "done": false, "by": \#(Self.at(6)) }"#
        let room = try Self.room(status: "checkin", until: 26, current: Self.booking("c", -4, 26, checkin: checkin))
        let now = RoomNow.evaluate(room, now: Self.now(0), features: Self.all, stale: false)
        #expect(now.status == .checkin)
        #expect(now.checkinBy == Self.now(6))
        #expect(now.canCheckin)
        #expect(now.extendMinutes == [])
        #expect(RoomNow.countdown(to: Self.now(6), now: Self.now(0)) == "6:00")
        #expect(RoomNow.countdown(to: Self.now(6), now: Self.now(0).addingTimeInterval(54.5)) == "5:06")
        #expect(RoomNow.countdown(to: Self.now(6), now: Self.now(7)) == "0:00")
        let missed = RoomNow.evaluate(room, now: Self.now(6), features: Self.all, stale: false)
        #expect(missed.status == .free)
        #expect(missed.current == nil)
        // Checked in: busy.
        let done = try Self.room(status: "busy", until: 26, current: Self.booking("c", -4, 26, checkin: #"{ "required": true, "done": true, "by": \#(Self.at(6)) }"#))
        #expect(RoomNow.evaluate(done, now: Self.now(8), features: Self.all, stale: false).status == .busy)
        // Without the feature there is no button, the countdown stays.
        let off = RoomNow.evaluate(room, now: Self.now(0), features: Features(book: true), stale: false)
        #expect(!off.canCheckin)
        #expect(off.status == .checkin)
    }

    @Test func privateBookingsShowNeitherTitleNorOrganizer() throws {
        let room = try Self.room(status: "busy", until: 30, current: Self.booking("c", -10, 30, private: true))
        let now = RoomNow.evaluate(room, now: Self.now(0), features: Self.all, stale: false)
        #expect(now.status == .busy)
        #expect(now.current?.shownTitle == nil)
        #expect(now.current?.shownOrganizer == nil)
        // Even if a server sent them by mistake.
        var leaked = try #require(now.current)
        leaked.title = "Secret"
        leaked.organizer = "Someone"
        #expect(leaked.shownTitle == nil)
        #expect(leaked.shownOrganizer == nil)
    }

    @Test func aStaleStateShowsNoBookings() throws {
        let room = try Self.room(status: "busy", until: 30, current: Self.booking("c", -10, 30), next: [Self.booking("n", 60, 90)])
        let now = RoomNow.evaluate(room, now: Self.now(0), features: Self.all, stale: true)
        #expect(now.status == .unknown)
        #expect(now.current == nil)
        #expect(now.upcoming.isEmpty)
        #expect(now.bookMinutes.isEmpty && now.extendMinutes.isEmpty && !now.canEnd && !now.canCheckin)
        #expect(now.equipment == [.screen, .phone])
    }

    @Test func busyWithoutAVisibleBookingHoldsUntilStatusUntil() throws {
        let room = try Self.room(status: "busy", until: 20)
        #expect(RoomNow.evaluate(room, now: Self.now(0), features: Self.all, stale: false).status == .busy)
        #expect(RoomNow.evaluate(room, now: Self.now(0), features: Self.all, stale: false).bookMinutes == [])
        #expect(RoomNow.evaluate(room, now: Self.now(20), features: Self.all, stale: false).status == .free)
    }

    @Test func retriesKeepTheKeyOnlyForNetworkFailures() {
        #expect(RoomRetry.decide(.unreachable(.timedOut), attempt: 0) == .retry(after: 1))
        #expect(RoomRetry.decide(.unreachable(.timedOut), attempt: 2) == .retry(after: 4))
        #expect(RoomRetry.decide(.unreachable(.timedOut), attempt: 3) == .stop(.unreachable))
        #expect(RoomRetry.decide(.status(503, code: nil, retryAfter: nil), attempt: 0) == .retry(after: 1))
        #expect(RoomRetry.decide(.status(429, code: nil, retryAfter: 3), attempt: 0) == .retry(after: 3))
        #expect(RoomRetry.decide(.status(409, code: "not_now", retryAfter: nil), attempt: 0) == .stop(.notNow))
        #expect(RoomRetry.decide(.status(403, code: "not_allowed", retryAfter: nil), attempt: 0) == .stop(.notAllowed))
        #expect(RoomRetry.decide(.status(502, code: "calendar_unreachable", retryAfter: nil), attempt: 0) == .stop(.calendarUnreachable))
        #expect(RoomRetry.decide(.status(423, code: "read_only", retryAfter: nil), attempt: 0) == .stop(.readOnly))
        #expect(RoomRetry.decide(.status(400, code: "idempotency_key_required", retryAfter: nil), attempt: 0) == .stop(.failed))
        #expect(RoomRetry.decide(.unauthorized, attempt: 0) == .unpaired)
    }

    @Test func aPressOnThePlaylistBringsTheRoomView() throws {
        var state = try Fixture.decode(DisplayState.self, "state-free")
        let now = state.at.date
        #expect(Screen.decide(state, now: now).showing != "room")
        #expect(Screen.decide(state, now: now, roomAsked: true).showing == "room")
        // Not on a wall display, and never above a black screen.
        state.display?.kind = Open(.wall)
        #expect(Screen.decide(state, now: now, roomAsked: true).showing != "room")
        state.display?.kind = Open(.room)
        state.power?.on = false
        #expect(Screen.decide(state, now: now, roomAsked: true) == .black)
    }
}

extension Features {
    init(book: Bool = false, checkin: Bool = false) {
        self = try! JSONDecoder.display.decode(Features.self, from: Data(#"{ "book": \#(book), "checkin": \#(checkin) }"#.utf8))
    }
}
