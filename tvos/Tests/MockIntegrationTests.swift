import Foundation
import Testing
@testable import FlowplanCore

/// The whole model against the running mock (tools/display-mock.mjs), over
/// the network as the app does it. Only when FLOWPLAN_MOCK names it:
///   node tools/display-mock.mjs 4400 &
///   TEST_RUNNER_FLOWPLAN_MOCK=http://localhost:4400 npm run tvos:test
/// With TEST_RUNNER_FLOWPLAN_MOCK_RESTART=1 the last test waits until the
/// mock is stopped and started again (by hand, within 3 minutes).
@MainActor
@Suite("Against the mock", .serialized, .enabled(if: ProcessInfo.processInfo.environment["FLOWPLAN_MOCK"] != nil))
struct MockIntegrationTests {
    static let base = ProcessInfo.processInfo.environment["FLOWPLAN_MOCK"] ?? "http://localhost:4400"
    static let shared = Shared()

    @MainActor
    final class Shared {
        lazy var model: DisplayModel = {
            let defaults = UserDefaults(suiteName: "mock-\(UUID().uuidString)")!
            return DisplayModel(
                device: DeviceInfo(model: "Apple TV (tests)", appVersion: "1.4.1", build: "1040100", osVersion: "17.0", lang: "de"),
                allowLocalHTTP: true, store: MemoryPairingStore(), preferences: DisplayPreferences(defaults: defaults),
                cache: StateCache(directory: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true))
            )
        }()
    }

    var model: DisplayModel { Self.shared.model }

    private func mock(_ path: String) async throws {
        let (_, response) = try await URLSession.shared.data(from: URL(string: Self.base + path)!)
        #expect((response as? HTTPURLResponse)?.statusCode == 200)
    }

    @discardableResult
    private func until(_ seconds: Double, _ what: String, _ condition: () -> Bool) async -> Bool {
        let deadline = Date().addingTimeInterval(seconds)
        while !condition(), Date() < deadline { try? await Task.sleep(for: .milliseconds(100)) }
        let met = condition()
        if !met { Issue.record("timed out: \(what) (phase \(model.phase), showing \(model.screen()?.showing ?? "-"))") }
        return met
    }

    @Test func t1_pairs() async throws {
        try await mock("/mock/fail/0")
        try await mock("/mock/scene/busy")
        model.start()
        model.submit(address: Self.base)
        await until(5, "a code") { if case .pairing(.code) = model.phase { true } else { false } }
        // The mock accepts the code by itself after 5 seconds.
        await until(15, "paired") { model.phase == .display && model.state != nil }
        #expect(model.displayName == "Besprechungsraum Alster")
        await until(10, "event stream") { model.streamConnected }
    }

    @Test(arguments: [
        ("free", "dashboard"), ("busy", "room"), ("private", "room"), ("checkin", "room"), ("wall", "dashboard"),
        ("off", "off"), ("present", "present"), ("board-present", "present"), ("message", "message"),
        ("share", "room"), ("call", "room"), ("recording", "room"),
    ])
    func t2_scene(scene: String, showing: String) async throws {
        try await mock("/mock/scene/\(scene)")
        // The `state` event makes the app read again, well within the 60 s
        // poll: a few seconds at most.
        await until(5, "scene \(scene)") {
            guard let now = model.screen()?.showing, let state = model.state else { return false }
            let kind = state.display?.kind.raw == (scene == "wall" ? "wall" : "room")
            let screen = showing == "dashboard" ? !["room", "off", "present", "message", "welcome"].contains(now) : now == showing || (showing == "room" && now == "notes")
            let details: Bool = switch scene {
            case "private": state.room?.current?.private == true
            case "checkin": state.room?.status.known == .checkin
            case "busy", "share", "call", "recording": state.room?.status.known == .busy && state.room?.current?.private == false
            case "free": state.room?.current == nil
            default: true
            }
            return kind && screen && details
        }
        if scene == "private" { #expect(model.state?.room?.current?.title == nil) }
    }

    @Test func t3_events() async throws {
        try await mock("/mock/scene/present")
        await until(5, "presenting") { model.state?.present != nil }
        try await mock("/mock/next")
        await until(5, "next slide") { model.state?.present?.index == 1 }
        try await mock("/mock/event/point")
        await until(5, "pointer") { model.present.pointer != nil }
        try await mock("/mock/event/identify")
        await until(5, "identify") { (model.identifyUntil ?? .distantPast) > Date() }
        try await mock("/mock/scene/busy")
        await until(5, "busy") { model.state?.present == nil }
    }

    @Test func t3_presentingAndNotes() async throws {
        try await mock("/mock/scene/present")
        await until(5, "first slide") { model.present.shownIndex == 0 && model.present.slides[1] != nil }
        // The remote moves the server's presentation as well.
        model.present.step(by: 1)
        #expect(model.present.shownIndex == 1)
        await until(5, "server at slide 2") { model.state?.present?.index == 1 && model.present.pendingMove == nil }
        try await mock("/mock/event/zoom")
        await until(5, "zoom") { model.present.zoom?.scale == 2 }
        try await mock("/mock/prev")
        await until(5, "back to slide 1") { model.present.shownIndex == 0 && model.present.zoom == nil }
        try await mock("/mock/scene/busy")
        await until(5, "busy") { model.state?.present == nil }
        await until(5, "notes") { model.notes.notes != nil }
        #expect(model.notes.transcribing)
        if case .notes = model.screen() {} else { Issue.record("no notes on screen: \(model.screen()?.showing ?? "-")") }
        try await mock("/mock/notes/add")
        await until(5, "new task") { model.notes.notes?.tasks.count == 3 }
        #expect(model.notes.isNew("task|Aufgabe 3 aus dem Gespräch|Anna", at: Date()))
        try await mock("/mock/notes/transcribing")
        await until(5, "not transcribed") { !model.notes.transcribing }
        try await mock("/mock/notes/hidden")
        await until(5, "notes hidden") { model.notes.notes == nil }
        if case .room = model.screen() {} else { Issue.record("not the room: \(model.screen()?.showing ?? "-")") }
        try await mock("/mock/notes/reset")
    }

    @Test func t4_failureKeepsTheState() async throws {
        try await mock("/mock/fail/503")
        await model.refreshState()
        #expect(model.health.lastError == "mock")
        #expect(model.state?.room?.name == "Alster")
        #expect(model.phase == .display)
        try await mock("/mock/fail/0")
        await model.refreshState()
        #expect(model.health.lastError == nil)
        await until(70, "stream back") { model.streamConnected }
    }

    @Test func t5_unpairLeadsToANewCode() async throws {
        try await mock("/mock/unpair")
        await until(10, "back to pairing") { if case .pairing = model.phase { true } else { false } }
        #expect(model.state == nil)
        await until(15, "paired again") { model.phase == .display && model.state != nil }
    }

    @Test(.enabled(if: ProcessInfo.processInfo.environment["FLOWPLAN_MOCK_RESTART"] != nil))
    func t6_mockRestarts() async throws {
        // Stop the mock now; the display keeps its state and marks it.
        await until(120, "mock stopped") { model.health.lastError == "unreachable" }
        #expect(model.state != nil)
        #expect(model.phase == .display)
        // Start it again: it forgot the token, so the display pairs anew.
        await until(180, "paired with the new mock") { model.phase == .display && model.state != nil && model.health.lastError == nil && model.streamConnected }
    }
}
