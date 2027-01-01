import AppIntents
import SwiftUI
import WidgetKit

// The timelines of the configurable widgets: the answer for a widget's
// settings, from the App Group while it is fresh, otherwise from one
// request for every widget of the same profile on a screen (FPRefresher).
// The refresh budget is spent where it matters: lists every 30 minutes, the
// counters hourly, the capture widget (no live content) every six hours. The
// widgets that show more than one answer ("Today": the next appointment and
// unread mentions; "My day": appointments, tasks, habits) ask for them in
// the same request (FPRefresher.load, also:). The
// app reloads all of them when something changes (and that does not count
// against the budget); on iOS 26 the instance can also push a reload
// (WidgetKit push, SuiteWidgets.swift → FPWidgetPushHandler).
//
// Smart Stack: entries say how relevant they are (TimelineEntryRelevance –
// on iOS the system reads that; RelevanceKit's relevance() only acts on
// watchOS): an appointment soon, cards due, a deadline close or past.

enum FPState: Sendable {
  case data
  case sample
  case signedOut
  case setup
  case gone
  // No answer at all: no network, the instance down or a timeout.
  case offline
  // The instance does not know this kind of widget yet (older Flowplan).
  case outdated
  // The instance answered, but refused the widget's settings (400, 422) –
  // "Check the widget settings" with its own sentence (FPEntry.message).
  case refused
  // The instance answered with another error (5xx, 429 …): its status and
  // sentence, so it is not mistaken for "not reachable" (flowplan#1018).
  case serverError
  // The instance's state for someone who is not an administrator (403).
  case adminOnly
}

/// Why a widget shows no content, from the instance's answer (status 0: no
/// answer came).
enum FPFailure {
  static func state(kind: String, status: Int) -> FPState {
    if FPNewKinds.all.contains(kind) && (status == 400 || status == 501) { return .outdated }
    if (kind == "status" || kind == "cockpit") && status == 403 { return .adminOnly }
    switch status {
    case 403, 404: return .gone
    case 400, 422: return .refused
    case 1...: return .serverError
    default: return .offline
    }
  }
}

struct FPEntry: TimelineEntry {
  var date: Date
  let kind: String
  let state: FPState
  var data: FPJSON
  let settings: FPSettings
  // The answer is older than it should be (offline).
  var stale = false
  // Buttons tapped: drawn done, or back with a hint (FPActions).
  var marks = FPMarks()
  // The profile the widget shows (nil: the active one) – its buttons act
  // there – and the colours it takes.
  var profile: String? = nil
  var palette = FPPalette.flowplan
  // The profile's dot and name when there is more than one (FPBadge).
  var badge: FPBadge? = nil
  var relevance: TimelineEntryRelevance? = nil
  // When the answer came from the instance (also when the cached one is
  // shown again): the footer's "12 min ago" / "As of 01:10".
  var fetched: Date? = nil
  // The kind the instance was asked for, where it is not the widget's own
  // ("Key figure" of a database: "counter"; "Pages", recently opened:
  // "reading").
  var request: String? = nil
  // The further answers of widgets that show several (kind → data).
  var extras: [String: FPJSON] = [:]
  // A failed answer (.refused, .serverError): the instance's status and
  // its own sentence.
  var status: Int = 0
  var message: String = ""
  // The clock its times of day show with: the person's time format as the
  // app handed it over with the profile's session (FPClock, flowplan#1276);
  // nil: the system's.
  var hours24: Bool? = nil

  var dataKind: String { request ?? kind }

  var locked: Bool { data["locked"].bool }
  var encrypted: Bool { data["encrypted"].bool }
}

/// Kinds that older instances refuse (400): their widgets ask for an update.
enum FPNewKinds {
  static let all: Set<String> = ["event", "reading", "metric", "deadline", "inbox", "status", "cockpit", "chat", "call", "onthisday", "progress"]
}

@available(iOS 17.0, *)
struct FPProvider<Configuration: FPSuiteConfiguration>: AppIntentTimelineProvider {
  typealias Entry = FPEntry
  typealias Intent = Configuration

  private var maxAge: TimeInterval {
    switch Configuration.kind {
    case "capture": return 6 * 3600
    case "counter", "pinned", "metric", "deadline": return 3600
    default: return 1800
    }
  }

