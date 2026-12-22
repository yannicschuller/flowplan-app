import Foundation
import Testing
@testable import FlowplanCore

/// What fits, how a dashboard wraps, how lists count (Layout.swift).
@Suite("Content layout")
struct LayoutTests {
    @Test func fitLeavesRoomForMore() {
        // 3 × 100 with 10 between: 320 high.
        #expect(Fit.count(heights: [100, 100, 100], available: 320, spacing: 10, footer: 40) == 3)
        // Not all fit: the footer's room is kept free as well.
        #expect(Fit.count(heights: [100, 100, 100, 100], available: 320, spacing: 10, footer: 40) == 2)
        #expect(Fit.count(heights: [400], available: 320, spacing: 10, footer: 40) == 0)
        #expect(Fit.count(heights: [], available: 320, spacing: 10) == 0)
    }

    @Test func pagesNeverShrinkAndKeepOrder() {
        #expect(Fit.pages(heights: [100, 100, 100, 100], available: 210, spacing: 10) == [0..<2, 2..<4])
        // Taller than a page: a page of its own.
        #expect(Fit.pages(heights: [50, 500, 50], available: 210, spacing: 10) == [0..<1, 1..<2, 2..<3])
        #expect(Fit.pages(heights: [], available: 210, spacing: 10) == [])
        #expect(Fit.chunks(count: 7, size: 5) == [0..<5, 5..<7])
        #expect(Fit.chunks(count: 0, size: 5) == [])
    }

    @Test func dashboardWrapsInFourColumns() throws {
        let content = try Fixture.decode(Content.self, "content-dashboard")
        guard case .dashboard(let dashboard) = content.body else { Issue.record("no dashboard"); return }
        // The unavailable tile and the unknown type are left out.
        let rows = DashboardGrid.rows(dashboard.tiles)
        #expect(rows.flatMap { $0 }.map(\.id) == ["t1", "t2", "t3", "t4", "t5", "t6"])
        // small + small + medium | medium + medium | full
        #expect(rows.map { $0.map(\.id) } == [["t1", "t2", "t3"], ["t4", "t5"], ["t6"]])
        #expect(rows.map(DashboardGrid.isLow) == [false, false, false])
        // The playlist's body on a 1080p screen (and in 4K, the same points)
        // is 763 points high inside the overscan margins, 699 with the
        // transcription strip: two tall rows fill the first page, the third
        // gets a page of its own.
        #expect(DashboardGrid.pages(rows, available: 763, spacing: 28) == [0..<2, 2..<3])
        #expect(DashboardGrid.pages(rows, available: 699, spacing: 28) == [0..<2, 2..<3])
        #expect(DashboardGrid.heights(Array(rows[0..<2]), available: 763, spacing: 28) == [367.5, 367.5])
        // Alone on its page it fills the page as well.
        #expect(DashboardGrid.heights([rows[2]], available: 763, spacing: 28) == [763])
        // A page too low for its rows never squeezes them.
        #expect(DashboardGrid.heights(Array(rows[0..<2]), available: 500, spacing: 28) == [320, 320])
    }

