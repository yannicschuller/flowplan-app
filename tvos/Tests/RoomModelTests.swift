import Foundation
import Testing
@testable import FlowplanCore

/// The room buttons against a stand-in network: one request per press, the
/// same key after a network failure, the state only from the answer.
@MainActor
@Suite("Room buttons")
struct RoomModelTests {
    let server = try! ServerAddress.parse("http://localhost:4400", allowLocalHTTP: true).get()

    private func paired(_ transport: FakeTransport, clock: TestClock = TestClock()) async throws -> DisplayModel {
        try transport.on("/api/display/state", fixture: "state-free", headers: ["ETag": "\"e1\""])
        transport.on("/api/display/events", 503, json: #"{"code":"mock"}"#)
        transport.on("/api/display/heartbeat", json: #"{"ok":true}"#)
        let defaults = UserDefaults(suiteName: "room-\(UUID().uuidString)")!
        let model = DisplayModel(
            device: DeviceInfo(model: "Apple TV (test)", appVersion: "1.4.1", build: "1040100", osVersion: "17.0", lang: "de"),
            allowLocalHTTP: true, transport: transport, store: MemoryPairingStore(Pairing(server: server, token: "fpt_x", name: "Alster")),
            preferences: DisplayPreferences(defaults: defaults),
            cache: StateCache(directory: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)),
            now: { clock.now }, random: { 0.5 },
            sleep: { _ in try await Task.sleep(for: .milliseconds(5)) }
        )
        model.start()
        await until { model.state != nil }
        return model
    }

    private func until(_ timeout: Duration = .seconds(5), _ condition: () -> Bool) async {
        let deadline = ContinuousClock.now + timeout
        while !condition(), ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(10)) }
    }

    private func keys(_ transport: FakeTransport) -> [String] {
        transport.requests.filter { $0.url?.path == "/api/display/room/book" }.compactMap { $0.value(forHTTPHeaderField: "Idempotency-Key") }
    }

    @Test func twoQuickPressesSendOneBooking() async throws {
        let transport = FakeTransport()
        let model = try await paired(transport)
        #expect(model.state?.room?.status.known == .free)
        try transport.on("/api/display/room/book", fixture: "room-booked")
        let first = model.press(.book, RoomActionBody(minutes: 30))
        let second = model.press(.book, RoomActionBody(minutes: 30))
        #expect(first != nil)
        #expect(second == nil)
        // Nothing changes before the answer.
        #expect(model.state?.room?.status.known == .free || model.roomPress == nil)
        await until { model.roomPress == nil }
        #expect(keys(transport).count == 1)
        #expect(model.state?.room?.status.known == .busy)
        #expect(model.notice() == nil)
        // A new press afterwards has a new key.
        model.book(minutes: 15)
        await until { model.roomPress == nil }
        let sent = keys(transport)
        #expect(sent.count == 2)
        #expect(Set(sent).count == 2)
        model.changeServer()
    }

    @Test func aNetworkFailureRepeatsWithTheSameKey() async throws {
        let transport = FakeTransport()
        let model = try await paired(transport)
        transport.on("/api/display/room/book", 0, json: "")
        transport.on("/api/display/room/book", 503, json: #"{"code":"mock"}"#)
        try transport.on("/api/display/room/book", fixture: "room-booked")
        model.book(minutes: 30)
        await until { model.roomPress == nil }
        let sent = keys(transport)
        #expect(sent.count == 3)
        #expect(Set(sent).count == 1)
        #expect(model.state?.room?.status.known == .busy)
        #expect(model.notice() == nil)
        model.changeServer()
    }

    @Test func givingUpSaysSoAndKeepsTheState() async throws {
        let transport = FakeTransport()
        let clock = TestClock()
        let model = try await paired(transport, clock: clock)
        transport.on("/api/display/room/book", 0, json: "")
        model.book(minutes: 30)
        await until { model.roomPress == nil }
        #expect(keys(transport).count == RoomRetry.attempts)
        #expect(Set(keys(transport)).count == 1)
        #expect(model.state?.room?.status.known == .free)
        #expect(model.notice() == .unreachable)
        // The sentence goes by itself.
        #expect(model.notice(at: clock.now.addingTimeInterval(RoomNotice.shownFor + 1)) == nil)
        model.changeServer()
    }

    @Test func aConflictShowsTheStateThatCameWithIt() async throws {
        let transport = FakeTransport()
        let model = try await paired(transport)
        try transport.on("/api/display/room/book", 409, fixture: "room-conflict")
        model.book(minutes: 60)
        await until { model.roomPress == nil }
        #expect(keys(transport).count == 1)
        #expect(model.notice() == .conflict)
        #expect(model.state?.room?.status.known == .busy)
        model.changeServer()
    }

    @Test(arguments: [
        (409, #"{"code":"not_now"}"#, RoomNotice.notNow),
        (403, #"{"code":"not_allowed"}"#, .notAllowed),
        (502, #"{"code":"calendar_unreachable"}"#, .calendarUnreachable),
        (423, #"{"code":"read_only"}"#, .readOnly),
    ])
    func refusalsSayWhy(status: Int, body: String, notice: RoomNotice) async throws {
        let transport = FakeTransport()
        let model = try await paired(transport)
        transport.on("/api/display/room/book", status, json: body)
        model.book(minutes: 15)
        await until { model.roomPress == nil }
        #expect(keys(transport).count == 1)
        #expect(model.notice() == notice)
        #expect(model.state?.room?.status.known == .free)
        model.changeServer()
    }

    @Test func checkinExtendAndEndNameTheBooking() async throws {
        let transport = FakeTransport()
        let model = try await paired(transport)
        try transport.on("/api/display/room/checkin", fixture: "room-booked")
        try transport.on("/api/display/room/extend", fixture: "room-booked")
        try transport.on("/api/display/room/end", fixture: "room-booked")
        let booking = try #require(model.state?.room?.next.first)
        for (path, act) in [("checkin", { model.checkIn(booking) }), ("extend", { model.extend(booking, minutes: 15) }), ("end", { model.end(booking) })] as [(String, () -> Void)] {
            act()
            await until { model.roomPress == nil }
            let request = try #require(transport.requests.last { $0.url?.path == "/api/display/room/\(path)" })
            let body = try JSONSerialization.jsonObject(with: request.httpBody ?? Data()) as? [String: Any]
            #expect(body?["booking"] as? String == booking.id)
            #expect(request.value(forHTTPHeaderField: "Idempotency-Key")?.count == 36)
        }
        model.changeServer()
    }

    @Test func theRoomViewOnDemandLastsAMinute() async throws {
        let transport = FakeTransport()
        let clock = TestClock()
        let model = try await paired(transport, clock: clock)
        #expect(model.screen()?.showing != "room")
        model.askRoom()
        #expect(model.screen()?.showing == "room")
        clock.now = clock.now.addingTimeInterval(DisplayModel.roomAskedFor - 1)
        model.touchRoom()
        clock.now = clock.now.addingTimeInterval(DisplayModel.roomAskedFor - 1)
        #expect(model.screen()?.showing == "room")
        clock.now = clock.now.addingTimeInterval(2)
        #expect(model.screen()?.showing != "room")
        model.askRoom()
        model.leaveRoom()
        #expect(model.screen()?.showing != "room")
        model.changeServer()
    }
}