  func placeholder(in context: Context) -> FPEntry {
    FPSamples.entry(Configuration.kind, settings: FPSettings())
  }

  func snapshot(for configuration: Configuration, in context: Context) async -> FPEntry {
    // The widget gallery shows made-up content in the person's language.
    if context.isPreview {
      var entry = FPSamples.entry(Configuration.kind, settings: configuration.settings, request: configuration.request.kind)
      entry.palette = FPPalette.resolve(configuration.color, theme: FPJSON(nil), profile: configuration.profileId)
      return entry
    }
    return await entry(for: configuration)
  }

  func timeline(for configuration: Configuration, in context: Context) async -> Timeline<FPEntry> {
    let entry = await entry(for: configuration)
    var next: TimeInterval = entry.state == .data && !entry.stale ? maxAge : 900
    // A hint after a refusal goes with the next refresh; an action that
    // never answered is forgotten soon.
    if !entry.marks.failed.isEmpty { next = min(next, FPActions.failedFor) }
    if !entry.marks.pending.isEmpty { next = min(next, FPActions.pendingFor + 10) }
    var entries: [FPEntry] = [entry]
    // Changes before the next refresh, drawn without asking the instance:
    // an appointment starts ("Now") or ends (the next one shows; the
    // countdown itself is a live Text), and the answer turns older than an
    // hour (the footer's warning).
    if entry.state == .data {
      var changes: [Date] = []
      if Configuration.kind == "event" { changes += FPRelevance.eventChanges(entry.data) }
      // The next call starts ("Now") and ends.
      if Configuration.kind == "call" { changes += [entry.data["next"]["start"].date, entry.data["next"]["end"].date].compactMap { $0 } }
      if let events = entry.extras["event"] { changes += FPRelevance.eventChanges(events) }
      if let fetched = entry.fetched { changes.append(fetched.addingTimeInterval(FPFooter.staleAfter + 1)) }
      let now = Date()
      let until = now.addingTimeInterval(next)
      for at in Set(changes).filter({ $0 > now && $0 < until }).sorted().prefix(5) {
        var later = entry
        later.date = at
        later.relevance = FPRelevance.of(kind: entry.dataKind, data: entry.data, at: at)
        entries.append(later)
      }
    }
    return Timeline(entries: entries, policy: .after(Date().addingTimeInterval(next)))
  }

  private func entry(for configuration: Configuration) async -> FPEntry {
    let kind = Configuration.kind
    let settings = configuration.settings
    let profile = configuration.profileId
    let request = configuration.profiledRequest
    let extras: [FPRequest] = configuration.extraRequests.map { FPRequest(kind: $0.kind, config: $0.config, profile: profile) }
    // Closed (signed out, offline, refused …) the widget keeps its colours:
    // the look of the profile's last answer (flowplan#1147).
    let lastTheme: FPJSON = FPStore.lastTheme(profile: profile)
    let palette = FPPalette.resolve(configuration.color, theme: lastTheme, profile: profile)
    let badge: FPBadge? = FPBadge.of(profile)
    func closed(_ state: FPState) -> FPEntry {
      var entry = FPEntry(date: Date(), kind: kind, state: state, data: FPJSON(nil), settings: settings, profile: profile, palette: palette)
      entry.badge = badge
      return entry
    }
    if configuration.needsSetup {
      return closed(FPKeychain.session(for: profile)?.token == nil ? .signedOut : .setup)
    }
    if configuration.allProfiles {
      return await allInstances(configuration)
    }
    switch await FPRefresher.shared.load(request, maxAge: maxAge, also: extras) {
    case .signedOut:
      return closed(.signedOut)
    case .unavailable:
      return closed(.offline)
    case .answer(let result, let stale):
      if !result.ok {
        var entry = closed(FPFailure.state(kind: request.kind, status: result.status))
        entry.status = result.status
        entry.message = result.error
        return entry
      }
      var entry = FPEntry(date: Date(), kind: kind, state: .data, data: result.data, settings: settings, stale: stale, marks: FPActions.marks(), profile: profile)
      entry.palette = FPPalette.resolve(configuration.color, theme: result.theme.isNull ? lastTheme : result.theme, profile: profile)
      entry.badge = badge
      entry.fetched = result.at
      entry.hours24 = FPClock.hours24(profile: profile)
      entry.request = request.kind == kind ? nil : request.kind
      // The further answers came with the same request; one the instance
      // does not know (an older Flowplan) is left out.
      // An instance that did not answer is not asked once more for each of
      // them: every wait is up to 20 seconds, and iOS ends a refresh that
      // takes too long before the widget could say that its data is old.
      var silent = stale
      for extra in extras {
        let load: FPLoad
        if silent {
          load = await FPRefresher.shared.kept(extra)
        } else {
          load = await FPRefresher.shared.load(extra, maxAge: maxAge)
        }
        switch load {
        case .answer(let answer, let old):
          if answer.ok { entry.extras[extra.kind] = answer.data }
          if old { silent = true }
        case .unavailable:
          silent = true
        case .signedOut:
          break
        }
      }
      entry.relevance = FPRelevance.of(kind: entry.dataKind, data: result.data, at: Date())
      return entry
    }
  }
}

