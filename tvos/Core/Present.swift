import Foundation
import Observation

/// Presenting (displays.md §7): the slide on screen, the neighbours loaded
/// ahead, pointer and zoom from the events, and the remote's left and
/// right. The views only read it and call its methods.
///
/// - The server's index is the truth: `present` in the state, moved by
///   `present` events. After a reconnect the state is read again and wins.
/// - A change is there at once when the slide is loaded ahead (the next and
///   the previous one always are); until a slide has arrived the one before
///   stays on screen, never an empty one.
/// - A slide may change while it is presented: the shown one is asked for
///   again every minute, and exchanged once its pictures are there.
/// - The remote moves at once on screen and tells the server (one request at
///   a time; quick presses are sent as one). When that fails, the server's
///   index comes back, without a word.
@MainActor
@Observable
public final class PresentModel {
    public typealias Loader = @MainActor (_ id: String, _ index: Int, _ etag: String?) async throws -> Fetched<Slide>
    public typealias Mover = @MainActor (_ id: String, _ index: Int) async throws -> Void

    /// Slides kept around the current one (the rest is forgotten).
    public static let window = 3
    /// A slide shown again after this long is asked for again (ETag).
    public nonisolated static let revalidateAfter: TimeInterval = 60

    /// The presentation of the state, nil when nobody presents.
    public private(set) var present: Present?
    /// The slide that should be on screen.
    public private(set) var index = 0
    /// The slide that is on screen: `index` once it is loaded, until then
    /// the one before. nil before the first slide arrived.
    public private(set) var shownIndex: Int?
    public private(set) var slides: [Int: Slide] = [:]
    /// Slides that could not be loaded (tried again by themselves).
    public private(set) var failed: Set<Int> = []
    /// Pointer and zoom of the slide on screen (§7), in 0…1 of the slide.
    public private(set) var pointer: PresentMove.Point?
    public private(set) var zoom: PresentMove.Zoom?
    /// When the slide last changed (the position shows for a moment).
    public private(set) var changedAt: Date = .distantPast

    /// Loads the pictures of a changed slide before it takes the place of
    /// the old one; false: they cannot be loaded now. Set by the view.
    @ObservationIgnored public var prepare: (@MainActor (Slide) async -> Bool)?

    @ObservationIgnored private var loader: Loader?
    @ObservationIgnored private var polling: Task<Void, Never>?
    @ObservationIgnored private var mover: Mover?
    @ObservationIgnored private var refresh: @MainActor () -> Void = {}
    @ObservationIgnored private let now: @MainActor () -> Date
    @ObservationIgnored private let sleep: @Sendable (TimeInterval) async throws -> Void
    @ObservationIgnored private var etags: [Int: String] = [:]
    @ObservationIgnored private var loadedAt: [Int: Date] = [:]
    @ObservationIgnored private var tasks: [Int: Task<Void, Never>] = [:]
    /// The index the remote asked for and the server has not confirmed yet.
    @ObservationIgnored private(set) var pendingMove: Int?
    @ObservationIgnored private var moving: Task<Void, Never>?

