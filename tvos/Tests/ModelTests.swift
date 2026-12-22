import Foundation
import Testing
@testable import FlowplanCore

/// The state machine against a stand-in network: pairing, 401, failures.
@MainActor
@Suite("Display model")
struct ModelTests {
    let device = DeviceInfo(model: "Apple TV (test)", appVersion: "1.4.1", build: "1040100", osVersion: "17.0", lang: "de")
    let server = try! ServerAddress.parse("http://localhost:4400", allowLocalHTTP: true).get()

    private func model(_ transport: FakeTransport, store: MemoryPairingStore = MemoryPairingStore(), clock: TestClock = TestClock()) -> DisplayModel {
        let defaults = UserDefaults(suiteName: "tests-\(UUID().uuidString)")!
        return DisplayModel(
            device: device, allowLocalHTTP: true, transport: transport, store: store,
            preferences: DisplayPreferences(defaults: defaults),
            cache: StateCache(directory: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)),
            now: { clock.now }, random: { 0.5 },
            sleep: { _ in try await Task.sleep(for: .milliseconds(5)) }
        )
    }

    private func until(_ timeout: Duration = .seconds(5), _ condition: () -> Bool) async {
        let deadline = ContinuousClock.now + timeout
        while !condition(), ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(10)) }
    }

    @Test func firstStartAsksForTheServer() {
        let model = model(FakeTransport())
        model.start()
        #expect(model.phase == .setup(address: "https://app.flowplan.org", problem: nil))
        model.submit(address: "http://flowplan.example")
        #expect(model.phase == .setup(address: "http://flowplan.example", problem: .needsHTTPS))
    }

    @Test func pairsAndShowsTheState() async throws {
        let transport = FakeTransport()
        try transport.on("/api/display/pair", 201, fixture: "pair")
        transport.on("/api/display/pair/poll", json: #"{"state":"waiting","pollMs":10}"#)
        try transport.on("/api/display/pair/poll", fixture: "pair-paired")
        try transport.on("/api/display/state", fixture: "state-busy", headers: ["ETag": "\"e1\""])
        transport.on("/api/display/heartbeat", json: #"{"ok":true}"#)
        let store = MemoryPairingStore()
        let model = model(transport, store: store)
        model.start()
        model.submit(address: "http://localhost:4400")
        await until { model.state != nil }
        #expect(model.phase == .display)
        #expect(store.load()?.token == "fpt_test")
        #expect(store.load()?.server == server)
        #expect(model.displayName == "Besprechungsraum Alster")
        #expect(model.screen()?.showing == "room")
        #expect(model.keepsAwake)
        model.changeServer()
    }

    @Test func expiredCodeIsRenewedSilently() async throws {
        let transport = FakeTransport()
        try transport.on("/api/display/pair", 201, fixture: "pair")
        try transport.on("/api/display/pair/poll", 410, fixture: "pair-expired")
        transport.on("/api/display/pair/poll", json: #"{"state":"waiting","pollMs":10}"#)
        let model = model(transport)
        model.start()
        model.submit(address: "http://localhost:4400")
        await until { transport.count("/api/display/pair") >= 2 }
        #expect(transport.count("/api/display/pair") >= 2)
        guard case .pairing(.code) = model.phase else { Issue.record("\(model.phase)"); return }
        model.changeServer()
    }

    @Test(arguments: [
        (403, #"{"code":"declined"}"#, "declined"),
        (403, #"{"code":"displays_off"}"#, "displaysOff"),
    ])
    func pollRefusals(status: Int, body: String, expected: String) async throws {
        let transport = FakeTransport()
        try transport.on("/api/display/pair", 201, fixture: "pair")
        transport.on("/api/display/pair/poll", status, json: body)
        let model = model(transport)
        model.start()
        model.submit(address: "http://localhost:4400")
        await until { if case .pairing(.code) = model.phase { false } else if case .pairing(.requesting) = model.phase { false } else { true } }
        #expect("\(model.phase)".contains(expected))
        model.changeServer()
    }

    @Test(arguments: [
        (403, #"{"code":"displays_off"}"#, DisplayModel.PairingScreen.displaysOff),
        (404, "{}", .serverTooOld),
        (429, "{}", .tooMany),
        (0, "", .unreachable),
        (500, "{}", .unreachable),
    ])
    func pairingRefusals(status: Int, body: String, expected: DisplayModel.PairingScreen) async throws {
        let transport = FakeTransport()
        transport.on("/api/display/pair", status, json: body)
        let model = model(transport)
        model.start()
        model.submit(address: "http://localhost:4400")
        await until { model.phase == .pairing(expected) }
        #expect(model.phase == .pairing(expected))
        model.changeServer()
    }

    @Test func unauthorizedLeadsBackToPairing() async throws {
        let transport = FakeTransport()
        transport.on("/api/display/state", 401, json: #"{"code":"unpaired"}"#)
        transport.on("/api/display/events", 401, json: "{}")
        try transport.on("/api/display/pair", 201, fixture: "pair")
        transport.on("/api/display/pair/poll", json: #"{"state":"waiting","pollMs":1000}"#)
        let store = MemoryPairingStore(Pairing(server: server, token: "fpt_gone", name: "Foyer"))
        let model = model(transport, store: store)
        model.start()
        await until { if case .pairing(.code) = model.phase { true } else { false } }
        guard case .pairing(.code) = model.phase else { Issue.record("\(model.phase)"); return }
        #expect(store.load() == nil)
        #expect(model.state == nil)
        model.changeServer()
    }

    @Test func otherFailuresKeepTheStateAndMarkAfterTwoMinutes() async throws {
        let transport = FakeTransport()
        try transport.on("/api/display/state", fixture: "state-busy", headers: ["ETag": "\"e1\""])
        transport.on("/api/display/events", 503, json: #"{"code":"mock"}"#)
        transport.on("/api/display/heartbeat", json: #"{"ok":true}"#)
        let clock = TestClock()
        let store = MemoryPairingStore(Pairing(server: server, token: "fpt_x", name: "Alster"))
        let model = model(transport, store: store, clock: clock)
        model.start()
        await until { model.state != nil }
        #expect(model.phase == .display)
        // The server fails from now on.
        transport.clear("/api/display/state")
        transport.on("/api/display/state", 503, json: #"{"code":"mock"}"#)
        await model.refreshState()
        #expect(model.state?.room?.name == "Alster")
        #expect(model.health.lastError == "mock")
        #expect(!model.showsMark(at: clock.now.addingTimeInterval(60)))
        #expect(model.showsMark(at: clock.now.addingTimeInterval(121)))
        #expect(store.load() != nil)
        model.changeServer()
    }

    @Test func identifyShowsTheNameForTenSeconds() async throws {
        let clock = TestClock()
        let model = model(FakeTransport(), clock: clock)
        model.handle(.identify)
        #expect(model.identifyUntil == clock.now.addingTimeInterval(10))
    }
}

@MainActor
final class TestClock {
    var now = Date(timeIntervalSince1970: 1_800_000_000)
}
