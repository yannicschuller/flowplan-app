import Foundation

// What the watch app and its complications share (flowplan#1471, README →
// Apple Watch). This file is compiled into both targets
// (plugins/with-watch.js): the watch app writes, the complications only read.
//
// - The snapshot (GET /api/watch/snapshot, docs/specs/watch.md §4 in
//   Flowplan) is kept per profile in the watch's App Group, as the instance
//   sent it. The complications
//   draw from it; they never ask an instance themselves.
// - The profiles (names, colours, instances; no tokens) come from the
//   phone's application context. Tokens live in the watch app's keychain
//   only (WatchStore.swift).

enum FWGroup {
  static var id: String? {
    Bundle.main.object(forInfoDictionaryKey: "FlowplanAppGroup") as? String
  }
  static var defaults: UserDefaults {
    id.flatMap { UserDefaults(suiteName: $0) } ?? .standard
  }
}

/// A text in the watch's language (Localizable.strings of the target,
/// generated from plugins/watch/locales by plugins/with-watch.js).
func L(_ key: String) -> String {
  NSLocalizedString(key, comment: "")
}

/// A JSON value of a quick action (checkbox, select, number, text) or null.
enum FWValue: Codable, Equatable, Sendable {
  case bool(Bool)
  case number(Double)
  case text(String)
  case null

  init(from decoder: Decoder) throws {
    let container = try decoder.singleValueContainer()
    if container.decodeNil() { self = .null }
    else if let value = try? container.decode(Bool.self) { self = .bool(value) }
    else if let value = try? container.decode(Double.self) { self = .number(value) }
    else if let value = try? container.decode(String.self) { self = .text(value) }
    else { self = .null }
  }

  func encode(to encoder: Encoder) throws {
    var container = encoder.singleValueContainer()
    switch self {
    case .bool(let value): try container.encode(value)
    case .number(let value): try container.encode(value)
    case .text(let value): try container.encode(value)
    case .null: try container.encodeNil()
    }
  }

  var json: Any {
    switch self {
    case .bool(let value): return value
    case .number(let value): return value
    case .text(let value): return value
    case .null: return NSNull()
    }
  }
}

struct FWTask: Codable, Identifiable, Equatable, Sendable {
  var id: String
  var title: String?
  var due: String?
  var group: String?
  var page: String?
  // Only as a guard: tasks of end-to-end encrypted spaces never show.
  var encrypted: Bool?
  var canEdit: Bool?
  var url: String?
  var overdue: Bool { group == "overdue" }
}

struct FWTasks: Codable, Equatable, Sendable {
  var overdue: Int?
  var dueToday: Int?
  var open: Int?
  var items: [FWTask]?
}

struct FWEvent: Codable, Identifiable, Equatable, Sendable {
  var id: String
  var title: String?
  var start: String?
  var end: String?
  var allDay: Bool?
  var day: String?
  var location: String?
  var joinUrl: String?
  var calendar: String?
  var url: String?

  var startDate: Date? { FWFormat.local(start) }
  var endDate: Date? { FWFormat.local(end) }
}

struct FWTimer: Codable, Equatable, Sendable {
  var start: Double?
  var pageId: String? = nil
  var rowId: String? = nil
  var fieldId: String? = nil
  var title: String?
  var database: String?
  var url: String?

  var startDate: Date? { start.map { Date(timeIntervalSince1970: $0 / 1000) } }
}

struct FWRecentTimer: Codable, Identifiable, Equatable, Sendable {
  var pageId: String
  var rowId: String
  var fieldId: String
  var title: String?
  var database: String?
  var id: String { pageId + ":" + rowId + ":" + fieldId }
}

/// The task a focus session is about (where it was started from).
struct FWFocusTask: Codable, Equatable, Sendable {
  var title: String?
  var database: String?
  var url: String?
}

/// Always sent; phase "idle" when no session runs.
struct FWFocus: Codable, Equatable, Sendable {
  var phase: String?
  var startedAt: Double?
  var focusEndsAt: Double?
  var breakEndsAt: Double?
  var task: FWFocusTask? = nil

  var active: Bool { phase == "focus" || phase == "break" }
  var isBreak: Bool { phase == "break" }
  var title: String? { task?.title }
  var endsAt: Date? {
    guard active else { return nil }
    let ms = isBreak ? breakEndsAt : focusEndsAt
    return ms.map { Date(timeIntervalSince1970: $0 / 1000) }
  }
}