/// One instance of the cockpit's "All instances" (flowplan#1158).
struct FPInstanceAnswer: Sendable {
  let index: Int
  // The row (nil: left out – signed out, or not an administrator there).
  let row: FPJSON?
  let at: Date?
  let stale: Bool
  let signedIn: Bool
}

@available(iOS 17.0, *)
extension FPProvider {
  /// The cockpit of every signed-in profile's instance, each asked with its
  /// own session (FPRefresher: one request per profile for all its
  /// widgets). Instances where the account is no administrator (403) are
  /// left out; those that do not answer show so.
  func allInstances(_ configuration: Configuration) async -> FPEntry {
    let kind = Configuration.kind
    let request = configuration.request
    let age: TimeInterval = maxAge
    var profiles: [FPProfileInfo] = FPProfiles.all()
    // Before the app handed over its profiles: the active session alone.
    if profiles.isEmpty, let active = FPKeychain.load() {
      profiles = [FPProfileInfo(id: active.profile, name: "", color: "#4146e6", colorDark: "#8f93ff", active: true)]
    }
    let answers: [FPInstanceAnswer] = await withTaskGroup(of: FPInstanceAnswer.self) { group in
      for (index, info) in profiles.enumerated() {
        group.addTask {
          let load: FPLoad = await FPRefresher.shared.load(FPRequest(kind: request.kind, config: request.config, profile: info.id), maxAge: age)
          var row: [String: Any] = ["profile": info.id, "name": info.name, "color": info.color, "colorDark": info.colorDark, "reachable": false]
          switch load {
          case .signedOut:
            return FPInstanceAnswer(index: index, row: nil, at: nil, stale: false, signedIn: false)
          case .unavailable:
            return FPInstanceAnswer(index: index, row: FPJSON(row), at: nil, stale: false, signedIn: true)
          case .answer(let result, let stale):
            if !result.ok && result.status == 403 { return FPInstanceAnswer(index: index, row: nil, at: nil, stale: false, signedIn: true) }
            if result.ok {
              row["reachable"] = true
              row["data"] = result.data.raw ?? NSNull()
            } else {
              row["status"] = result.status
            }
            return FPInstanceAnswer(index: index, row: FPJSON(row), at: result.ok ? result.at : nil, stale: stale, signedIn: true)
          }
        }
      }
      var all: [FPInstanceAnswer] = []
      for await answer in group { all.append(answer) }
      return all.sorted { $0.index < $1.index }
    }
    let rows: [Any] = answers.compactMap { $0.row?.raw }
    // The colours of the widget's profile (its instance's branding …).
    let palette = FPPalette.resolve(configuration.color, theme: FPStore.lastTheme(profile: configuration.profileId), profile: configuration.profileId)
    if rows.isEmpty {
      let state: FPState = answers.contains { $0.signedIn } ? .adminOnly : .signedOut
      return FPEntry(date: Date(), kind: kind, state: state, data: FPJSON(nil), settings: configuration.settings, palette: palette)
    }
    var entry = FPEntry(date: Date(), kind: kind, state: .data, data: FPJSON(["instances": rows]), settings: configuration.settings,
                        stale: answers.contains { $0.stale }, marks: FPActions.marks(), profile: nil, palette: palette)
    entry.fetched = answers.compactMap(\.at).min()
    entry.hours24 = FPClock.hours24(profile: nil)
    entry.relevance = FPRelevance.of(kind: kind, data: entry.data, at: Date())
    return entry
  }
}

