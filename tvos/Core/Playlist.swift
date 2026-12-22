import Foundation
import Observation

/// The playlist as it plays (displays.md §3, §5): which item is on screen,
/// loading it and the next one ahead, skipping what is `unavailable`, the
/// remote's left and right. The views only read it and call its methods.
///
/// - Every item stays for its `seconds` (else `rotateSeconds`), longer when
///   it has more pages than fit into that time (`PlaylistTiming`).
/// - The next item is loaded while the current one is shown; the change
///   waits until it is there (at most `patience`), an item that cannot be
///   loaded and has nothing kept is passed over and tried again later.
/// - After left or right on the remote the chosen item stays 2 minutes,
///   then the rotation goes on from there.
@MainActor
@Observable
public final class ContentModel {
    public enum Slot: Equatable, Sendable {
        case loading
        case ready(Content)
        /// Could not be loaded and nothing is kept: passed over for now.
        case failed
    }

    public typealias Loader = @MainActor (_ id: String, _ etag: String?) async throws -> Fetched<Content>

    /// After the remote: the chosen item stays this long.
    public static let manualHold: TimeInterval = 120
    /// How long the change waits for the next item to load.
    public static let patience: TimeInterval = 15
    /// A failed item is tried again after this.
    public static let retryAfter: TimeInterval = 60

    public private(set) var current: PlaylistItem?
    /// When the current item came (its pages count from here).
    public private(set) var shownAt: Date = .distantPast
    /// Rotation waits until then (the remote was used).
    public private(set) var manualUntil: Date?
    /// The remote's last move, for a short hint on screen.
    public private(set) var movedAt: Date?
    public private(set) var items: [PlaylistItem] = []
    public private(set) var rotate: Double?
    /// Items that answered `unavailable`, `not_assigned` or a type this app
    /// does not know: skipped without a word.
    public private(set) var unavailable: Set<String> = []
    public private(set) var slots: [String: Slot] = [:]
    /// Pages of an item, as its view counted them.
    public private(set) var pages: [String: Int] = [:]
    /// Rises with `reset()`: the views forget their pictures.
    public private(set) var generation = 0

    @ObservationIgnored private var loader: Loader?
    @ObservationIgnored private var disk: ContentDiskCache
    @ObservationIgnored private var server: ServerAddress?
    @ObservationIgnored private let now: @MainActor () -> Date
    @ObservationIgnored private let sleep: @Sendable (TimeInterval) async throws -> Void
    @ObservationIgnored private var etags: [String: String] = [:]
    /// Loaded from the server with the rev it has now.
    @ObservationIgnored private var fresh: Set<String> = []
    @ObservationIgnored private var revs: [String: String] = [:]
    @ObservationIgnored private var tasks: [String: Task<Void, Never>] = [:]
    @ObservationIgnored private var retryAt: [String: Date] = [:]
    @ObservationIgnored private var loop: Task<Void, Never>?

