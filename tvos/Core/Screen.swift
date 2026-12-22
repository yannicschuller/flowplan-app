import Foundation

// What is on screen, as pure functions of the state and the time, without
// any view (displays.md §3, "What is on screen, highest first").

public enum Screen: Sendable, Equatable {
    /// An urgent message of the administration, above everything.
    case message(AdminMessage)
    /// The call this display is in.
    case call(CallState)
    case present(Present)
    case share(ShareActive)
    /// `power.on == false`: a black screen.
    case black
    case room(Room)
    /// The live notes of the running booking, in place of the room view
    /// of a room display (§9).
    case notes(Room)
    case playlist(PlaylistItem)
    case welcome

    /// `showing` of the heartbeat: the item id or room|call|present|off.
    /// message, share and welcome are not named by the contract yet (see the
    /// proposal in the pull request).
    public var showing: String {
        switch self {
        case .message: "message"
        case .call: "call"
        case .present: "present"
        case .share: "share"
        case .black: "off"
        // The contract has no word for the notes yet (see the pull request).
        case .room, .notes: "room"
        case .playlist(let item): item.id
        case .welcome: "welcome"
        }
    }

    public static let roomLead: TimeInterval = 10 * 60

    public var isUrgentMessage: Bool {
        if case .message = self { return true }
        return false
    }

    /// - Parameters:
    ///   - now: the server's time (local time corrected by `at`).
    ///   - joinedCall: the call this display has joined, if any.
    ///   - sentCall: the call that was sent here (§8), from the first try to
    ///     join on; `state.call` does not matter then.
    ///   - skipped: playlist items that answered `unavailable`.
    ///   - shownSince: when the playlist started; rotation counts from it.
    ///   - roomAsked: someone pressed a button on the playlist of a room
    ///     display: the room view comes before the playlist for a while.
    ///   - notes: live notes of the running booking are there: a room
    ///     display shows them instead of the room view while it runs
    ///     (unless the room view was asked for).
    public static func decide(_ state: DisplayState, now: Date, joinedCall: String? = nil, sentCall: CallState? = nil, skipped: Set<String> = [], shownSince: Date = Date(timeIntervalSince1970: 0), roomAsked: Bool = false, notes: Bool = false) -> Screen {
        if let message = activeMessage(state, now: now), message.isUrgent { return .message(message) }
        if let sentCall { return .call(sentCall) }
        if let call = state.call, let joinedCall, call.callId == joinedCall { return .call(call) }
        if let present = state.present { return .present(present) }
        if let active = state.share?.active { return .share(active) }
        if !state.isOn { return .black }
        if let room = state.room, roomIsDue(room, now: now) || (roomAsked && state.display?.kind.known != .wall) {
            if notes, !roomAsked, state.display?.kind.known == .room, isRunning(room, now: now) { return .notes(room) }
            return .room(room)
        }
        if let item = PlaylistClock.current(state.playlist, now: now, skipped: skipped, since: shownSince) { return .playlist(item) }
        if let room = state.room, state.display?.kind.known != .wall { return .room(room) }
        return .welcome
    }

    /// A message that is not over (`until` in the past is over).
    public static func activeMessage(_ state: DisplayState, now: Date) -> AdminMessage? {
        guard let message = state.message, !message.text.isEmpty else { return nil }
        if let until = message.until, until.date <= now { return nil }
        return message
    }

    /// An info message, shown as a banner over everything but black.
    public static func banner(_ state: DisplayState, screen: Screen, now: Date) -> AdminMessage? {
        guard screen != .black, let message = activeMessage(state, now: now), !message.isUrgent else { return nil }
        return message
    }

    /// A booking is running now.
    public static func isRunning(_ room: Room, now: Date) -> Bool {
        guard let current = room.current else { return false }
        return current.start.date <= now && current.end.date > now
    }

    /// Within 10 minutes before and during a booking.
    public static func roomIsDue(_ room: Room, now: Date) -> Bool {
        if let current = room.current, current.end.date > now { return true }
        return room.next.contains { booking in
            booking.start.date.timeIntervalSince(now) <= roomLead && booking.end.date > now
        }
    }
}

/// "Join" while a presentation or a laptop's screen covers the room (§3):
/// the call of the running booking can be joined (`join.available`). It is
/// offered in a corner for 20 seconds, and again after any press.
public enum JoinOffer {
    public static let shownFor: TimeInterval = 20

    /// The running booking whose call the room may join from the covered
    /// screen, or nil.
    /// - Parameter callIdle: the room is in no call and on no way into one.
    public static func booking(_ state: DisplayState, screen: Screen, now: Date, callIdle: Bool) -> Booking? {
        switch screen {
        case .present, .share: break
        default: return nil
        }
        guard callIdle, state.features?.calls == true, state.display?.kind.known != .door, state.display?.kind.known != .wall,
              let room = state.room, room.source.known != .external,
              let current = room.current, current.start.date <= now, current.end.date > now,
              let join = current.join, join.kind.known == .flowplan, join.available, !current.id.isEmpty
        else { return nil }
        return current
    }

    /// Shown for 20 seconds from `since` (its start, or the last press).
    public static func visible(since: Date?, now: Date) -> Bool {
        guard let since else { return false }
        let age = now.timeIntervalSince(since)
        return age >= -1 && age < shownFor
    }
}