/// How relevant a widget is right now, for the Smart Stack.
enum FPRelevance {
  /// The start (all-day: none) and end of the appointments shown.
  static func eventChanges(_ data: FPJSON) -> [Date] {
    data["items"].array.prefix(3).flatMap { item -> [Date] in
      if item["allDay"].bool { return [] }
      return [item["start"].date, item["end"].date].compactMap { $0 }
    }.sorted()
  }

  static func of(kind: String, data: FPJSON, at now: Date) -> TimelineEntryRelevance? {
    switch kind {
    case "event", "calendar":
      // The next timed appointment: most relevant from 30 minutes before it
      // until it ends.
      for item in data["items"].array where !item["allDay"].bool && item["type"].string != "task" {
        guard let start = item["start"].date else { continue }
        let end: Date = item["end"].date ?? start.addingTimeInterval(1800)
        if end < now { continue }
        let until = start.timeIntervalSince(now)
        if until <= 1800 { return TimelineEntryRelevance(score: 90, duration: max(60, end.timeIntervalSince(now))) }
        if until <= 3 * 3600 { return TimelineEntryRelevance(score: 40, duration: until - 1800) }
        return TimelineEntryRelevance(score: 5, duration: min(until - 1800, 4 * 3600))
      }
      return TimelineEntryRelevance(score: 0)
    case "study":
      let due: Int = data["due"].int ?? 0
      return TimelineEntryRelevance(score: due > 0 ? Float(min(60, 20 + due)) : 0)
    case "deadline":
      if data["done"].bool { return TimelineEntryRelevance(score: 0) }
      if data["overdue"].bool { return TimelineEntryRelevance(score: 70) }
      guard let due = FPDeadline.dueDate(data) else { return nil }
      let left = due.timeIntervalSince(now)
      return TimelineEntryRelevance(score: left < 86_400 ? 80 : left < 3 * 86_400 ? 30 : 5)
    case "tasks":
      let overdue: Bool = data["items"].array.contains { FPFormat.due($0["due"].string).late }
      return TimelineEntryRelevance(score: overdue ? 30 : 10)
    case "inbox":
      let unread: Int = data["unread"].int ?? 0
      return TimelineEntryRelevance(score: unread > 0 ? Float(min(50, 10 + unread * 5)) : 0)
    case "status", "cockpit":
      // "All instances": the worst of them.
      let levels: [String] = data["instances"].isNull ? [data["state"].text] : data["instances"].array.map { $0["data"]["state"].text }
      return TimelineEntryRelevance(score: levels.contains("problem") ? 80 : levels.contains("notice") ? 30 : 0)
    case "chat":
      let unread: Int = data["unread"].int ?? 0
      return TimelineEntryRelevance(score: unread > 0 ? Float(min(50, 10 + unread * 5)) : 0)
    case "call":
      // From 30 minutes before the call until it ends.
      guard let start = data["next"]["start"].date else { return TimelineEntryRelevance(score: 0) }
      let end: Date = data["next"]["end"].date ?? start.addingTimeInterval(1800)
      if end < now { return TimelineEntryRelevance(score: 0) }
      let until = start.timeIntervalSince(now)
      if until <= 1800 { return TimelineEntryRelevance(score: 90, duration: max(60, end.timeIntervalSince(now))) }
      return TimelineEntryRelevance(score: until <= 3 * 3600 ? 40 : 5, duration: until - 1800)
    default:
      return nil
    }
  }
}

/// When a deadline is due: a day at its end (on the phone), a time as it is.
enum FPDeadline {
  static func dueDate(_ data: FPJSON) -> Date? {
    guard let text = data["due"].string else { return nil }
    if data["allDay"].bool || text.count == 10 {
      guard let day = FPFormat.day(text) else { return nil }
      return Calendar.current.date(bySettingHour: 23, minute: 59, second: 59, of: day)
    }
    return data["due"].date
  }
}