    @Test func pagesFillTheScreenBeforeBreaking() throws {
        let tall = #"{"id":"%@","size":"full","type":"chart","kind":"bar","points":[]}"#
        let low = #"{"id":"%@","size":"full","type":"number","text":"1"}"#
        let tiles = [tall, tall, tall, low, tall].enumerated().map { String(format: $1, "t\($0)") }
        let json = "{\"tiles\":[\(tiles.joined(separator: ","))]}"
        let dashboard = try JSONDecoder.display.decode(DashboardBody.self, from: Data(json.utf8))
        let rows = DashboardGrid.rows(dashboard.tiles)
        #expect(rows.count == 5)
        // No page ends while the next row would still fit at its least height.
        for available in [699.0, 763, 830, 1000] {
            let pages = DashboardGrid.pages(rows, available: available, spacing: 28)
            #expect(pages.flatMap { Array($0) } == Array(0..<5))
            for page in pages.dropLast() {
                let next = rows[page.upperBound]
                let used = page.map { DashboardGrid.isLow(rows[$0]) ? DashboardGrid.low : DashboardGrid.tall }.reduce(0, +) + 28 * Double(page.count)
                #expect(used + (DashboardGrid.isLow(next) ? DashboardGrid.low : DashboardGrid.tall) > available)
            }
            // Every page is filled to its bottom.
            for page in pages {
                let heights = DashboardGrid.heights(Array(rows[page]), available: available, spacing: 28)
                #expect(abs(heights.reduce(0, +) + 28 * Double(page.count - 1) - available) < 0.01)
            }
        }
        #expect(DashboardGrid.pages(rows, available: 763, spacing: 28) == [0..<2, 2..<4, 4..<5])
    }

    @Test func rowsOfNumbersAreLow() throws {
        let json = #"{"tiles":[{"id":"a","size":"full","type":"number","text":"1"},{"id":"b","size":"full","type":"number","text":"2"},{"id":"c","size":"large","type":"chart","kind":"bar","points":[]},{"id":"d","size":"huge","type":"number","text":"3"}]}"#
        let dashboard = try JSONDecoder.display.decode(DashboardBody.self, from: Data(json.utf8))
        let rows = DashboardGrid.rows(dashboard.tiles)
        // An unknown size is one column wide.
        #expect(rows.map { $0.map(\.id) } == [["a"], ["b"], ["c", "d"]])
        #expect(DashboardGrid.pages(rows, available: 763, spacing: 28) == [0..<2, 2..<3])
        // Numbers only: they share the page.
        #expect(DashboardGrid.heights(Array(rows[0..<2]), available: 763, spacing: 28) == [367.5, 367.5])
        // A row of numbers and a tall one: the tall one takes the rest.
        #expect(DashboardGrid.heights(Array(rows[1..<3]), available: 763, spacing: 28) == [300, 435])
    }

