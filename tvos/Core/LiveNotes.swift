import Foundation
import Observation

/// The live notes of the running booking (displays.md §9): agenda, tasks,
/// decisions and the summary, read while a booking runs and the server
/// allows notes, again on every `notes` event and with every new state
/// (ETag). What is new since the last read stands out for a moment.
/// `transcribing` is shown on every screen while it holds.
@MainActor
@Observable
public final class NotesModel {
    public typealias Loader = @MainActor (_ etag: String?) async throws -> Fetched<Notes>

    /// How long something new stands out.
    public static let highlightFor: TimeInterval = 8
    /// Read again this often while the event stream is down (and, rarely,
    /// while it is up, in case an event got lost).
    public static let pollDown: TimeInterval = 60
    public static let pollUp: TimeInterval = 5 * 60

    /// nil: no notes (none shown in this room, or no booking running).
    public private(set) var notes: Notes?
    /// What changed with the last reads, and until when it stands out.
    public private(set) var highlights: [String: Date] = [:]

    @ObservationIgnored private var loader: Loader?
    @ObservationIgnored private var streamUp: @MainActor () -> Bool = { false }
    @ObservationIgnored private let now: @MainActor () -> Date
    @ObservationIgnored private var etag: String?
    @ObservationIgnored private(set) var wanted = false
    @ObservationIgnored private var loop: Task<Void, Never>?
    @ObservationIgnored private var trigger = Trigger()

    public init(now: @escaping @MainActor () -> Date = { Date() }) {
        self.now = now
    }

    // MARK: - What the views ask

    /// "This meeting is being transcribed", on every screen.
    public var transcribing: Bool { notes?.transcribing ?? false }

    /// Notes to show in place of the room view or beside a call; only the
    /// transcription notice when the organizer does not show them.
    public var shown: Bool { notes?.hasContent ?? false }

    public func isNew(_ key: String, at date: Date) -> Bool {
        (highlights[key] ?? .distantPast) > date
    }

    /// Notes are read: the server allows them and a booking is running.
    public static func wanted(_ state: DisplayState?, now: Date) -> Bool {
        guard let state, state.features?.notes == true, let room = state.room else { return false }
        return Screen.isRunning(room, now: now)
    }

    // MARK: - From the display model

    public func configure(loader: @escaping Loader, streamUp: @escaping @MainActor () -> Bool) {
        self.loader = loader
        self.streamUp = streamUp
    }

    /// With every state: start or stop reading, and read again (a 304 when
    /// nothing changed).
    public func update(wanted: Bool) {
        self.wanted = wanted
        guard wanted else {
            stop()
            return
        }
        if loop == nil {
            trigger = Trigger()
            loop = Task { await self.run() }
        } else {
            trigger.fire()
        }
    }

    /// A `notes` event: read again (unless the rev is the one shown).
    public func changed(rev: String?) {
        guard wanted else { return }
        if let rev, rev == notes?.rev { return }
        trigger.fire()
    }

    public func clear() {
        wanted = false
        stop()
    }

    private func stop() {
        loop?.cancel()
        loop = nil
        trigger.fire()
        notes = nil
        etag = nil
        highlights = [:]
    }

    // MARK: - Inside

    private func run() async {
        while !Task.isCancelled, wanted {
            await read()
            if Task.isCancelled { return }
            await trigger.wait(upTo: streamUp() ? Self.pollUp : Self.pollDown)
        }
    }

    func read() async {
        guard let loader else { return }
        do {
            switch try await loader(etag) {
            case .fresh(let fresh, let tag):
                guard wanted, !Task.isCancelled else { return }
                let until = now().addingTimeInterval(Self.highlightFor)
                let date = now()
                highlights = highlights.filter { $0.value > date }
                for key in NotesChanges.keys(from: notes, to: fresh) { highlights[key] = until }
                notes = fresh
                etag = tag
            case .notModified:
                break
            }
        } catch APIError.status(404, _, _) {
            // `no_notes`: the organizer does not show them (any more).
            notes = nil
            etag = nil
            highlights = [:]
        } catch {
            // Anything else keeps what is shown.
        }
    }
}

/// What is new between two reads of the notes, as keys the view asks for
/// (`NotesChanges.key(...)`). The first read has nothing new: all of it at
/// once standing out would say nothing.
public enum NotesChanges {
    public static func key(_ task: NoteTask) -> String { "task|\(task.text)|\(task.person ?? "")" }
    public static func key(_ decision: Decision) -> String { "decision|\(decision.text)" }
    public static func key(agenda index: Int) -> String { "agenda|\(index)" }
    public static func key(summary index: Int) -> String { "summary|\(index)" }

    public static func keys(from old: Notes?, to new: Notes) -> Set<String> {
        guard let old else { return [] }
        var keys = Set<String>()
        let before = Dictionary(old.tasks.map { (key($0), $0.done) }, uniquingKeysWith: { first, _ in first })
        for task in new.tasks where before[key(task)] != task.done {
            // New, or done since (or open again).
            keys.insert(key(task))
        }
        let decided = Set(old.decisions.map(key))
        for decision in new.decisions where !decided.contains(key(decision)) { keys.insert(key(decision)) }
        for (index, block) in new.agenda.enumerated() where index >= old.agenda.count || old.agenda[index] != block {
            keys.insert(key(agenda: index))
        }
        for (index, block) in new.summary.enumerated() where index >= old.summary.count || old.summary[index] != block {
            keys.insert(key(summary: index))
        }
        return keys
    }
}