struct FWMessage: Codable, Identifiable, Equatable, Sendable {
  var id: String
  var author: String?
  var text: String?
  var at: Double?
  var mine: Bool?
}

struct FWConversation: Codable, Identifiable, Equatable, Sendable {
  var id: String
  var title: String?
  var kind: String?
  var unread: Int?
  var at: Double?
  var canReply: Bool?
  var messages: [FWMessage]?
}

struct FWChat: Codable, Equatable, Sendable {
  var unread: Int?
  var conversations: [FWConversation]?
}

struct FWMention: Codable, Identifiable, Equatable, Sendable {
  var id: String
  var title: String?
  var text: String?
  var at: Double?
  var canReply: Bool?
  var url: String?
}

struct FWMentions: Codable, Equatable, Sendable {
  var unread: Int?
  var items: [FWMention]?
}

struct FWApproval: Codable, Identifiable, Equatable, Sendable {
  var id: String
  var workflow: String?
  var message: String?
  var createdAt: Double?
  var expiresAt: Double?
  var confirm: Bool?
}

struct FWQuestion: Codable, Equatable, Sendable {
  var id: String?
  var text: String?
}

struct FWJournal: Codable, Equatable, Sendable {
  var id: String?
  var name: String?
  var encrypted: Bool?
  var written: Bool?
  var streak: Int?
  var canWrite: Bool?
  var mood: Int?
  var moodTracker: String?
  var question: FWQuestion?
}

struct FWHabit: Codable, Identifiable, Equatable, Sendable {
  var fieldId: String
  var name: String?
  var done: Bool?
  var id: String { fieldId }
}

struct FWHabits: Codable, Identifiable, Equatable, Sendable {
  var pinId: String?
  var pageId: String
  var name: String?
  var done: Int?
  var total: Int?
  var canWrite: Bool?
  var items: [FWHabit]?
  var id: String { pageId }
}

struct FWQuick: Codable, Identifiable, Equatable, Sendable {
  var pinId: String
  var pageId: String?
  var rowId: String
  var fieldId: String?
  var label: String?
  var record: String?
  var database: String?
  var kind: String?
  var value: FWValue?
  var options: [String]?
  var canEdit: Bool?
  var id: String { pinId + ":" + rowId }
}

struct FWSnapshotProfile: Codable, Equatable, Sendable {
  var name: String?
  var watchId: String?
}

struct FWSnapshot: Codable, Equatable, Sendable {
  var version: Int?
  var at: Double?
  var today: String?
  var zone: String?
  var profile: FWSnapshotProfile?
  var tasks: FWTasks?
  var agenda: [FWEvent]?
  var timer: FWTimer?
  var recentTimers: [FWRecentTimer]?
  var focus: FWFocus?
  var chat: FWChat?
  var mentions: FWMentions?
  var approvals: [FWApproval]?
  var journal: FWJournal?
  var habits: [FWHabits]?
  var quick: [FWQuick]?

  static func decode(_ data: Data) -> FWSnapshot? {
    try? JSONDecoder().decode(FWSnapshot.self, from: data)
  }

  /// Nothing of end-to-end encrypted spaces is shown on the watch (the
  /// instance sends none; an entry marked encrypted is dropped).
  var taskItems: [FWTask] { (tasks?.items ?? []).filter { $0.encrypted != true } }
  /// The next task to do: overdue first, then today's (the instance's order).
  var nextTask: FWTask? { taskItems.first { $0.group == "overdue" || $0.group == "today" } }
  var countToday: Int { (tasks?.dueToday ?? 0) + (tasks?.overdue ?? 0) }
  /// The next event that has not ended (today first).
  func nextEvent(now: Date = Date()) -> FWEvent? {
    (agenda ?? []).first { event in
      if event.allDay == true { return event.day == "today" }
      guard let end = event.endDate ?? event.startDate else { return false }
      return end > now
    }
  }
}

/// A profile on the watch (from the phone; no token).
struct FWProfile: Codable, Identifiable, Equatable, Sendable {
  var id: String
  var name: String
  var color: String
  var colorDark: String
  var active: Bool
  var server: String
  var lang: String
  var headers: [String: String]?
}

/// The watch's profiles and snapshots in the App Group.
enum FWCache {
  private static let profilesKey = "flowplan.watch.profiles"
  private static let currentKey = "flowplan.watch.current"
  private static func snapshotKey(_ profile: String) -> String { "flowplan.watch.snapshot." + profile }
  private static func etagKey(_ profile: String) -> String { "flowplan.watch.etag." + profile }
  private static func atKey(_ profile: String) -> String { "flowplan.watch.at." + profile }