    public init(
        disk: ContentDiskCache = ContentDiskCache(),
        now: @escaping @MainActor () -> Date = { Date() },
        sleep: @escaping @Sendable (TimeInterval) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }
    ) {
        self.disk = disk
        self.now = now
        self.sleep = sleep
    }

    // MARK: - What the views ask

    public func slot(_ id: String) -> Slot? { slots[id] }

    public var content: Content? {
        guard let current, case .ready(let content) = slots[current.id] else { return nil }
        return content
    }

    /// The items that take part: known types, not unavailable.
    public var playable: [PlaylistItem] { items.filter { !unavailable.contains($0.id) } }

    /// The item that comes after the current one, to load ahead (and its
    /// pictures): one that failed a moment ago is passed over.
    public var next: PlaylistItem? { following(at: now()) }

    private func following(at date: Date) -> PlaylistItem? {
        let list = playable
        guard list.count > 1, let current, let index = list.firstIndex(where: { $0.id == current.id }) else { return nil }
        let others = (1..<list.count).map { list[(index + $0) % list.count] }
        return others.first { item in
            guard slots[item.id] == .failed, let retry = retryAt[item.id] else { return true }
            return retry <= date
        } ?? others.first
    }

    public func pageSeconds(_ item: PlaylistItem) -> TimeInterval {
        PlaylistTiming.page(item, rotate: rotate, pages: pages[item.id] ?? 1)
    }

    /// The page of the current item at `date`.
    public func page(at date: Date) -> Int {
        guard let current else { return 0 }
        let count = pages[current.id] ?? 1
        return PlaylistTiming.pageIndex(elapsed: date.timeIntervalSince(shownAt), page: pageSeconds(current), pages: count)
    }

    // MARK: - From the display model

    public func configure(server: ServerAddress?, loader: @escaping Loader) {
        if let known = self.server, known != server { clear() }
        self.server = server
        self.loader = loader
    }

    /// A new state: its playlist (items that may not be shown are already
    /// left out by the server, §3).
    public func update(_ playlist: Playlist?) {
        let list = (playlist?.items ?? []).filter { item in
            guard !item.id.isEmpty, let type = item.type.known else { return false }
            return type != .unavailable
        }
        rotate = playlist?.rotateSeconds
        let ids = Set(list.map(\.id))
        for id in Set(slots.keys).union(tasks.keys).union(unavailable) where !ids.contains(id) { forget(id) }
        for item in list {
            if let rev = item.rev, revs[item.id] != rev {
                // Changed since it was read: read again, and it may be
                // shown again if it was unavailable.
                fresh.remove(item.id)
                if unavailable.remove(item.id) != nil || slots[item.id] == .failed { retryAt[item.id] = nil }
            }
            if slots[item.id] == nil, let server, let kept = disk.load(id: item.id, server: server) {
                slots[item.id] = .ready(kept)
                revs[item.id] = kept.rev
                // Same rev, no need to load (§3).
                if let rev = item.rev, rev == kept.rev { fresh.insert(item.id) }
            }
        }
        if items != list { items = list }
        settle()
    }

    /// A `content` event (§3): load that item again when it is shown.
    public func invalidate(_ id: String, rev: String?) {
        if let rev, rev == revs[id], fresh.contains(id) { return }
        fresh.remove(id)
        if unavailable.remove(id) != nil || slots[id] == .failed { retryAt[id] = nil }
        settle()
    }

    /// `reload` (§3): forget every content and picture, start the playlist over.
    public func reset() {
        let playlist = Playlist(rotateSeconds: rotate, items: items, until: nil)
        clear()
        update(playlist)
    }

    /// Unpaired or another server: nothing is kept.
    public func clear() {
        for task in tasks.values { task.cancel() }
        tasks = [:]
        slots = [:]
        pages = [:]
        etags = [:]
        revs = [:]
        fresh = []
        retryAt = [:]
        unavailable = []
        items = []
        current = nil
        manualUntil = nil
        movedAt = nil
        disk.clear()
        generation += 1
    }

    /// While the playlist is on screen the rotation runs; behind a room
    /// view or a black screen it pauses (the current and the next item are
    /// still kept loaded, so the playlist is there at once).
    public func setActive(_ active: Bool) {
        if active {
            guard loop == nil else { return }
            loop = Task { [weak self] in
                while !Task.isCancelled {
                    guard let self else { return }
                    self.step()
                    do { try await self.sleep(1) } catch { return }
                }
            }
        } else {
            loop?.cancel()
            loop = nil
        }
    }

    // MARK: - From the views

    /// How many pages the view needed for this content.
    public func report(pages count: Int, for id: String) {
        let count = max(1, count)
        if pages[id] != count { pages[id] = count }
    }

    /// Left (-1) or right (+1) on the remote: at once, then this item stays
    /// for 2 minutes.
    public func move(by delta: Int) {
        let list = playable
        guard list.count > 1 else { return }
        let index = current.flatMap { item in list.firstIndex { $0.id == item.id } } ?? 0
        let target = list[((index + delta) % list.count + list.count) % list.count]
        let date = now()
        show(target, at: date)
        manualUntil = date.addingTimeInterval(Self.manualHold)
        movedAt = date
        if slots[target.id] == .failed { retryAt[target.id] = nil }
        ensureLoads(at: date)
    }

    // MARK: - Rotation

    /// One look at the clock: change when the time is up and the next item
    /// is there. Called every second while active (tests call it directly).
    public func step(at date: Date? = nil) {
        let date = date ?? now()
        guard let item = current, playable.contains(where: { $0.id == item.id }) else {
            settle(at: date)
            return
        }
        ensureLoads(at: date)
        let list = playable
        guard list.count > 1, let index = list.firstIndex(where: { $0.id == item.id }) else { return }
        let others = (1..<list.count).map { list[(index + $0) % list.count] }
        // Nothing to show for this one: on to the next that is there.
        if slots[item.id] == .failed, let ready = others.first(where: isReady) {
            show(ready, at: date)
            return
        }
        var due = shownAt.addingTimeInterval(PlaylistTiming.length(item, rotate: rotate, pages: pages[item.id] ?? 1))
        if let manualUntil, manualUntil > due { due = manualUntil }
        guard date >= due else { return }
        let waited = date.timeIntervalSince(due)
        for candidate in others {
            switch slots[candidate.id] {
            case .ready:
                show(candidate, at: date)
                return
            case .failed:
                continue
            case .loading, nil:
                if waited < Self.patience { return }
                continue
            }
        }
        // Nothing else to show: the current item stays.
    }

    private func isReady(_ item: PlaylistItem) -> Bool {
        if case .ready = slots[item.id] { true } else { false }
    }

    private func show(_ item: PlaylistItem, at date: Date) {
        current = item
        shownAt = date
        manualUntil = nil
        ensureLoads(at: date)
    }

    /// Keeps `current` on an item of the playlist (the first, when it is
    /// gone) and the right items loading.
    private func settle(at date: Date? = nil) {
        let date = date ?? now()
        let list = playable
        if let item = current, let updated = list.first(where: { $0.id == item.id }) {
            if updated != item { current = updated }
        } else if let first = list.first {
            show(first, at: date)
            return
        } else if current != nil {
            current = nil
        }
        ensureLoads(at: date)
    }

    /// The current item and the next one.
    private func ensureLoads(at date: Date) {
        guard let current else { return }
        for item in [current, following(at: date)].compactMap({ $0 }) where needsLoad(item.id, at: date) {
            load(item.id)
        }
    }

    private func needsLoad(_ id: String, at date: Date) -> Bool {
        guard loader != nil, tasks[id] == nil, !fresh.contains(id), !unavailable.contains(id) else { return false }
        if let retry = retryAt[id], retry > date { return false }
        return true
    }

    private func load(_ id: String) {
        guard let loader else { return }
        if slots[id] == nil || slots[id] == .failed { slots[id] = .loading }
        let etag: String? = if case .ready = slots[id] { etags[id] } else { nil }
        tasks[id] = Task { [weak self] in
            do {
                let answer = try await loader(id, etag)
                self?.loaded(id, answer)
            } catch is CancellationError {
                return
            } catch {
                self?.failed(id, error)
            }
        }
    }

    private func loaded(_ id: String, _ answer: Fetched<Content>) {
        guard tasks.removeValue(forKey: id) != nil else { return }
        retryAt[id] = nil
        switch answer {
        case .notModified:
            fresh.insert(id)
        case .fresh(let content, let tag):
            switch content.body {
            case .unavailable, .unknown:
                skip(id)
            default:
                slots[id] = .ready(content)
                etags[id] = tag
                revs[id] = content.rev
                fresh.insert(id)
                if let server { disk.save(content, server: server) }
            }
        }
        settle()
    }

    private func failed(_ id: String, _ error: Error) {
        guard tasks.removeValue(forKey: id) != nil else { return }
        if case APIError.status(403, let code, _) = error, code == "not_assigned" {
            skip(id)
        } else {
            // Offline or a server error: what is kept stays on screen.
            retryAt[id] = now().addingTimeInterval(Self.retryAfter)
            if slots[id] == .loading { slots[id] = .failed }
        }
        settle()
    }

    private func skip(_ id: String) {
        let following = current?.id == id ? next : nil
        unavailable.insert(id)
        slots[id] = nil
        etags[id] = nil
        disk.remove(id: id)
        if let following { show(following, at: now()) }
    }

    private func forget(_ id: String) {
        tasks.removeValue(forKey: id)?.cancel()
        slots[id] = nil
        pages[id] = nil
        etags[id] = nil
        revs[id] = nil
        fresh.remove(id)
        retryAt[id] = nil
        unavailable.remove(id)
        disk.remove(id: id)
    }
}

