import Foundation
import Testing
@testable import FlowplanCore

/// The media room of a shared laptop screen (displays.md §8): it belongs to
/// `share.active.id`, and a fresh token needs a full read of the state.
@MainActor
@Suite("A shared laptop screen")
struct ShareLinkTests {
    static let statePath = "/api/display/state"

    @MainActor
    final class Engine: ShareEngine {
        var isConnected = false
        var log: [String] = []
        func connect(url _: String, token: String) async throws {
            log.append("connect \(token)")
            isConnected = true
        }
        func disconnect() async {
            log.append("disconnect")
            isConnected = false
        }
    }

    /// The state of `state-share` with this laptop.
    private func state(_ id: String, token: String, valid: TimeInterval) throws -> String {
        var object = try #require(JSONSerialization.jsonObject(with: Fixture.data("state-share")) as? [String: Any])
        let at = Date().timeIntervalSince1970 * 1000
        object["at"] = Int(at)
        object["power"] = ["on": true, "until": Int(at) + 3_600_000] as [String: Any]
        object["share"] = [
            "code": "ABCD2345", "url": "https://flowplan.example/share-screen/ABCD2345", "expiresAt": Int(at) + 900_000,
            "active": ["id": id, "name": "Laptop", "media": ["url": "ws://lk", "token": token, "expiresAt": Int(at + valid * 1000)] as [String: Any]] as [String: Any],
        ] as [String: Any]
        return String(decoding: try JSONSerialization.data(withJSONObject: object), as: UTF8.self)
    }

    /// A paired display that is not started: every request is the test's.
    private func display(_ transport: FakeTransport) -> (DisplayModel, Engine, ShareLink) {
        let model = DisplayModel(
            device: DeviceInfo(model: "Apple TV (test)", appVersion: "1.6.0", build: "1060000", osVersion: "17.0", lang: "de"),
            allowLocalHTTP: true, transport: transport,
            store: MemoryPairingStore(Pairing(server: try! ServerAddress.parse("http://localhost:4400", allowLocalHTTP: true).get(), token: "fpt_x", name: "Alster")),
            preferences: DisplayPreferences(defaults: UserDefaults(suiteName: "share-\(UUID().uuidString)")!),
            cache: StateCache(directory: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)),
            sleep: { _ in try await Task.sleep(for: .seconds(60)) }
        )
        transport.on("/api/display/events", 503, json: #"{"code":"mock"}"#)
        for path in ["heartbeat", "notes"] { transport.on("/api/display/\(path)", json: #"{"ok":true}"#) }
        let engine = Engine()
        let link = ShareLink(engine: engine, active: { model.state?.share?.active }, refresh: { await model.refreshState(full: true) }, now: { model.serverNow() })
        return (model, engine, link)
    }

    private func tags(_ transport: FakeTransport) -> [String?] {
        transport.requests.filter { $0.url?.path == Self.statePath }.map { $0.value(forHTTPHeaderField: "If-None-Match") }
    }

    private func started(_ transport: FakeTransport) async throws -> (DisplayModel, Engine, ShareLink) {
        let (model, engine, link) = display(transport)
        model.start()
        let deadline = ContinuousClock.now + .seconds(5)
        while model.state == nil, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(5)) }
        try #require(model.state?.share?.active != nil)
        return (model, engine, link)
    }

    @Test func anotherLaptopWithoutNullInBetweenIsAnotherRoom() async throws {
        let transport = FakeTransport()
        transport.on(Self.statePath, json: try state("a", token: "a1", valid: 3600), headers: ["ETag": "\"1\""])
        transport.on(Self.statePath, json: try state("b", token: "b1", valid: 3600), headers: ["ETag": "\"2\""])
        let (model, engine, link) = try await started(transport)
        await link.follow()
        #expect(engine.log == ["connect a1"])
        await model.refreshState()
        await link.follow()
        #expect(engine.log == ["connect a1", "disconnect", "connect b1"])
        #expect(!tags(transport).dropFirst().contains(nil), "only the first read had no tag")
        model.changeServer()
    }

    @Test func aRoomLeftOpenByAnotherLaptopIsLeft() async throws {
        let transport = FakeTransport()
        transport.on(Self.statePath, json: try state("b", token: "b1", valid: 3600))
        let (model, engine, link) = try await started(transport)
        // A connection that came through although its laptop had gone.
        engine.isConnected = true
        await link.follow()
        #expect(engine.log == ["disconnect", "connect b1"])
        model.changeServer()
    }

    @Test func theSameLaptopWithAnotherTokenStaysConnected() async throws {
        let transport = FakeTransport()
        transport.on(Self.statePath, json: try state("a", token: "a1", valid: 3600))
        transport.on(Self.statePath, json: try state("a", token: "a2", valid: 7200))
        let (model, engine, link) = try await started(transport)
        await link.follow()
        await model.refreshState()
        #expect(model.state?.share?.active?.media?.token == "a2")
        await link.follow()
        #expect(engine.log == ["connect a1"])
        // Gone while the token is valid: again with the newest, no read.
        let reads = transport.count(Self.statePath)
        engine.isConnected = false
        await link.follow()
        #expect(engine.log == ["connect a1", "connect a2"])
        #expect(transport.count(Self.statePath) == reads)
        model.changeServer()
    }

    @Test func anExpiredTokenIsFetchedWithOneFullRead() async throws {
        let transport = FakeTransport()
        transport.on(Self.statePath, json: try state("a", token: "a1", valid: 6), headers: ["ETag": "\"1\""])
        transport.on(Self.statePath, json: try state("a", token: "a2", valid: 3600), headers: ["ETag": "\"1\""])
        transport.on(Self.statePath, 304, json: "", headers: ["ETag": "\"1\""])
        let (model, engine, link) = try await started(transport)
        await link.follow()
        try await Task.sleep(for: .milliseconds(1300))
        // Expired, but connected: nothing to do.
        await link.follow()
        #expect(tags(transport) == [nil])
        engine.isConnected = false
        await link.follow()
        #expect(engine.log == ["connect a1", "connect a2"])
        #expect(tags(transport) == [nil, nil], "one read without If-None-Match")
        await link.follow()
        await model.refreshState()
        #expect(tags(transport) == [nil, nil, "\"1\""], "all others keep it")
        model.changeServer()
    }

    @Test func withoutAFreshTokenItAsksMoreAndMoreRarely() async throws {
        let engine = Engine()
        let waits = Waits()
        var refreshed = 0
        let old = try JSONDecoder.display.decode(ShareActive.self, from: Data(#"{"id":"a","name":"L","media":{"url":"ws://lk","token":"t","expiresAt":1}}"#.utf8))
        let link = ShareLink(engine: engine, active: { old }, refresh: { refreshed += 1 }, now: { Date() }, sleep: { try await waits.add($0) })
        await link.run()
        #expect(waits.all == [5, 10, 15, 20, 25, 30, 30, 30])
        #expect(refreshed == 8)
        #expect(engine.log.isEmpty)
    }

    final class Waits: @unchecked Sendable {
        private let lock = NSLock()
        private var list: [TimeInterval] = []
        var all: [TimeInterval] { lock.withLock { list } }
        func add(_ seconds: TimeInterval) async throws {
            let count = lock.withLock { list.append(seconds); return list.count }
            if count == 8 { throw CancellationError() }
        }
    }

    @Test func theHeartbeatNamesTheNotes() async throws {
        #expect(Screen.notes(try #require(try Fixture.decode(DisplayState.self, "state-busy").room)).showing == "notes")
    }
}