  static func profiles() -> [FWProfile] {
    guard let data = FWGroup.defaults.data(forKey: profilesKey) else { return [] }
    return (try? JSONDecoder().decode([FWProfile].self, from: data)) ?? []
  }

  static func saveProfiles(_ list: [FWProfile]) {
    if let data = try? JSONEncoder().encode(list) { FWGroup.defaults.set(data, forKey: profilesKey) }
  }

  /// The profile the watch shows (the person's choice, else the phone's active one).
  static var current: String? {
    get {
      let list = profiles()
      if let chosen = FWGroup.defaults.string(forKey: currentKey), list.contains(where: { $0.id == chosen }) { return chosen }
      return list.first(where: { $0.active })?.id ?? list.first?.id
    }
    set { FWGroup.defaults.set(newValue, forKey: currentKey) }
  }

  static func snapshot(_ profile: String) -> FWSnapshot? {
    FWGroup.defaults.data(forKey: snapshotKey(profile)).flatMap(FWSnapshot.decode)
  }

  static func etag(_ profile: String) -> String? {
    FWGroup.defaults.string(forKey: etagKey(profile))
  }

  static func savedAt(_ profile: String) -> Date? {
    let value = FWGroup.defaults.double(forKey: atKey(profile))
    return value > 0 ? Date(timeIntervalSince1970: value) : nil
  }

  static func save(_ data: Data, etag: String?, profile: String) {
    FWGroup.defaults.set(data, forKey: snapshotKey(profile))
    FWGroup.defaults.set(etag, forKey: etagKey(profile))
    touch(profile)
  }

  /// A 304: what is kept is still the instance's state.
  static func touch(_ profile: String) {
    FWGroup.defaults.set(Date().timeIntervalSince1970, forKey: atKey(profile))
  }

  /// A profile that is gone or signed out takes its snapshot along.
  static func clear(_ profile: String) {
    for key in [snapshotKey(profile), etagKey(profile), atKey(profile)] { FWGroup.defaults.removeObject(forKey: key) }
  }
}

enum FWFormat {
  private static let localFormat: DateFormatter = {
    let format = DateFormatter()
    format.calendar = Calendar(identifier: .gregorian)
    format.locale = Locale(identifier: "en_US_POSIX")
    format.timeZone = .current
    format.dateFormat = "yyyy-MM-dd'T'HH:mm"
    return format
  }()

  private static let dayFormat: DateFormatter = {
    let format = DateFormatter()
    format.calendar = Calendar(identifier: .gregorian)
    format.locale = Locale(identifier: "en_US_POSIX")
    format.timeZone = .current
    format.dateFormat = "yyyy-MM-dd"
    return format
  }()

  private static let instantFormat: ISO8601DateFormatter = {
    let format = ISO8601DateFormatter()
    format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return format
  }()

  private static let instantFormatWhole: ISO8601DateFormatter = {
    let format = ISO8601DateFormatter()
    format.formatOptions = [.withInternetDateTime]
    return format
  }()

  /// "2026-12-21T09:30" in the watch's zone, or an instant with its zone
  /// ("2026-12-21T08:30:00.000Z", as the instance's event widgets send it).
  static func local(_ text: String?) -> Date? {
    guard let text else { return nil }
    let zoned = text.count > 16 && (text.hasSuffix("Z") || text.dropFirst(16).contains("+") || text.dropFirst(16).contains("-"))
    if zoned, let date = instantFormat.date(from: text) ?? instantFormatWhole.date(from: text) { return date }
    return localFormat.date(from: String(text.prefix(16)))
  }

  static func today(_ date: Date = Date()) -> String { dayFormat.string(from: date) }

  static func time(_ date: Date) -> String {
    date.formatted(date: .omitted, time: .shortened)
  }

  /// A due day as the watch says it: Today, Tomorrow, a short date.
  static func due(_ text: String?) -> String {
    guard let text, let date = dayFormat.date(from: String(text.prefix(10))) else { return "" }
    let calendar = Calendar.current
    if calendar.isDateInToday(date) { return L("Today") }
    if calendar.isDateInTomorrow(date) { return L("Tomorrow") }
    if calendar.isDateInYesterday(date) { return L("Yesterday") }
    return date.formatted(.dateTime.day().month(.abbreviated))
  }
}
