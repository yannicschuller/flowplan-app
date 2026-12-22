import Foundation
import Testing
@testable import FlowplanCore

/// Presenting (§7) and the live notes (§9) without a view: what is loaded
/// ahead, what is on screen, the remote, pointer and zoom, what is new.
@MainActor
@Suite("Presenting and notes")
struct PresentTests {
    private func decode<T: Decodable>(_ type: T.Type, _ json: String) -> T {
        try! JSONDecoder.display.decode(T.self, from: Data(json.utf8))
    }

    private func present(_ id: String = "p1", index: Int = 0, count: Int = 6) -> Present {
        decode(Present.self, #"{"id":"\#(id)","kind":"slides","title":"Q4","by":"Anna","count":\#(count),"index":\#(index)}"#)
    }

    private func move(_ id: String = "p1", index: Int?, pointer: String? = nil, zoom: String? = nil) -> PresentMove {
        var parts = [#""id":"\#(id)""#]
        if let index { parts.append(#""index":\#(index)"#) }
        if let pointer { parts.append(#""pointer":\#(pointer)"#) }
        if let zoom { parts.append(#""zoom":\#(zoom)"#) }
        return decode(PresentMove.self, "{\(parts.joined(separator: ","))}")
    }

    private func until(_ timeout: Duration = .seconds(3), _ condition: () -> Bool) async {
        let deadline = ContinuousClock.now + timeout
        while !condition(), ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(5)) }
    }

    /// A stand-in server for slides: answers at once unless held back.
    @MainActor
    final class Slides {
        var asked: [Int] = []
        var held: Set<Int> = []
        var failing: Set<Int> = []
        var moves: [Int] = []
        var moveFails = false
        var refreshed = 0
        var gate: CheckedContinuation<Void, Never>?

        func slide(_ index: Int) -> Slide {
            try! JSONDecoder.display.decode(Slide.self, from: Data(#"{"index":\#(index),"type":"slide","blocks":[{"type":"heading","level":1,"spans":[{"text":"Folie \#(index + 1)"}]}]}"#.utf8))
        }

        func model() -> PresentModel {
            let model = PresentModel(sleep: { _ in try await Task.sleep(for: .milliseconds(5)) })
            model.configure(
                loader: { [self] _, index, _ in
                    asked.append(index)
                    while held.contains(index) { try await Task.sleep(for: .milliseconds(5)) }
                    if failing.contains(index) { throw APIError.unreachable(.notConnectedToInternet) }
                    return .fresh(slide(index), etag: "\"s\(index)\"")
                },
                mover: { [self] _, index in
                    moves.append(index)
                    await withCheckedContinuation { gate = $0 }
                    if moveFails { throw APIError.status(403, code: "not_allowed", retryAfter: nil) }
                },
                refresh: { [self] in refreshed += 1 }
            )
            return model
        }

        func release() {
            gate?.resume()
            gate = nil
        }
    }

    @Test func theCurrentSlideAndItsNeighboursAreLoaded() async {
        let server = Slides()
        let model = server.model()
        model.update(present(index: 2))
        await until { model.slides.count == 3 }
        #expect(Set(model.slides.keys) == [1, 2, 3])
        #expect(model.shownIndex == 2)
        #expect(!model.isWaiting)
        // The next one was loaded ahead: the change is there at once.
        model.apply(move(index: 3))
        #expect(model.shownIndex == 3)
        await until { model.slides[4] != nil }
        #expect(model.slides[4] != nil)
    }

    @Test func theSlideBeforeStaysUntilTheNextHasArrived() async {
        let server = Slides()
        let model = server.model()
        model.update(present(index: 0))
        await until { model.slides.count == 2 }
        server.held = [4]
        model.apply(move(index: 4))
        #expect(model.index == 4)
        #expect(model.shownIndex == 0)
        #expect(model.isWaiting)
        server.held = []
        await until { model.shownIndex == 4 }
        #expect(model.shownIndex == 4)
        // Far slides are forgotten.
        model.update(present(index: 4))
        #expect(model.slides[0] == nil)
    }

    @Test func aSlideThatFailsIsTriedAgain() async {
        let server = Slides()
        let model = server.model()
        server.failing = [0]
        model.update(present(index: 0))
        await until { model.failed.contains(0) }
        #expect(model.shownIndex == nil)
        server.failing = []
        await until { model.shownIndex == 0 }
        #expect(model.failed.isEmpty)
    }

    @Test func theRemoteMovesAtOnceAndSendsOneMoveAtATime() async {
        let server = Slides()
        let model = server.model()
        model.update(present(index: 1))
        await until { model.slides.count == 3 }
        model.step(by: 1)
        #expect(model.index == 2)
        #expect(model.shownIndex == 2)
        await until { server.moves == [2] }
        // Quick presses while the first is on its way: sent as one.
        model.step(by: 1)
        model.step(by: 1)
        #expect(model.index == 4)
        // An event of the old index does not throw the remote back.
        model.apply(move(index: 2))
        #expect(model.index == 4)
        server.release()
        await until { server.moves == [2, 4] }
        server.release()
        await until { model.pendingMove == nil }
        #expect(server.moves == [2, 4])
        #expect(model.index == 4)
        // Not beyond the last slide.
        model.step(by: 1)
        model.step(by: 1)
        #expect(model.index == 5)
        await until { server.moves.count == 3 }
        server.release()
        await until { model.pendingMove == nil }
        model.step(by: 1)
        #expect(model.index == 5)
        #expect(server.moves == [2, 4, 5])
    }

    @Test func aFailedMoveGivesTheServersSlideBack() async {
        let server = Slides()
        let model = server.model()
        model.update(present(index: 1))
        await until { model.slides.count == 3 }
        server.moveFails = true
        model.step(by: -1)
        #expect(model.index == 0)
        await until { server.gate != nil }
        server.release()
        await until { model.pendingMove == nil }
        #expect(model.index == 1)
        #expect(server.refreshed == 1)
    }

    @Test func afterAnInterruptionTheStateWins() async {
        let server = Slides()
        let model = server.model()
        model.update(present(index: 1))
        model.apply(move(index: 1, pointer: #"{"x":0.6,"y":0.4}"#))
        #expect(model.pointer?.x == 0.6)
        // Reconnected: the state says slide 5.
        model.update(present(index: 5))
        #expect(model.index == 5)
        #expect(model.pointer == nil)
        // Another presentation starts from nothing.
        await until { model.slides[5] != nil }
        model.update(present("p2", index: 0, count: 2))
        #expect(model.slides[5] == nil)
        #expect(model.index == 0)
        model.update(nil)
        #expect(model.present == nil)
        #expect(model.slide == nil)
    }

    @Test func pointerAndZoomBelongToTheirSlide() {
        let model = Slides().model()
        model.update(present(index: 2))
        model.apply(move(index: 2, pointer: #"{"x":0.3,"y":0.35}"#, zoom: #"{"x":0.3,"y":0.35,"scale":2}"#))
        #expect(model.pointer?.y == 0.35)
        #expect(model.zoom?.scale == 2)
        // Without a pointer: hidden. A zoom of 1 is none.
        model.apply(move(index: 2, zoom: #"{"x":0.5,"y":0.5,"scale":1}"#))
        #expect(model.pointer == nil)
        #expect(model.zoom == nil)
        // A pointer for another presentation is not ours.
        model.apply(move("other", index: 2, pointer: #"{"x":0.1,"y":0.1}"#))
        #expect(model.pointer == nil)
        model.apply(move(index: 2, pointer: #"{"x":0.1,"y":0.1}"#))
        model.apply(move(index: 3))
        #expect(model.index == 3)
        #expect(model.pointer == nil)
        model.apply(move(index: nil, pointer: #"{"x":0.2,"y":0.2}"#))
        #expect(model.pointer?.x == 0.2)
    }

    @Test func zoomKeepsInsideTheSlide() {
        func zoom(_ json: String) -> SlideZoom {
            SlideZoom(try! JSONDecoder.display.decode(PresentMove.Zoom.self, from: Data(json.utf8)))
        }
        #expect(SlideZoom(nil) == .none)
        #expect(zoom(#"{"x":0.2,"y":0.2,"scale":0.5}"#) == .none)
        let centre = zoom(#"{"x":0.5,"y":0.5,"scale":2}"#)
        #expect(centre == SlideZoom(scale: 2, x: 0, y: 0))
        // The point comes to the middle of the screen…
        let inside = zoom(#"{"x":0.4,"y":0.6,"scale":2}"#)
        let placed = inside.place(x: 0.4, y: 0.6)
        #expect(abs(placed.x - 0.5) < 1e-9 && abs(placed.y - 0.5) < 1e-9)
        // …unless that would show what is beyond the edge.
        let corner = zoom(#"{"x":0,"y":1,"scale":2}"#)
        #expect(corner == SlideZoom(scale: 2, x: 0.5, y: -0.5))
        #expect(corner.place(x: 0, y: 1) == (0, 1))
        #expect(zoom(#"{"x":0.5,"y":0.5,"scale":50}"#).scale == SlideZoom.maxScale)
    }

    // MARK: - Notes

    private func notes(_ json: String) -> Notes { decode(Notes.self, json) }

    @Test func whatIsNewInTheNotes() {
        let first = notes(#"{"rev":"1","tasks":[{"text":"Angebot","person":"Ben","done":false}],"decisions":[{"text":"Montag"}],"summary":[]}"#)
        #expect(NotesChanges.keys(from: nil, to: first).isEmpty)
        let second = notes(#"{"rev":"2","tasks":[{"text":"Angebot","person":"Ben","done":true},{"text":"Raum","done":false}],"decisions":[{"text":"Montag"},{"text":"Budget"}],"summary":[{"type":"paragraph","spans":[{"text":"Kurz"}]}],"agenda":[]}"#)
        let keys = NotesChanges.keys(from: first, to: second)
        #expect(keys == ["task|Angebot|Ben", "task|Raum|", "decision|Budget", "summary|0"])
        #expect(NotesChanges.keys(from: second, to: second).isEmpty)
    }

    @Test func notesAreReadWhileABookingRunsAndAllowed() throws {
        let busy = try Fixture.decode(DisplayState.self, "state-busy")
        let now = busy.at.date
        #expect(NotesModel.wanted(busy, now: now))
        #expect(!NotesModel.wanted(try Fixture.decode(DisplayState.self, "state-free"), now: now))
        var off = busy
        off.features?.notes = false
        #expect(!NotesModel.wanted(off, now: now))
        #expect(!NotesModel.wanted(busy, now: busy.room!.current!.end.date))
    }

    @Test func theNotesModelFollowsTheServer() async {
        var answers: [Result<Fetched<Notes>, Error>] = []
        var asked = 0
        var clock = Date(timeIntervalSince1970: 1_000_000)
        let model = NotesModel(now: { clock })
        model.configure(loader: { _ in
            asked += 1
            return try (answers.isEmpty ? .success(.notModified) : answers.removeFirst()).get()
        }, streamUp: { true })
        answers = [.success(.fresh(notes(#"{"rev":"1","tasks":[],"decisions":[],"transcribing":true}"#), etag: "a"))]
        model.update(wanted: true)
        await until { model.notes != nil }
        #expect(model.transcribing)
        #expect(model.highlights.isEmpty)
        // An event with the rev already shown asks nothing.
        let before = asked
        model.changed(rev: "1")
        try? await Task.sleep(for: .milliseconds(30))
        #expect(asked == before)
        answers = [.success(.fresh(notes(#"{"rev":"2","tasks":[{"text":"Neu","done":false}],"decisions":[],"transcribing":true}"#), etag: "b"))]
        model.changed(rev: "2")
        await until { model.notes?.rev == "2" }
        #expect(model.isNew("task|Neu|", at: clock))
        clock = clock.addingTimeInterval(NotesModel.highlightFor + 1)
        #expect(!model.isNew("task|Neu|", at: clock))
        // A failure keeps what is shown; 404 hides the notes.
        answers = [.failure(APIError.unreachable(.timedOut))]
        model.update(wanted: true)
        await until { answers.isEmpty }
        try? await Task.sleep(for: .milliseconds(20))
        #expect(model.notes?.rev == "2")
        answers = [.failure(APIError.status(404, code: "no_notes", retryAfter: nil))]
        model.update(wanted: true)
        await until { model.notes == nil }
        #expect(!model.transcribing)
        // The booking is over: nothing is read any more.
        answers = [.success(.fresh(notes(#"{"rev":"3","transcribing":true}"#), etag: "c"))]
        model.update(wanted: true)
        await until { model.notes != nil }
        model.update(wanted: false)
        #expect(model.notes == nil)
        #expect(!model.transcribing)
    }

    @Test func aRoomDisplayShowsTheNotesWhileABookingRuns() throws {
        let busy = try Fixture.decode(DisplayState.self, "state-busy")
        let now = busy.at.date
        #expect(Screen.decide(busy, now: now).showing == "room")
        let notes = Screen.decide(busy, now: now, notes: true)
        guard case .notes = notes else { Issue.record("no notes: \(notes)"); return }
        #expect(notes.showing == "notes")
        // The room view, when asked for; a door display keeps its room view.
        guard case .room = Screen.decide(busy, now: now, roomAsked: true, notes: true) else { Issue.record("not the room"); return }
        var door = busy
        door.display = decode(DisplayInfo.self, #"{"id":"d","name":"Tür","kind":"door"}"#)
        guard case .room = Screen.decide(door, now: now, notes: true) else { Issue.record("not the room"); return }
        // Presenting comes first.
        var presenting = busy
        presenting.present = present()
        #expect(Screen.decide(presenting, now: now, notes: true).showing == "present")
    }

    // MARK: - The shown slide once a minute (§7)

    /// A server whose slides change, and a minute that passes on demand.
    @MainActor
    final class Changing {
        var asked: [(index: Int, tag: String?)] = []
        var version = 1
        var status = 0
        var held = false
        var refreshed = 0
        let minute = Minute()

        func model(ready: @escaping @MainActor () -> Bool = { true }) -> PresentModel {
            let minute = minute
            let model = PresentModel(sleep: { try await minute.wait($0) })
            model.prepare = { _ in ready() }
            model.configure(
                loader: { [self] _, index, tag in
                    asked.append((index, tag))
                    let text = "Folie \(index + 1) v\(version)", now = "\"s\(index)-\(version)\"", status = status
                    while held { try await Task.sleep(for: .milliseconds(5)) }
                    if status != 0 { throw APIError.status(status, code: "ended", retryAfter: nil) }
                    if tag == now { return .notModified }
                    return .fresh(try JSONDecoder.display.decode(Slide.self, from: Data(#"{"index":\#(index),"type":"slide","blocks":[{"type":"heading","level":1,"spans":[{"text":"\#(text)"}]}]}"#.utf8)), etag: now)
                },
                mover: { _, _ in },
                refresh: { [self] in refreshed += 1 }
            )
            return model
        }
    }

    final class Minute: @unchecked Sendable {
        private let lock = NSLock()
        private var passed = 0
        func pass() { lock.withLock { passed += 1 } }
        func wait(_ seconds: TimeInterval) async throws {
            #expect(seconds == PresentModel.revalidateAfter)
            while !lock.withLock({ if passed > 0 { passed -= 1; return true }; return false }) { try await Task.sleep(for: .milliseconds(5)) }
        }
    }

    private func text(_ slide: Slide?) -> String {
        slide.map { String(describing: $0.kind) } ?? ""
    }

    @Test func theShownSlideIsAskedForEveryMinuteAnd304ChangesNothing() async throws {
        let server = Changing()
        let model = server.model()
        model.update(present(index: 1))
        await until { model.slides.count == 3 }
        try await Task.sleep(for: .milliseconds(50))
        #expect(server.asked.count == 3, "nothing before the minute is over")
        let before = model.slides
        for round in 1...2 {
            server.minute.pass()
            await until { server.asked.count == 3 + round }
            try await Task.sleep(for: .milliseconds(30))
            #expect(server.asked.count == 3 + round, "one request a minute")
            #expect(server.asked.last?.index == 1)
            #expect(server.asked.last?.tag == "\"s1-1\"")
        }
        #expect(model.slides == before)
        model.clear()
        server.minute.pass()
        try await Task.sleep(for: .milliseconds(50))
        #expect(server.asked.count == 5, "nothing after the presentation")
    }

    @Test func aChangedSlideTakesThePlaceOfTheOldOneWhenItsPicturesAreThere() async throws {
        let server = Changing()
        var ready = false
        let model = server.model(ready: { ready })
        model.update(present(index: 1))
        await until { model.slides.count == 3 }
        server.version = 2
        server.minute.pass()
        await until { server.asked.count == 4 }
        try await Task.sleep(for: .milliseconds(30))
        #expect(text(model.slides[1]).contains("v1"), "the old one stays until the pictures are there")
        #expect(model.shownIndex == 1)
        ready = true
        server.minute.pass()
        await until { text(model.slides[1]).contains("v2") }
        #expect(server.asked.last?.tag == "\"s1-1\"", "asked again with the tag of what is shown")
        #expect(text(model.slides[1]).contains("v2"))
        #expect(model.shownIndex == 1)
        #expect(!model.isWaiting)
        model.clear()
    }

    @Test func aLateAnswerForAnotherSlideIsDropped() async throws {
        let server = Changing()
        let model = server.model()
        model.update(present(index: 1))
        await until { model.slides.count == 3 }
        server.version = 2
        server.held = true
        server.minute.pass()
        await until { server.asked.count == 4 }
        model.apply(move(index: 2))
        #expect(model.shownIndex == 2)
        server.held = false
        await until { model.slides[3] != nil }
        try await Task.sleep(for: .milliseconds(30))
        #expect(text(model.slides[1]).contains("v1"), "dropped")
        #expect(model.shownIndex == 2)
        // Back on it: asked for again at once.
        model.apply(move(index: 1))
        await until { text(model.slides[1]).contains("v2") }
        #expect(text(model.slides[1]).contains("v2"))
        model.clear()
    }

    @Test func anEndedPresentationIsNoticedByTheMinute() async throws {
        let server = Changing()
        let model = server.model()
        model.update(present(index: 1))
        await until { model.slides.count == 3 }
        server.status = 410
        server.minute.pass()
        await until { server.refreshed == 1 }
        #expect(server.refreshed == 1, "410: the state is read")
        #expect(model.shownIndex == 1, "until then nothing changes")
        model.clear()
    }
}
