import Foundation

// The room view's decisions (displays.md §4, §10), without any view: what
// the room is at a moment, which buttons it offers, which sentence follows a
// press. Times are the server's (`at` of the last state), never the device's
// own clock.

/// The room as it is now, worked out from the last state. A booking that
/// ends, starts or misses its check-in changes the room at that second, also
/// when no event comes; the next state confirms it.
public struct RoomNow: Sendable, Equatable {
    public enum Status: Sendable, Equatable {
        case free
        case busy
        /// Started, nobody checked in yet; freed at `checkinBy`.
        case checkin
        /// The last state is older than 15 minutes (§10): its bookings are
        /// not shown as current, the view says "No connection".
        case unknown
    }

    public var status: Status
    /// Free until the next booking, busy until the end of the current one;
    /// nil when free: free for the rest of the day.
    public var until: Date?
    public var current: Booking?
    /// The rest of the day, in order.
    public var upcoming: [Booking]
    /// The check-in ends then (status `checkin`).
    public var checkinBy: Date?
    /// "Book now" for so many minutes (empty: no button).
    public var bookMinutes: [Int]
    public var canCheckin: Bool
    /// "Extend" by so many minutes (empty: no button).
    public var extendMinutes: [Int]
    public var canEnd: Bool
    /// Only what the app knows, in the server's order.
    public var equipment: [Equipment]

    public enum Equipment: String, Sendable, CaseIterable { case screen, camera, whiteboard, phone }

    /// The booking of a meeting that is held in another app (Teams, Zoom).
    public var meetsElsewhere: Bool { current?.join?.kind.known == .external }

    public static func evaluate(_ room: Room, now: Date, features: Features?, stale: Bool) -> RoomNow {
        let equipment = room.equipment.compactMap(Equipment.init(rawValue:))
        if stale {
            return RoomNow(status: .unknown, until: nil, current: nil, upcoming: [], checkinBy: nil, bookMinutes: [], canCheckin: false, extendMinutes: [], canEnd: false, equipment: equipment)
        }
        var seen = Set<String>()
        let external = room.source.known == .external
        let bookings = ([room.current].compactMap { $0 } + room.next)
            .map { external ? $0.fromExternalCalendar : $0 }
            .filter { $0.end.date > now && !missedCheckin($0, now: now) }
            .filter { $0.id.isEmpty || seen.insert($0.id).inserted }
            .sorted { $0.start < $1.start }
        let current = bookings.first { $0.start.date <= now }
        let upcoming = bookings.filter { $0.start.date > now }
        let nextStart = upcoming.first?.start.date

        var status: Status
        var until: Date?
        if let current {
            status = current.checkin.map { $0.required && !$0.done } == true ? .checkin : .busy
            until = current.end.date
        } else if room.status.known != .free, room.current == nil, let statusUntil = room.statusUntil?.date, statusUntil > now {
            // Busy without a booking the display may see (an external
            // calendar): the server's word holds until `statusUntil`.
            status = .busy
            until = statusUntil
        } else {
            status = .free
            let serverUntil = room.status.known == .free ? room.statusUntil?.date.flatMapFuture(now) : nil
            until = [nextStart, serverUntil].compactMap { $0 }.min()
        }

        let book = features?.book == true
        var bookMinutes: [Int] = []
        if book, status == .free, let options = room.book {
            let free = until.map { Int($0.timeIntervalSince(now) / 60) }
            bookMinutes = options.minutes.filter { minutes in
                minutes > 0 && minutes <= (options.maxMinutes ?? minutes) && minutes <= (free ?? minutes)
            }
        }
        var extendMinutes: [Int] = []
        if book, let current, status == .busy {
            extendMinutes = current.canExtend.filter { minutes in
                minutes > 0 && nextStart.map { current.end.date.addingTimeInterval(Double(minutes) * 60) <= $0 } ?? true
            }
        }
        return RoomNow(
            status: status,
            until: until,
            current: current,
            upcoming: upcoming,
            checkinBy: status == .checkin ? current?.checkin?.by?.date : nil,
            bookMinutes: bookMinutes,
            canCheckin: features?.checkin == true && status == .checkin && current?.id.isEmpty == false,
            extendMinutes: extendMinutes,
            canEnd: current?.canEnd == true && current?.id.isEmpty == false,
            equipment: equipment
        )
    }