    public init(
        now: @escaping @MainActor () -> Date = { Date() },
        sleep: @escaping @Sendable (TimeInterval) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }
    ) {
        self.now = now
        self.sleep = sleep
    }

    // MARK: - What the views ask

    /// The slide on screen.
    public var slide: Slide? { shownIndex.flatMap { slides[$0] } }

    public var count: Int { present?.count ?? 0 }

    public var canGoBack: Bool { index > 0 }
    public var canGoOn: Bool { count == 0 ? true : index < count - 1 }

    /// The slide that should be shown is still on its way.
    public var isWaiting: Bool { present != nil && shownIndex != index }

    /// The slides loaded ahead (their pictures are loaded ahead too).
    public var neighbours: [Slide] {
        [index + 1, index - 1].compactMap { slides[$0] }
    }

    // MARK: - From the display model

    public func configure(loader: @escaping Loader, mover: @escaping Mover, refresh: @escaping @MainActor () -> Void) {
        self.loader = loader
        self.mover = mover
        self.refresh = refresh
    }

    /// A new state: who presents and which slide (the truth after a
    /// reconnect, unless the remote's own move is still on its way).
    public func update(_ present: Present?) {
        guard let present, !present.id.isEmpty else {
            clear()
            return
        }
        if present.id != self.present?.id {
            clear()
            self.present = present
            index = clamp(present.index)
            changedAt = now()
            load()
            polling = Task { await self.poll(present.id) }
            return
        }
        self.present = present
        guard pendingMove == nil else {
            load()
            return
        }
        go(to: present.index)
    }

    /// A `present` event: move at once.
    public func apply(_ move: PresentMove) {
        guard let present, move.id == present.id else { return }
        if let moved = move.index {
            // The server's index, kept; on screen unless the remote's own
            // move is still on its way.
            self.present?.index = moved
            if pendingMove == nil { go(to: moved) }
        }
        // Pointer and zoom belong to the slide the event names.
        let same = (move.index ?? index) == index
        pointer = same ? move.pointer : nil
        zoom = same ? move.zoom.flatMap { ($0.scale ?? 1) > 1 ? $0 : nil } : nil
    }

    /// The remote's left (-1) and right (+1).
    public func step(by delta: Int) {
        guard let present, delta != 0 else { return }
        let target = clamp(index + delta)
        guard target != index else { return }
        go(to: target)
        pendingMove = target
        guard moving == nil else { return }
        let id = present.id
        moving = Task { await self.sendMoves(id) }
    }

    public func clear() {
        for task in tasks.values { task.cancel() }
        tasks = [:]
        polling?.cancel()
        polling = nil
        moving?.cancel()
        moving = nil
        pendingMove = nil
        present = nil
        index = 0
        shownIndex = nil
        slides = [:]
        failed = []
        etags = [:]
        loadedAt = [:]
        pointer = nil
        zoom = nil
    }

    // MARK: - Inside

    private func clamp(_ value: Int) -> Int {
        let count = self.count
        return count > 0 ? min(max(0, value), count - 1) : max(0, value)
    }

    private func go(to target: Int) {
        let target = clamp(target)
        if target != index {
            index = target
            pointer = nil
            zoom = nil
            changedAt = now()
        }
        load()
    }

    /// Sends the remote's moves, one at a time, the newest wins.
    private func sendMoves(_ id: String) async {
        defer { moving = nil }
        while let target = pendingMove, !Task.isCancelled {
            do {
                try await mover?(id, target)
                if pendingMove == target { pendingMove = nil }
            } catch {
                if Task.isCancelled { return }
                // The server's index comes back; the state is read again.
                pendingMove = nil
                go(to: present?.index ?? index)
                refresh()
                return
            }
        }
    }

    /// Loads the current slide and its neighbours, forgets the far ones and
    /// decides what is on screen.
    private func load() {
        guard let present else { return }
        let wanted = [index, index + 1, index - 1].filter { $0 >= 0 && (count == 0 || $0 < count) }
        // The slide on screen stays until the wanted one is there.
        for far in Set(slides.keys).union(tasks.keys) where abs(far - index) > Self.window && far != shownIndex {
            tasks[far]?.cancel()
            tasks[far] = nil
            slides[far] = nil
            etags[far] = nil
            loadedAt[far] = nil
            failed.remove(far)
        }
        for slide in wanted where tasks[slide] == nil {
            let stale = (loadedAt[slide].map { now().timeIntervalSince($0) > Self.revalidateAfter } ?? true)
            guard slides[slide] == nil || (slide == index && stale) else { continue }
            tasks[slide] = Task { await self.fetch(present.id, slide) }
        }
        settle()
    }

    /// The slide on screen once a minute, with its tag (§7).
    private func poll(_ id: String) async {
        while !Task.isCancelled, present?.id == id {
            do { try await sleep(Self.revalidateAfter) } catch { return }
            guard !Task.isCancelled, present?.id == id else { return }
            guard let shown = shownIndex, tasks[shown] == nil else { continue }
            tasks[shown] = Task { await self.fetch(id, shown) }
        }
    }

    private func settle() {
        if slides[index] != nil {
            shownIndex = index
        } else if let shown = shownIndex, slides[shown] == nil {
            shownIndex = nil
        }
    }

    private func fetch(_ id: String, _ slide: Int) async {
        defer { if present?.id == id { tasks[slide] = nil } }
        // A slide that is there already is only asked whether it changed.
        let again = slides[slide] != nil
        var attempt = 0
        while !Task.isCancelled, present?.id == id, abs(slide - index) <= Self.window || slide == shownIndex {
            do {
                guard let loader else { return }
                switch try await loader(id, slide, etags[slide]) {
                case .fresh(let fresh, let tag):
                    guard present?.id == id else { return }
                    if again {
                        // Too late when another slide is shown by now: it is
                        // asked for again when this one comes back.
                        guard shownIndex == slide else { return stale(slide) }
                        if fresh != slides[slide], let prepare {
                            let ready = await prepare(fresh)
                            guard !Task.isCancelled, present?.id == id else { return }
                            guard ready, shownIndex == slide else { return stale(slide) }
                        }
                    }
                    if fresh != slides[slide] { slides[slide] = fresh }
                    etags[slide] = tag
                case .notModified:
                    guard present?.id == id else { return }
                }
                loadedAt[slide] = now()
                failed.remove(slide)
                settle()
                return
            } catch APIError.status(410, _, _) {
                // `ended`: the presentation is over (§7); the state says what is next.
                if Task.isCancelled || present?.id != id { return }
                failed.insert(slide)
                refresh()
                return
            } catch {
                if Task.isCancelled || present?.id != id { return }
                failed.insert(slide)
                // Kept slides stay; others are tried again, a little slower.
                if slides[slide] != nil { return }
                attempt += 1
                // 429: not before the server says so (120 requests a minute, §10).
                var wait = min(30, Double(attempt * attempt))
                if case APIError.status(429, _, let retryAfter) = error { wait = max(wait, retryAfter ?? 60) }
                do { try await sleep(wait) } catch { return }
            }
        }
    }

    /// Kept as it is, but asked for again the next time it is shown.
    private func stale(_ slide: Int) { loadedAt[slide] = nil }
}