    @Test func pagesGetTimeToBeRead() throws {
        let item = try JSONDecoder.display.decode(PlaylistItem.self, from: Data(#"{"id":"a","type":"page","seconds":null}"#.utf8))
        #expect(PlaylistTiming.seconds(item, rotate: 30) == 30)
        #expect(PlaylistTiming.seconds(item, rotate: nil) == PlaylistClock.fallbackSeconds)
        #expect(PlaylistTiming.page(item, rotate: 30, pages: 2) == 15)
        // Six pages in 30 s would be 5 s each: at least 10 s, so 60 s in all.
        #expect(PlaylistTiming.page(item, rotate: 30, pages: 6) == 10)
        #expect(PlaylistTiming.length(item, rotate: 30, pages: 6) == 60)
        #expect(PlaylistTiming.pageIndex(elapsed: 25, page: 10, pages: 3) == 2)
        #expect(PlaylistTiming.pageIndex(elapsed: 35, page: 10, pages: 3) == 0)
        #expect(PlaylistTiming.pageIndex(elapsed: 35, page: 10, pages: 1) == 0)
        let own = try JSONDecoder.display.decode(PlaylistItem.self, from: Data(#"{"id":"a","type":"page","seconds":45}"#.utf8))
        #expect(PlaylistTiming.seconds(own, rotate: 30) == 45)
    }

    @Test func listsCountPerDepthFromStart() throws {
        let json = #"{"type":"list","ordered":true,"start":4,"items":[{"spans":[],"depth":0},{"spans":[],"depth":1},{"spans":[],"depth":1},{"spans":[],"depth":1,"ordered":false},{"spans":[],"depth":0},{"spans":[],"depth":1},{"spans":[],"depth":0,"checked":true}]}"#
        guard case .list(let ordered, let start, let items) = try JSONDecoder.display.decode(Block.self, from: Data(json.utf8)) else { Issue.record("no list"); return }
        #expect(start == 4)
        #expect(ListMarker.markers(ordered: ordered, start: start, items: items) == [.number(4), .number(1), .number(2), .bullet(depth: 1), .number(5), .number(1), .check(true)])
        #expect(ListMarker.markers(ordered: false, start: nil, items: Array(items.prefix(2))) == [.bullet(depth: 0), .bullet(depth: 1)])
    }

    @Test func calendarDaysWithEvents() throws {
        let json = #"{"from":"2026-12-21","days":7,"events":[{"id":"b","day":"2026-12-21","start":2000,"end":3000,"title":"B"},{"id":"a","day":"2026-12-21","start":1000,"title":"A"},{"id":"x","day":"2026-12-22","endDay":"2026-12-24","start":null,"title":"Messe"},{"id":"o","day":"2026-12-31","title":"Later"}]}"#
        let body = try JSONDecoder.display.decode(CalendarBody.self, from: Data(json.utf8))
        let days = CalendarDays.days(body, today: "2026-12-21")
        #expect(days.map(\.date) == ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27"])
        #expect(days[0].events.map(\.id) == ["a", "b"])
        #expect(days[1].events.map(\.id) == ["x"])
        #expect(days[3].events.map(\.id) == ["x"])
        #expect(days[4].events.isEmpty)
        // Without `from`: from today; over a month end.
        let open = try JSONDecoder.display.decode(CalendarBody.self, from: Data(#"{"days":3}"#.utf8))
        #expect(CalendarDays.days(open, today: "2026-12-31").map(\.date) == ["2026-12-31", "2027-01-01", "2027-01-02"])
        #expect(CalendarDays.days(open, today: "nonsense").isEmpty)
    }

    @Test func moreCountsWhatWasNotSent() {
        #expect(More.hidden(total: 12, sent: 3, shown: 2) == 10)
        #expect(More.hidden(total: nil, sent: 3, shown: 3) == 0)
        #expect(More.hidden(total: 1, sent: 3, shown: 1) == 2)
    }

    @Test func cacheKeepsItsLimit() {
        var cache = LRUCache<String, Int>(limit: 10)
        cache.insert(1, for: "a", cost: 4)
        cache.insert(2, for: "b", cost: 4)
        _ = cache.value("a")
        cache.insert(3, for: "c", cost: 4)
        // b was used least recently.
        #expect(cache.peek("b") == nil)
        #expect(cache.peek("a") == 1)
        #expect(cache.peek("c") == 3)
        #expect(cache.cost == 8)
        cache.insert(4, for: "huge", cost: 11)
        #expect(cache.peek("huge") == nil)
        cache.insert(5, for: "a", cost: 2)
        #expect(cache.cost == 6)
        cache.removeAll()
        #expect(cache.count == 0 && cache.cost == 0)
    }
}

/// The playlist as it plays: rotation, loading ahead, skipping, the remote.
@MainActor
@Suite("Playlist")
struct PlayerTests {
    @MainActor
    final class Loader {
        var answers: [String: [Result<Fetched<Content>, Error>]] = [:]
        var requests: [(id: String, etag: String?)] = []
        /// Ids whose loading never ends (until `release`).
        var hold: Set<String> = []
        private var waiting: [String: CheckedContinuation<Void, Never>] = [:]

        func content(_ id: String, _ type: String = "page", rev: String = "r1", title: String? = nil) -> Content {
            let json = #"{"id":"\#(id)","type":"\#(type)","rev":"\#(rev)","title":"\#(title ?? id)","body":{}}"#
            return try! JSONDecoder.display.decode(Content.self, from: Data(json.utf8))
        }

        func answer(_ id: String, _ result: Result<Fetched<Content>, Error>) { answers[id, default: []].append(result) }

        func load(_ id: String, _ etag: String?) async throws -> Fetched<Content> {
            requests.append((id, etag))
            if hold.contains(id) { await withCheckedContinuation { waiting[id] = $0 } }
            // Each answer is used once, then the content itself.
            var list = answers[id] ?? []
            let result: Result<Fetched<Content>, Error> = list.isEmpty ? .success(.fresh(content(id), etag: "\"\(id)\"")) : list.removeFirst()
            answers[id] = list
            return try result.get()
        }

        func release(_ id: String) {
            hold.remove(id)
            waiting.removeValue(forKey: id)?.resume()
        }

        func count(_ id: String) -> Int { requests.filter { $0.id == id }.count }
    }

    let clock = TestClock()
    let loader = Loader()
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    let server = ServerAddress(url: URL(string: "https://flowplan.example")!)

    private func player(disk: ContentDiskCache? = nil) -> ContentModel {
        let player = ContentModel(disk: disk ?? ContentDiskCache(directory: directory), now: { [clock] in clock.now }, sleep: { _ in })
        player.configure(server: server) { [loader] id, etag in try await loader.load(id, etag) }
        return player
    }

    private func playlist(_ ids: [String], rotate: Double = 30, seconds: [String: Double] = [:], revs: [String: String] = [:], types: [String: String] = [:]) -> Playlist {
        let items = ids.map { id in
            #"{"id":"\#(id)","type":"\#(types[id] ?? "page")","title":"\#(id)","rev":"\#(revs[id] ?? "r1")","seconds":\#(seconds[id].map { String($0) } ?? "null")}"#
        }.joined(separator: ",")
        return try! JSONDecoder.display.decode(Playlist.self, from: Data(#"{"rotateSeconds":\#(rotate),"items":[\#(items)]}"#.utf8))
    }

    private func drain() async {
        for _ in 0..<20 { await Task.yield() }
    }

    private func advance(_ seconds: TimeInterval, _ player: ContentModel) {
        clock.now = clock.now.addingTimeInterval(seconds)
        player.step()
    }

    @Test func startsWithTheFirstAndLoadsTheNextAhead() async {
        let player = player()
        player.update(playlist(["a", "b", "c"]))
        #expect(player.current?.id == "a")
        await drain()
        #expect(player.content?.id == "a")
        #expect(loader.count("a") == 1)
        #expect(loader.count("b") == 1)
        #expect(loader.count("c") == 0)
        #expect(player.next?.id == "b")
    }

    @Test func rotatesByOwnSecondsOrRotateSeconds() async {
        let player = player()
        player.update(playlist(["a", "b", "c"], rotate: 30, seconds: ["b": 10]))
        await drain()
        advance(29, player)
        #expect(player.current?.id == "a")
        advance(1, player)
        #expect(player.current?.id == "b")
        await drain()
        advance(10, player)
        #expect(player.current?.id == "c")
        await drain()
        advance(30, player)
        #expect(player.current?.id == "a")
        // Loaded once and then known: no new request for a.
        #expect(loader.count("a") == 1)
    }

    @Test func waitsForTheNextToLoadThenPassesOver() async {
        loader.hold = ["b"]
        let player = player()
        player.update(playlist(["a", "b", "c"]))
        await drain()
        advance(30, player)
        // b is still loading: a stays.
        #expect(player.current?.id == "a")
        advance(ContentModel.patience - 1, player)
        #expect(player.current?.id == "a")
        await drain()
        // c is not loaded either (only the next one is loaded ahead) …
        advance(2, player)
        #expect(player.current?.id == "a")
        loader.release("b")
        await drain()
        advance(1, player)
        #expect(player.current?.id == "b")
    }

    @Test func skipsUnavailableAndNotAssigned() async {
        loader.answer("b", .success(.fresh(loader.content("b", "unavailable"), etag: nil)))
        loader.answer("c", .failure(APIError.status(403, code: "not_assigned", retryAfter: nil)))
        let player = player()
        player.update(playlist(["a", "b", "c", "d"]))
        await drain()
        // b is skipped, so c is loaded ahead, and skipped as well.
        #expect(player.unavailable == ["b", "c"])
        #expect(loader.count("c") == 1)
        #expect(player.next?.id == "d")
        await drain()
        advance(30, player)
        #expect(player.current?.id == "d")
        // A new rev may make it showable again.
        player.update(playlist(["a", "b", "c", "d"], revs: ["b": "r2"]))
        #expect(!player.unavailable.contains("b"))
    }

    @Test func unknownTypesAreNotEvenAsked() async {
        let player = player()
        player.update(playlist(["a", "x"], types: ["x": "hologram"]))
        await drain()
        #expect(player.items.map(\.id) == ["a"])
        #expect(loader.count("x") == 0)
        // An unknown body type answered for a known item: skipped too.
        loader.answer("b", .success(.fresh(loader.content("b", "hologram"), etag: nil)))
        player.update(playlist(["a", "b"]))
        await drain()
        #expect(player.unavailable == ["b"])
    }

    @Test func failedItemIsPassedOverAndTriedAgain() async {
        loader.answer("b", .failure(APIError.unreachable(.notConnectedToInternet)))
        let player = player()
        player.update(playlist(["a", "b", "c"]))
        await drain()
        #expect(player.slot("b") == .failed)
        // c is loaded ahead instead.
        #expect(player.next?.id == "c")
        await drain()
        #expect(loader.count("c") == 1)
        advance(30, player)
        #expect(player.current?.id == "c")
        await drain()
        advance(30, player)
        #expect(player.current?.id == "a")
        // A minute later b is tried again, and shown.
        await drain()
        #expect(loader.count("b") == 2)
        advance(30, player)
        #expect(player.current?.id == "b")
    }

    @Test func nothingElseToShowKeepsTheCurrent() async {
        loader.answer("b", .failure(APIError.unreachable(.notConnectedToInternet)))
        let player = player()
        player.update(playlist(["a", "b"]))
        await drain()
        advance(30 + ContentModel.patience + 1, player)
        #expect(player.current?.id == "a")
        // Offline with something kept: it stays on screen.
        loader.answer("a", .failure(APIError.unreachable(.notConnectedToInternet)))
        player.invalidate("a", rev: "r9")
        await drain()
        #expect(player.content?.id == "a")
    }

    @Test func remoteHoldsTwoMinutesThenGoesOn() async {
        let player = player()
        player.update(playlist(["a", "b", "c"]))
        await drain()
        advance(5, player)
        player.move(by: -1)
        #expect(player.current?.id == "c")
        #expect(player.manualUntil == clock.now.addingTimeInterval(120))
        await drain()
        advance(60, player)
        #expect(player.current?.id == "c")
        advance(60, player)
        #expect(player.current?.id == "a")
        player.move(by: 1)
        #expect(player.current?.id == "b")
        // One item: the remote does nothing.
        player.update(playlist(["b"]))
        player.move(by: 1)
        #expect(player.current?.id == "b")
    }

    @Test func pagesLengthenTheItem() async {
        let player = player()
        player.update(playlist(["a", "b"], rotate: 15))
        await drain()
        player.report(pages: 3, for: "a")
        advance(15, player)
        #expect(player.current?.id == "a")
        #expect(player.page(at: clock.now) == 1)
        advance(15, player)
        #expect(player.current?.id == "b")
        #expect(player.page(at: clock.now) == 0)
    }

    @Test func oneItemDoesNotRotate() async {
        let player = player()
        player.update(playlist(["a"]))
        await drain()
        advance(3600, player)
        #expect(player.current?.id == "a")
        #expect(player.next == nil)
        #expect(loader.count("a") == 1)
    }

    @Test func eventsAndRevsLoadAgainWithTheTag() async {
        let player = player()
        player.update(playlist(["a", "b"]))
        await drain()
        // The same rev again: nothing to load.
        player.update(playlist(["a", "b"]))
        await drain()
        #expect(loader.count("a") == 1)
        // A content event: load again, with the ETag; 304 keeps it.
        loader.answer("a", .success(.notModified))
        player.invalidate("a", rev: "r2")
        await drain()
        #expect(loader.requests.last?.etag == "\"a\"")
        #expect(player.content?.id == "a")
        // A new rev in the state.
        loader.answer("a", .success(.fresh(loader.content("a", rev: "r3", title: "New"), etag: "\"a3\"")))
        player.update(playlist(["a", "b"], revs: ["a": "r3"]))
        await drain()
        #expect(player.content?.title == "New")
    }

    @Test func removedItemsAreForgotten() async {
        let player = player()
        player.update(playlist(["a", "b", "c"]))
        await drain()
        player.update(playlist(["c", "b"]))
        #expect(player.current?.id == "c")
        #expect(player.slot("a") == nil)
        player.update(nil)
        #expect(player.current == nil)
        #expect(player.slots.isEmpty)
    }

    @Test func keptOnDiskWithoutQRCodes() async {
        let disk = ContentDiskCache(directory: directory)
        let first = player(disk: disk)
        loader.answer("q", .success(.fresh(loader.content("q", "qr"), etag: nil)))
        first.update(playlist(["a", "q"], types: ["q": "qr"]))
        await drain()
        #expect(disk.load(id: "a", server: server)?.id == "a")
        #expect(disk.load(id: "q", server: server) == nil)
        #expect(disk.load(id: "a", server: ServerAddress(url: URL(string: "https://other.example")!)) == nil)
        // After a restart: shown at once; same rev, nothing loaded.
        let requests = loader.requests.count
        let second = player(disk: disk)
        second.update(playlist(["a", "q"], types: ["q": "qr"]))
        #expect(second.content?.id == "a")
        await drain()
        #expect(loader.requests.count == requests + 1)
        #expect(loader.requests.last?.id == "q")
        second.reset()
        #expect(disk.load(id: "a", server: server) == nil)
        #expect(second.generation == 1)
        #expect(second.current?.id == "a")
    }
}

/// The playlist inside the display model: which item the screen shows.
@MainActor
@Suite("Playlist on screen")
struct PlaylistScreenTests {
    @Test func screenShowsThePlayersItem() async throws {
        let transport = FakeTransport()
        let clock = TestClock()
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let store = MemoryPairingStore()
        let server = try ServerAddress.parse("http://localhost:4400", allowLocalHTTP: true).get()
        try store.save(Pairing(server: server, token: "fpt_test", name: "Foyer"))
        try transport.on("/api/display/state", fixture: "state-wall")
        for name in Fixture.contents { try transport.on("/api/display/content/\(name)", fixture: "content-\(name)") }
        transport.clear("/api/display/content/announcements")
        transport.on("/api/display/content/announcements", json: #"{"id":"announcements","type":"unavailable"}"#)
        let model = DisplayModel(
            device: DeviceInfo(model: "t", appVersion: "1", build: "1", osVersion: "17", lang: "de"), allowLocalHTTP: true, transport: transport, store: store,
            preferences: DisplayPreferences(defaults: UserDefaults(suiteName: "tests-\(UUID().uuidString)")!),
            cache: StateCache(directory: directory), contentCache: ContentDiskCache(directory: directory.appendingPathComponent("content")),
            now: { clock.now }, random: { 0.5 }, sleep: { _ in try await Task.sleep(for: .milliseconds(5)) }
        )
        model.start()
        let deadline = ContinuousClock.now + .seconds(5)
        while model.content.unavailable.isEmpty, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(10)) }
        #expect(model.screen()?.showing == "dashboard")
        #expect(model.content.unavailable == ["announcements"])
        #expect(model.content.next?.id == "roomPlan")
        model.content.move(by: 1)
        #expect(model.screen()?.showing == "roomPlan")
        // Every item unavailable: the welcome screen of a wall display.
        model.content.update(nil)
        #expect(model.screen()?.showing == "welcome")
        model.changeServer()
    }
}