/// Made-up content for the gallery, in the person's language (the same
/// shapes the instance sends).
enum FPSamples {
  static func entry(_ kind: String, settings: FPSettings, request: String? = nil) -> FPEntry {
    var settings = settings
    if settings.buttons.isEmpty { settings.buttons = ["note", "task", "voice", "photo"] }
    let shown: String = request ?? kind
    var entry = FPEntry(date: Date(), kind: kind, state: .sample, data: FPJSON(data(shown)), settings: settings)
    entry.fetched = Date().addingTimeInterval(-4 * 60)
    entry.request = shown == kind ? nil : shown
    switch kind {
    case "calendar":
      entry.extras["event"] = FPJSON(data("event"))
      let mentions: [String: Any] = ["unread": ["mentions": 2, "assignments": 1], "items": [Any]()]
      entry.extras["mentions"] = FPJSON(mentions)
    case "myday":
      entry.data = FPJSON(data("calendar"))
      entry.extras["tasks"] = FPJSON(data("tasks"))
      entry.extras["journal"] = FPJSON(data("journal"))
    default:
      break
    }
    return entry
  }

  private static func day(_ offset: Int) -> String {
    FPAPI.today(Calendar.current.date(byAdding: .day, value: offset, to: Date()) ?? Date())
  }
  private static func at(hour: Int, minute: Int = 0) -> String {
    let date = Calendar.current.date(bySettingHour: hour, minute: minute, second: 0, of: Date()) ?? Date()
    return ISO8601DateFormatter().string(from: date)
  }
  private static func later(_ seconds: TimeInterval) -> String {
    ISO8601DateFormatter().string(from: Date().addingTimeInterval(seconds))
  }