/// Zoom of a slide (§7): `scale` around `x`, `y` (0…1 of the slide), as a
/// scale and an offset in fractions of the slide's size, without ever
/// showing anything beyond the slide's edges.
public struct SlideZoom: Sendable, Equatable {
    public static let none = SlideZoom(scale: 1, x: 0, y: 0)
    public static let maxScale: Double = 8

    public var scale: Double
    /// Offset after scaling around the centre, in fractions of the size.
    public var x: Double
    public var y: Double

    public init(scale: Double, x: Double, y: Double) {
        self.scale = scale
        self.x = x
        self.y = y
    }

    public init(_ zoom: PresentMove.Zoom?) {
        guard let zoom, let raw = zoom.scale, raw.isFinite, raw > 1 else {
            self = .none
            return
        }
        let scale = min(Self.maxScale, raw)
        let limit = (scale - 1) / 2
        func offset(_ centre: Double) -> Double {
            let point = centre.isFinite ? min(1, max(0, centre)) : 0.5
            return min(limit, max(-limit, -(point - 0.5) * scale))
        }
        self.init(scale: scale, x: offset(zoom.x), y: offset(zoom.y))
    }

    /// Where a point of the slide (0…1) is on screen (0…1 of the slide's
    /// frame) with this zoom; outside 0…1 it is out of sight.
    public func place(x px: Double, y py: Double) -> (x: Double, y: Double) {
        (0.5 + (px - 0.5) * scale + x, 0.5 + (py - 0.5) * scale + y)
    }
}