    /// Nobody checked in in time: the server frees the room at `checkin.by`.
    static func missedCheckin(_ booking: Booking, now: Date) -> Bool {
        guard let checkin = booking.checkin, checkin.required, !checkin.done, let by = checkin.by else { return false }
        return by.date <= now
    }

    /// `4:05` for a countdown: minutes and seconds, never below zero.
    public static func countdown(to date: Date, now: Date) -> String {
        let seconds = max(0, Int(date.timeIntervalSince(now).rounded(.up)))
        return "\(seconds / 60):" + String(format: "%02d", seconds % 60)
    }
}

extension Booking {
    /// A booking of an external calendar (`room.source: external`, §4): no
    /// check-in, no call, neither end nor extend, whatever else a field says.
    public var fromExternalCalendar: Booking {
        var booking = self
        booking.checkin = nil
        booking.join = nil
        booking.canEnd = false
        booking.canExtend = []
        return booking
    }

    /// What the display may write: nothing for a private booking (§1, §4).
    public var shownTitle: String? { `private` ? nil : title.flatMap { $0.isEmpty ? nil : $0 } }
    public var shownOrganizer: String? { `private` ? nil : organizer.flatMap { $0.isEmpty ? nil : $0 } }
}

private extension Date {
    func flatMapFuture(_ now: Date) -> Date? { self > now ? self : nil }
}

// MARK: - Pressing a button

/// One press of a room button. `key` is its Idempotency-Key: new for every
/// press, the same for every repetition after a network failure.
public struct RoomPress: Sendable, Equatable, Identifiable {
    public let key: UUID
    public let action: RoomAction
    public let body: RoomActionBody
    public var id: UUID { key }

    public init(key: UUID = UUID(), action: RoomAction, body: RoomActionBody) {
        self.key = key
        self.action = action
        self.body = body
    }
}

/// A sentence under the buttons after a press that did not simply work. It
/// goes away by itself; nothing waits for a button.
public enum RoomNotice: String, Sendable, Equatable {
    /// 409 `conflict`: the answer's state is shown.
    case conflict
    /// 409 `not_now`
    case notNow
    /// 403 `not_allowed`
    case notAllowed
    /// 502 `calendar_unreachable`
    case calendarUnreachable
    /// 423 `read_only`
    case readOnly
    /// No answer after the repetitions.
    case unreachable
    /// Anything else.
    case failed

    public static let shownFor: TimeInterval = 10
}

/// What a failed try of a press means: try again with the same key, or stop
/// with a sentence.
public enum RoomRetry {
    /// Tries of one press before it gives up (the first and three more).
    public static let attempts = 4

    public enum Outcome: Equatable, Sendable {
        case retry(after: TimeInterval)
        case stop(RoomNotice)
        case unpaired
    }

    public static func decide(_ error: APIError, attempt: Int) -> Outcome {
        let again = attempt + 1 < attempts
        switch error {
        case .unauthorized:
            return .unpaired
        case .conflict:
            return .stop(.conflict)
        case .unreachable, .undecodable:
            // The press may have reached the server; the same key makes
            // sure it counts once.
            return again ? .retry(after: Double(1 << attempt)) : .stop(.unreachable)
        case .status(let status, let code, let retryAfter):
            switch (status, code) {
            case (409, "conflict"): return .stop(.conflict)
            case (409, _): return .stop(.notNow)
            case (403, "not_allowed"): return .stop(.notAllowed)
            case (403, _): return .stop(.notAllowed)
            case (502, "calendar_unreachable"): return .stop(.calendarUnreachable)
            case (423, _): return .stop(.readOnly)
            case (429, _): return again ? .retry(after: min(10, max(1, retryAfter ?? 2))) : .stop(.unreachable)
            case (500...599, _): return again ? .retry(after: Double(1 << attempt)) : .stop(.unreachable)
            default: return .stop(.failed)
            }
        case .refused:
            return .stop(.failed)
        }
    }
}