  private static func data(_ kind: String) -> [String: Any] {
    let now = Date().timeIntervalSince1970 * 1000
    switch kind {
    case "capture":
      return ["title": L("Quick capture"), "target": ["id": "sample", "name": L("Capture inbox"), "kind": "database"], "voice": true]
    case "tasks":
      return ["title": L("My tasks"), "total": 6, "overdue": 1, "items": [
        ["source": "doc", "pageId": "sample", "index": 0, "text": L("Send offer to Miller"), "due": day(-2), "page": L("Sales"), "url": "/", "canEdit": true],
        ["source": "doc", "pageId": "sample", "index": 1, "text": L("Prepare the retro"), "due": day(0), "page": L("Team"), "url": "/", "canEdit": true],
        ["source": "doc", "pageId": "sample", "index": 2, "text": L("Submit travel expenses"), "due": day(1), "page": L("Finance"), "url": "/", "canEdit": true],
        ["source": "doc", "pageId": "sample", "index": 3, "text": L("Book the team offsite"), "due": day(3), "page": L("Team"), "url": "/", "canEdit": true],
        ["source": "doc", "pageId": "sample", "index": 4, "text": L("Review website copy"), "due": day(9), "page": L("Marketing"), "url": "/", "canEdit": true],
        ["source": "doc", "pageId": "sample", "index": 5, "text": L("Plan the newsletter"), "page": L("Marketing"), "url": "/", "canEdit": true],
      ]]
    case "calendar":
      return ["title": L("Today"), "items": [
        ["type": "event", "title": L("Stand-up"), "day": day(0), "start": at(hour: 9), "end": at(hour: 9, minute: 15), "timed": true, "calendar": L("Team"), "url": "/"],
        ["type": "event", "title": L("Client meeting Miller"), "day": day(0), "start": at(hour: 14), "end": at(hour: 15), "timed": true, "calendar": L("Sales"), "url": "/"],
        ["type": "task", "title": L("Prepare the retro"), "day": day(0), "timed": false, "calendar": L("Team"), "url": "/"],
      ]]
    case "pinned":
      return ["title": L("Favorites"), "items": [
        ["id": "1", "kind": "document", "title": L("Weekly plan"), "url": "/"],
        ["id": "2", "kind": "database", "title": "Roadmap", "url": "/"],
        ["id": "3", "kind": "record", "title": L("Website relaunch"), "detail": "Roadmap", "url": "/"],
        ["id": "4", "kind": "whiteboard", "title": L("Brainstorming"), "url": "/"],
      ]]
    case "counter":
      let values = [28, 29, 29, 31, 30, 32, 33, 33, 35, 36, 38, 39, 41, 42]
      return ["title": L("Applications"), "view": "", "label": L("Records"), "formatted": "42", "value": 42, "url": "/",
              "history": values.enumerated().map { index, value -> [String: Any] in
                var point: [String: Any] = ["day": day(index - 13), "value": value]
                if index < 4 { point["estimated"] = true }
                return point
              }]
    case "journal":
      return ["title": L("Journal"),
              "journal": ["id": "sample", "name": L("My journal"), "written": true, "streak": 6, "today": "/", "canWrite": true],
              "habits": ["id": "sample", "name": L("Habits"), "done": 2, "total": 3, "canWrite": true, "url": "/", "items": [
                ["fieldId": "a", "name": L("Run"), "done": true],
                ["fieldId": "b", "name": L("Read"), "done": true],
                ["fieldId": "c", "name": L("No sugar"), "done": false],
              ]]]
    case "time":
      let monday = Calendar.current.dateInterval(of: .weekOfYear, for: Date())?.start ?? Date()
      let hours: [Double] = [6.5, 7.25, 3.5, 0, 0, 0, 0]
      return ["title": L("Time this week"), "today": 3.5, "week": 17.25,
              "days": hours.enumerated().map { index, value -> [String: Any] in ["day": FPAPI.today(monday.addingTimeInterval(Double(index) * 86_400 + 43_200)), "hours": value] },
              "timer": ["start": now - 47 * 60_000, "title": L("Write offer"), "database": L("Projects"), "url": "/"],
              "recent": []]
    case "study":
      return ["title": L("Cards due"), "due": 12, "new": 5, "streak": 4, "url": "/#study", "more": 0, "decks": [
        ["pageId": "sample", "title": L("Spanish A1"), "due": 8, "new": 3, "url": "/"],
        ["pageId": "sample", "title": L("Anatomy"), "due": 4, "new": 2, "url": "/"],
      ]]
    case "event":
      return ["title": L("Next appointment"), "total": 2, "items": [
        ["id": "1", "title": L("Client meeting Miller"), "start": later(25 * 60), "end": later(85 * 60), "allDay": false, "location": "Zoom", "joinUrl": "https://zoom.us/j/0000000000", "calendarName": L("Sales"), "url": "/"],
        ["id": "2", "title": L("Retro"), "start": later(4 * 3600), "end": later(5 * 3600), "allDay": false, "calendarName": L("Team"), "url": "/"],
      ]]
    case "reading":
      return ["title": L("Continue reading"), "source": "recent", "items": [
        ["id": "1", "title": L("Handbook for new colleagues"), "icon": "", "kind": "book", "progress": 0.4, "lastOpened": later(-3600), "url": "/"],
        ["id": "2", "title": L("Weekly plan"), "icon": "", "kind": "document", "lastOpened": later(-5 * 3600), "url": "/"],
        ["id": "3", "title": "Roadmap", "icon": "", "kind": "database", "lastOpened": later(-26 * 3600), "url": "/"],
      ]]
    case "metric":
      return ["title": L("Revenue"), "label": L("This month"), "value": 48200, "formatted": "48,200 €", "series": [31, 33, 32, 35, 36, 38, 37, 40, 41, 43, 44, 46, 47, 48.2], "delta": 3.4, "url": "/"]
    case "inbox":
      return ["title": L("Inbox"), "unread": 2, "items": [
        ["id": "1", "title": L("Ada mentioned you"), "text": "Roadmap", "at": now - 20 * 60_000, "link": "/", "read": false],
        ["id": "2", "title": L("New task for you"), "text": L("Prepare the retro"), "at": now - 3 * 3_600_000, "link": "/", "read": false],
        ["id": "3", "title": L("Comment from Ben"), "text": L("Weekly plan"), "at": now - 26 * 3_600_000, "link": "/", "read": true],
      ]]
    case "status":
      // One answer for every setting of the gallery's sample.
      return ["title": L("Instance status"), "state": "ok", "at": now, "problems": [Any](), "notices": [Any](), "errorsHour": 0,
              "enabled": true, "lastAt": now - 5 * 3_600_000, "failed": false, "unit": "bytes", "used": 41_000_000_000, "total": 128_000_000_000,
              "value": 12, "series": [4, 6, 5, 8, 9, 7, 10, 12, 11, 12], "version": "0.19.0", "url": "/#admin"]
    case "deadline":
      return ["title": L("Offer to Miller"), "page": L("Sales"), "due": later(2 * 86_400 + 3 * 3600), "allDay": false, "done": false, "overdue": false, "url": "/"]
    // flowplan#1158.
    case "cockpit":
      let curve: [Double] = [12, 9, 6, 4, 3, 3, 5, 14, 38, 61, 72, 70, 64, 69, 74, 71, 66, 58, 44, 33, 27, 22, 18, 15]
      let series: [Double] = curve.map { $0 * 60 }
      let backup: [String: Any] = ["enabled": true, "lastAt": later(-3 * 3600), "failed": false]
      var cockpit: [String: Any] = ["title": L("Instance cockpit"), "state": "notice", "problems": [Any](), "notices": ["quota"], "metrics": true]
      cockpit["activeNow"] = 14
      cockpit["signinsToday"] = 27
      cockpit["requestsPerMinute"] = 86
      cockpit["errorRate"] = 0.002
      cockpit["errorsHour"] = 3
      cockpit["series"] = series
      cockpit["disk"] = ["used": 62_000_000_000, "total": 100_000_000_000] as [String: Any]
      cockpit["backup"] = backup
      cockpit["quota"] = ["share": 0.92, "nearlyFull": 1, "workspaces": 6] as [String: Any]
      cockpit["version"] = "1.4.2"
      cockpit["update"] = "1.5.0"
      cockpit["mail"] = ["pending": 0, "failed": 0] as [String: Any]
      cockpit["push"] = "ok"
      cockpit["ai"] = ["tokensToday": 48_200, "budgetShare": 0.38] as [String: Any]
      cockpit["security"] = ["failedSignins": 4, "openIncidents": 0, "reports": 1] as [String: Any]
      cockpit["server"] = ["cpu": 0.23, "memory": 0.61] as [String: Any]
      cockpit["restarts"] = ["total": 2, "crashes": 0] as [String: Any]
      cockpit["url"] = "/#admin/monitoring"
      return cockpit
    case "chat":
      return ["title": L("Chat"), "unread": 4, "items": [
        ["id": "1", "title": L("Team"), "sender": "Ada", "preview": L("Can someone take over the retro?"), "at": now - 5 * 60_000, "unread": true, "url": "/#chat"],
        ["id": "2", "title": "Ben", "sender": "Ben", "preview": NSNull(), "at": now - 48 * 60_000, "unread": true, "url": "/#chat"],
        ["id": "3", "title": L("Sales"), "sender": "Clara", "preview": L("The offer is out."), "at": now - 3 * 3_600_000, "unread": true, "url": "/#chat"],
      ]]
    case "call":
      return ["title": L("Next call"),
              "next": ["title": L("Client meeting Miller"), "start": later(25 * 60), "end": later(85 * 60), "joinUrl": "https://zoom.us/j/0000000000", "url": "/"],
              "after": ["title": L("Retro"), "start": later(4 * 3600)]]
    case "onthisday":
      return ["title": L("On this day"), "date": day(0), "items": [
        ["yearsAgo": 1, "kind": "journal", "title": L("First snow by the lake"), "excerpt": L("Ran around the lake in the morning, everything white."), "url": "/"],
        ["yearsAgo": 2, "kind": "page", "title": L("Weekly plan"), "excerpt": L("Got ready for the move to the new office."), "url": "/"],
        ["yearsAgo": 5, "kind": "journal", "title": L("My first day with Flowplan"), "excerpt": "", "url": "/"],
      ]]
    case "progress":
      return ["title": L("Progress"), "done": 3, "planned": 5, "streak": 6, "best": 14, "url": "/#tasks"]
    default:
      return [:]
    }
  }
}