/// The last contents, to show at once after a start and while the server
/// cannot be reached (§10). QR codes are never stored (they may hold the
/// guest Wi-Fi's password); may vanish anytime.
public struct ContentDiskCache: Sendable {
    private let directory: URL?

    public init(directory: URL? = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.appendingPathComponent("display-content", isDirectory: true)) {
        self.directory = directory
    }

    private struct Entry: Codable {
        var server: ServerAddress
        var content: Content
    }

    private func file(_ id: String) -> URL? {
        let safe = String(id.unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) || $0 == "-" || $0 == "_" }.prefix(80).map(Character.init))
        guard !safe.isEmpty else { return nil }
        return directory?.appendingPathComponent("\(safe).json")
    }

    public func load(id: String, server: ServerAddress) -> Content? {
        guard let file = file(id), let data = try? Data(contentsOf: file), let entry = try? JSONDecoder.display.decode(Entry.self, from: data),
              entry.server == server, entry.content.id == id else { return nil }
        return entry.content
    }

    public func save(_ content: Content, server: ServerAddress) {
        guard let file = file(content.id), let directory else { return }
        if case .qr = content.body {
            remove(id: content.id)
            return
        }
        guard let data = try? JSONEncoder.display.encode(Entry(server: server, content: content)) else { return }
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try? data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    public func remove(id: String) {
        guard let file = file(id) else { return }
        try? FileManager.default.removeItem(at: file)
    }

    public func clear() {
        guard let directory else { return }
        try? FileManager.default.removeItem(at: directory)
    }
}