/// Which playlist item is shown: every item for its `seconds` (else
/// `rotateSeconds`), in order, counted from `since`. One item does not rotate.
public enum PlaylistClock {
    public static let fallbackSeconds: Double = 30

    public static func current(_ playlist: Playlist?, now: Date, skipped: Set<String> = [], since: Date) -> PlaylistItem? {
        guard let playlist else { return nil }
        let items = playlist.items.filter { !skipped.contains($0.id) && $0.type.known != .unavailable && !$0.id.isEmpty }
        guard items.count > 1 else { return items.first }
        let rotate = (playlist.rotateSeconds ?? 0) > 0 ? playlist.rotateSeconds! : fallbackSeconds
        let lengths = items.map { ($0.seconds ?? 0) > 0 ? $0.seconds! : rotate }
        let cycle = lengths.reduce(0, +)
        var position = now.timeIntervalSince(since).truncatingRemainder(dividingBy: cycle)
        if position < 0 { position += cycle }
        for (item, length) in zip(items, lengths) {
            if position < length { return item }
            position -= length
        }
        return items.last
    }
}

/// Pauses before the next try: 1 s doubling up to 60 s, each with jitter
/// (between half and the full pause), so a room full of displays does not
/// reconnect at the same moment.
public enum Backoff {
    public static func delay(attempt: Int, random: Double) -> TimeInterval {
        let base = min(60, pow(2, Double(max(0, min(attempt, 10)))))
        let jitter = 0.5 + 0.5 * min(1, max(0, random))
        return max(1, base * jitter)
    }
}

/// Contact with the server. Every failure but 401 keeps the last state;
/// after 2 minutes without contact a small mark shows it.
public struct ConnectionHealth: Sendable, Equatable {
    public static let markAfter: TimeInterval = 120
    /// Bookings of a state older than this are not shown as current (§10).
    public static let staleAfter: TimeInterval = 15 * 60

    public var lastContact: Date?
    public var lastError: String?

    public init(lastContact: Date? = nil, lastError: String? = nil) {
        self.lastContact = lastContact
        self.lastError = lastError
    }

    public mutating func succeeded(at date: Date) {
        lastContact = date
        lastError = nil
    }

    public mutating func failed(_ code: String) {
        lastError = code
    }

    public func showsMark(now: Date) -> Bool {
        guard lastError != nil else { return false }
        guard let lastContact else { return true }
        return now.timeIntervalSince(lastContact) >= Self.markAfter
    }

    public func isStale(now: Date) -> Bool {
        guard let lastContact else { return true }
        return now.timeIntervalSince(lastContact) >= Self.staleAfter
    }
}

/// When to read the state again by itself: at the next `until` the state
/// names (power, playlist, message, room status, share code), at the latest
/// after `fallback` (60 s while the event stream is down).
public enum RefreshPlan {
    public static func next(_ state: DisplayState?, now: Date, fallback: TimeInterval) -> TimeInterval {
        guard let state else { return fallback }
        let times: [Millis?] = [state.power?.until, state.playlist?.until, state.message?.until, state.room?.statusUntil, state.room?.current?.checkin?.by, state.share?.expiresAt]
        let waits = times.compactMap { $0 }.map { $0.date.timeIntervalSince(now) }.filter { $0 > 0 }
        // A second after the change, so the server already answers the new state.
        return min(fallback, (waits.min() ?? fallback) + 1)
    }
}

/// The server's clock: the display's own may be wrong (§10).
public struct ServerClock: Sendable, Equatable {
    public var offset: TimeInterval

    public init(offset: TimeInterval = 0) { self.offset = offset }

    public init(serverAt: Millis, receivedAt: Date) {
        offset = serverAt > 0 ? serverAt.date.timeIntervalSince(receivedAt) : 0
    }

    public func now(_ local: Date = Date()) -> Date { local.addingTimeInterval(offset) }
}

/// Protection against burn-in: everything moves by a few points, one step
/// every few minutes, along a fixed path around the centre. Small and slow
/// enough that nobody notices.
public enum PixelShift {
    public static let step: TimeInterval = 180
    public static let amplitude: Double = 6

    private static let path: [(Double, Double)] = [(0, 0), (1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1)]

    public static func offset(at date: Date) -> (x: Double, y: Double) {
        let index = Int((date.timeIntervalSince1970 / step).rounded(.down)) % path.count
        let (x, y) = path[(index + path.count) % path.count]
        return (x * amplitude, y * amplitude)
    }
}

/// `#4146E6` as red, green and blue in 0…1; anything else is nil.
public enum HexColor {
    public static func parse(_ text: String?) -> (red: Double, green: Double, blue: Double)? {
        guard var hex = text?.trimmingCharacters(in: .whitespaces), hex.hasPrefix("#") else { return nil }
        hex.removeFirst()
        if hex.count == 3 { hex = hex.map { "\($0)\($0)" }.joined() }
        guard hex.count == 6, let value = UInt32(hex, radix: 16) else { return nil }
        return (Double((value >> 16) & 0xFF) / 255, Double((value >> 8) & 0xFF) / 255, Double(value & 0xFF) / 255)
    }
}
