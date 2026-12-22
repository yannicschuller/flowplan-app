import Foundation

/// The connection to the media room of a shared screen: LiveKit in the app
/// (ShareViewer), a stand-in in tests.
@MainActor
public protocol ShareEngine: AnyObject {
    /// Connected, or on its way (back) by itself.
    var isConnected: Bool { get }
    func connect(url: String, token: String) async throws
    func disconnect() async
}

/// Follows the laptop that shares its screen (displays.md §8, "Sharing a
/// laptop screen"), without any view:
///
/// - The connection belongs to `share.active.id`. Another id is another
///   laptop in another media room, also when `active` was never null in
///   between: the old room is left and the new one joined.
/// - With the same id the connection stays, whatever token the state brings.
/// - To connect again after `expiresAt` the state is read once without its
///   tag: only a full answer has a fresh token.
@MainActor
public final class ShareLink {
    /// How often it looks whether the connection still stands.
    public nonisolated static let interval: TimeInterval = 5
    public nonisolated static let longestWait: TimeInterval = 30

    private weak var engine: ShareEngine?
    private let active: @MainActor () -> ShareActive?
    private let refresh: @MainActor () async -> Void
    private let now: @MainActor () -> Date
    private let sleep: @Sendable (TimeInterval) async throws -> Void
    /// The laptop whose room was joined; nil: none yet.
    private var joined: ShareActive?
    /// Fresh tokens asked for in a row without getting one.
    private var misses = 0

    /// - Parameters:
    ///   - active: `share.active` of the newest state.
    ///   - refresh: reads the state once without `If-None-Match`.
    ///   - now: the server's time.
    public init(
        engine: ShareEngine,
        active: @escaping @MainActor () -> ShareActive?,
        refresh: @escaping @MainActor () async -> Void,
        now: @escaping @MainActor () -> Date,
        sleep: @escaping @Sendable (TimeInterval) async throws -> Void = { try await Task.sleep(for: .seconds($0)) }
    ) {
        self.engine = engine
        self.active = active
        self.refresh = refresh
        self.now = now
        self.sleep = sleep
    }

    /// Until it is cancelled; start it anew with every other id.
    public func run() async {
        while !Task.isCancelled {
            await follow()
            do { try await sleep(min(Self.longestWait, Self.interval * Double(max(1, misses)))) } catch { return }
        }
    }

    /// One look: the right room, connected.
    func follow() async {
        guard let engine, var target = active() else { return }
        // Also a room still open that was not joined for this laptop.
        if joined?.id != target.id, joined != nil || engine.isConnected {
            joined = nil
            misses = 0
            await engine.disconnect()
            guard !Task.isCancelled, let newest = active() else { return }
            target = newest
        }
        guard !engine.isConnected else { return }
        if !TokenPlan.isValid(target.media, now: now()) {
            misses += 1
            await refresh()
            // Gone, or somebody else shares by now: the next look is theirs.
            guard !Task.isCancelled, let newest = active(), newest.id == target.id, TokenPlan.isValid(newest.media, now: now()) else { return }
            target = newest
        }
        misses = 0
        guard let url = target.media?.url, let token = target.media?.token else { return }
        joined = target
        do {
            try await engine.connect(url: url, token: token)
        } catch {
            if !Task.isCancelled { log.error("share connect failed") }
        }
    }
}
