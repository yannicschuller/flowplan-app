import Foundation
import SwiftUI
import WidgetKit

// The sample content of the widget screenshots (.github/workflows/
// widget-screenshots.yml): one made-up German workspace, in the shapes the
// instance answers with (lib/mobile-widget-kinds.ts in Flowplan; the same
// shapes as FPSamples in SuiteProvider.swift). Times are relative to the
// moment of rendering, so "in 25 Min." and the footer read the same on every
// run; the texts and numbers are fixed.

/// One screenshot subject: a widget kind with its answer and settings, and
/// the families it is drawn in.
struct FPShotCase {
  let id: String
  let kind: String
  let families: [WidgetFamily]
  var data: [String: Any]
  var settings = FPSettings()
  var request: String? = nil
  var extras: [String: [String: Any]] = [:]
  var state: FPState = .data
}

enum FPFixtures {
  static let now = Date()

  static func day(_ offset: Int) -> String {
    FPAPI.today(Calendar.current.date(byAdding: .day, value: offset, to: now) ?? now)
  }
  /// Now plus minutes, on a five-minute step (a calendar's times look real).
  static func at(_ minutes: Double) -> String {
    let date = now.addingTimeInterval(minutes * 60)
    let step: TimeInterval = 300
    let rounded = Date(timeIntervalSince1970: (date.timeIntervalSince1970 / step).rounded() * step)
    return ISO8601DateFormatter().string(from: rounded)
  }
  static func ms(_ minutesAgo: Double) -> Double { (now.timeIntervalSince1970 - minutesAgo * 60) * 1000 }

  // MARK: Answers

  static let tasks: [String: Any] = ["title": "Meine Aufgaben", "total": 9, "overdue": 1, "url": "/#tasks", "items": [
    task(0, "Angebot an Müller & Söhne schicken", due: day(-2), page: "Vertrieb", context: ["database": "Projekte", "title": "Kunde Müller"], tags: ["angebot"]),
    task(1, "Retro vorbereiten", due: day(0), page: "Team", tags: ["sprint-42"]),
    task(2, "Reisekosten Hamburg einreichen", due: day(0), page: "Finanzen"),
    task(3, "Team-Offsite im Mai buchen", due: day(1), page: "Team", context: ["database": "Projekte", "title": "Offsite 2027"]),
    task(4, "Texte der Startseite prüfen", due: day(3), page: "Marketing", tags: ["website", "relaunch"]),
    task(5, "Newsletter Dezember planen", due: day(6), page: "Marketing"),
    task(6, "Steuerunterlagen sortieren", due: day(12), page: "Finanzen"),
    task(7, "Onboarding für Lena vorbereiten", page: "Team"),
    task(8, "Fotos vom Sommerfest hochladen", page: "Allgemein"),
  ]]

  static func task(_ index: Int, _ text: String, due: String? = nil, page: String, context: [String: String]? = nil, tags: [String] = []) -> [String: Any] {
    var item: [String: Any] = ["source": "doc", "pageId": "fixture-\(index)", "index": index, "text": text, "page": page, "url": "/", "canEdit": true]
    if let due { item["due"] = due }
    if let context { item["context"] = context }
    if !tags.isEmpty { item["tags"] = tags }
    return item
  }

  static let calendar: [String: Any] = ["title": "Heute", "items": [
    ["type": "event", "title": "Daily Stand-up", "day": day(0), "start": at(-95), "end": at(-80), "timed": true, "calendar": "Team", "url": "/"],
    ["type": "event", "title": "Kundentermin Müller & Söhne", "day": day(0), "start": at(40), "end": at(100), "timed": true, "calendar": "Vertrieb", "url": "/"],
    ["type": "event", "title": "Zahnarzt", "day": day(0), "start": at(240), "end": at(270), "timed": true, "calendar": "Privat", "url": "/"],
    ["type": "task", "title": "Retro vorbereiten", "day": day(0), "timed": false, "calendar": "Team", "url": "/"],
    ["type": "event", "title": "Sprint-Review", "day": day(1), "start": at(24 * 60 + 60), "end": at(24 * 60 + 120), "timed": true, "calendar": "Team", "url": "/"],
    ["type": "event", "title": "Geburtstag Oma Hilde", "day": day(2), "timed": false, "calendar": "Privat", "url": "/"],
  ]]

  static let events: [String: Any] = ["title": "Nächster Termin", "total": 3, "items": [
    ["id": "1", "title": "Kundentermin Müller & Söhne", "start": at(25), "end": at(85), "allDay": false, "location": "Zoom", "joinUrl": "https://zoom.us/j/0000000000", "calendarName": "Vertrieb", "url": "/"],
    ["id": "2", "title": "Zahnarzt", "start": at(240), "end": at(270), "allDay": false, "location": "Praxis Dr. Weber", "calendarName": "Privat", "url": "/"],
    ["id": "3", "title": "Sprint-Review", "start": at(24 * 60 + 60), "end": at(24 * 60 + 120), "allDay": false, "calendarName": "Team", "url": "/"],
  ]]

  static let mentions: [String: Any] = ["unread": ["mentions": 2, "assignments": 1], "items": [Any]()]

  static let journal: [String: Any] = ["title": "Tagebuch",
    "journal": ["id": "fixture", "name": "Mein Tagebuch", "written": false, "streak": 12, "today": "/", "canWrite": true],
    "habits": ["id": "fixture", "name": "Gewohnheiten", "done": 3, "total": 5, "canWrite": true, "url": "/", "items": [
      ["fieldId": "a", "name": "Joggen", "done": true],
      ["fieldId": "b", "name": "30 Min. lesen", "done": true],
      ["fieldId": "c", "name": "Wasser trinken", "done": true],
      ["fieldId": "d", "name": "Kein Zucker", "done": false],
      ["fieldId": "e", "name": "Meditieren", "done": false],
    ]]]

  static let pinned: [String: Any] = ["title": "Favoriten", "items": [
    ["id": "1", "kind": "document", "title": "Wochenplan KW 51", "url": "/"],
    ["id": "2", "kind": "database", "title": "Roadmap 2027", "url": "/"],
    ["id": "3", "kind": "record", "title": "Relaunch Website", "detail": "Projekte", "values": ["In Arbeit", "Lena"], "url": "/"],
    ["id": "4", "kind": "whiteboard", "title": "Brainstorming Sommerfest", "url": "/"],
    ["id": "5", "kind": "document", "title": "Protokoll Teamrunde", "url": "/"],
    ["id": "6", "kind": "book", "title": "Handbuch für neue Kolleginnen", "url": "/"],
  ]]

  static let reading: [String: Any] = ["title": "Weiterlesen", "source": "recent", "items": [
    ["id": "1", "title": "Handbuch für neue Kolleginnen", "icon": "", "kind": "book", "progress": 0.4, "lastOpened": at(-60), "url": "/"],
    ["id": "2", "title": "Wochenplan KW 51", "icon": "", "kind": "document", "lastOpened": at(-300), "url": "/"],
    ["id": "3", "title": "Roadmap 2027", "icon": "", "kind": "database", "lastOpened": at(-26 * 60), "url": "/"],
    ["id": "4", "title": "Rezept Linsensuppe", "icon": "", "kind": "document", "lastOpened": at(-3 * 24 * 60), "url": "/"],
  ]]

  static let metric: [String: Any] = ["title": "Umsatz", "label": "Dezember", "value": 48_200, "formatted": "48.200 €",
    "series": [31, 33, 32, 35, 36, 38, 37, 40, 41, 43, 44, 46, 47, 48.2], "delta": 3.4, "url": "/"]

  static let counter: [String: Any] = {
    let values = [28, 29, 29, 31, 30, 32, 33, 33, 35, 36, 38, 39, 41, 42]
    return ["title": "Bewerbungen", "view": "", "label": "Einträge", "formatted": "42", "value": 42, "url": "/",
            "history": values.enumerated().map { index, value -> [String: Any] in
              var point: [String: Any] = ["day": FPFixtures.day(index - 13), "value": value]
              if index < 3 { point["estimated"] = true }
              return point
            }]
  }()

  static let time: [String: Any] = {
    let monday = Calendar.current.dateInterval(of: .weekOfYear, for: FPFixtures.now)?.start ?? FPFixtures.now
    let hours: [Double] = [7.5, 8.25, 6.0, 3.5, 0, 0, 0]
    return ["title": "Zeit diese Woche", "today": 3.5, "week": 25.25,
            "days": hours.enumerated().map { index, value -> [String: Any] in ["day": FPAPI.today(monday.addingTimeInterval(Double(index) * 86_400 + 43_200)), "hours": value] },
            "timer": ["start": FPFixtures.ms(47), "title": "Angebot Müller schreiben", "database": "Projekte", "url": "/"],
            "recent": []]
  }()

  static let study: [String: Any] = ["title": "Karten fällig", "due": 23, "new": 7, "streak": 9, "url": "/#study", "more": 1, "decks": [
    ["pageId": "fixture", "title": "Spanisch A2", "due": 12, "new": 4, "url": "/"],
    ["pageId": "fixture", "title": "Anatomie – Knochen", "due": 8, "new": 3, "url": "/"],
    ["pageId": "fixture", "title": "Führerschein Theorie", "due": 3, "new": 0, "url": "/"],
  ]]

  static let deadline: [String: Any] = ["title": "Angebot an Müller & Söhne", "page": "Vertrieb", "due": at(2 * 24 * 60 + 180), "allDay": false, "done": false, "overdue": false, "url": "/"]

  static let inbox: [String: Any] = ["title": "Posteingang", "unread": 3, "items": [
    ["id": "1", "title": "Ada hat dich erwähnt", "text": "Roadmap 2027", "at": ms(12), "link": "/", "read": false],
    ["id": "2", "title": "Neue Aufgabe für dich", "text": "Retro vorbereiten", "at": ms(95), "link": "/", "read": false],
    ["id": "3", "title": "Kommentar von Ben", "text": "Wochenplan KW 51", "at": ms(4 * 60), "link": "/", "read": false],
    ["id": "4", "title": "Lena hat dir einen Eintrag zugewiesen", "text": "Relaunch Website", "at": ms(26 * 60), "link": "/", "read": true],
    ["id": "5", "title": "Formular ausgefüllt", "text": "Anmeldung Sommerfest", "at": ms(2 * 24 * 60), "link": "/", "read": true],
  ]]

  static let mentionsInbox: [String: Any] = ["title": "Erwähnungen", "filter": "mentions", "unread": 1, "items": [
    ["id": "1", "title": "Ada hat dich erwähnt", "text": "Roadmap 2027", "at": ms(12), "link": "/", "read": false],
    ["id": "2", "title": "Ben hat dich erwähnt", "text": "Protokoll Teamrunde", "at": ms(5 * 60), "link": "/", "read": true],
  ]]

  static let capture: [String: Any] = ["title": "Schnell erfassen", "target": ["id": "fixture", "name": "Eingang", "kind": "database"], "voice": true]

  /// One answer for every setting of the instance's state.
  static func status(_ state: String = "ok") -> [String: Any] {
    var data: [String: Any] = ["title": "Instanz-Status", "state": state, "at": ms(1), "errorsHour": 3,
      "enabled": true, "lastAt": ms(5 * 60), "failed": false, "unit": "bytes", "used": 41_000_000_000, "total": 128_000_000_000,
      "value": 12, "series": [4, 6, 5, 8, 9, 7, 10, 12, 11, 12, 14, 12], "version": "0.19.0", "url": "/#admin"]
    data["problems"] = state == "problem" ? [["text": "Speicher fast voll"], ["text": "Backup fehlgeschlagen"]] : [Any]()
    data["notices"] = state == "notice" ? [["text": "Update verfügbar"]] : [Any]()
    return data
  }

  // MARK: flowplan#1158

  /// The cockpit of one instance (the same shape for every family).
  static func cockpit(_ state: String = "notice") -> [String: Any] {
    let curve: [Double] = [12, 9, 6, 4, 3, 3, 5, 14, 38, 61, 72, 70, 64, 69, 74, 71, 66, 58, 44, 33, 27, 22, 18, 15]
    let series: [Double] = curve.map { $0 * 60 }
    let problem: Bool = state == "problem"
    let errorRate: Double = problem ? 0.062 : 0.004
    let errors: Int = problem ? 41 : 3
    let lastAt: String = at(problem ? -3 * 24 * 60 : -180)
    let failedMail: Int = problem ? 3 : 0
    let incidents: Int = problem ? 1 : 0
    let crashes: Int = problem ? 1 : 0
    var data: [String: Any] = ["title": "Instanz-Cockpit", "state": state, "metrics": true, "url": "/#admin/monitoring"]
    data["activeNow"] = 14
    data["signinsToday"] = 27
    data["requestsPerMinute"] = 86
    data["errorRate"] = errorRate
    data["errorsHour"] = errors
    data["series"] = series
    data["disk"] = ["used": 82_000_000_000, "total": 100_000_000_000] as [String: Any]
    data["database"] = 2_100_000_000
    data["uploads"] = 11_300_000_000
    data["s3"] = NSNull()
    data["backup"] = ["enabled": true, "lastAt": lastAt, "failed": false] as [String: Any]
    data["quota"] = ["share": 0.92, "nearlyFull": 1, "workspaces": 6] as [String: Any]
    data["version"] = "1.4.2"
    data["update"] = "1.5.0"
    data["mail"] = ["pending": 2, "failed": failedMail] as [String: Any]
    data["push"] = "ok"
    data["ai"] = ["tokensToday": 48_200, "budgetShare": 0.38] as [String: Any]
    data["security"] = ["failedSignins": 4, "openIncidents": incidents, "reports": 1] as [String: Any]
    data["server"] = ["cpu": 0.23, "memory": 0.81] as [String: Any]
    data["restarts"] = ["total": 2, "crashes": crashes] as [String: Any]
    data["problems"] = problem ? ["backup", "mail", "workers"] : [String]()
    data["notices"] = state == "ok" ? [String]() : ["quota", "maintenance"]
    return data
  }

  /// "All instances": one row per profile (as FPProvider.allInstances builds it).
  static let cockpitAll: [String: Any] = ["instances": [
    ["profile": "work", "name": "Firma", "color": "#4146e6", "colorDark": "#8f93ff", "reachable": true, "data": cockpit("ok")],
    ["profile": "club", "name": "Sportverein", "color": "#0f766e", "colorDark": "#5eead4", "reachable": true, "data": cockpit("problem")],
    ["profile": "home", "name": "Familie", "color": "#b45309", "colorDark": "#fbbf24", "reachable": true, "data": cockpit("notice")],
    ["profile": "lab", "name": "Testinstanz", "color": "#6b7280", "colorDark": "#d1d5db", "reachable": false],
  ]]

  static let chat: [String: Any] = ["title": "Chat", "unread": 7, "items": [
    ["id": "1", "title": "Team Marketing", "sender": "Ada", "preview": "Kann jemand die Retro am Freitag übernehmen?", "at": ms(4), "unread": true, "url": "/#chat"],
    ["id": "2", "title": "Ben Krüger", "sender": "Ben Krüger", "preview": NSNull(), "at": ms(38), "unread": true, "url": "/#chat"],
    ["id": "3", "title": "Vertrieb", "sender": "Clara", "preview": "Das Angebot an Müller & Söhne ist raus.", "at": ms(2 * 60), "unread": true, "url": "/#chat"],
    ["id": "4", "title": "Lena Vogt", "sender": "Lena Vogt", "preview": "Danke dir! 🙌", "at": ms(5 * 60), "unread": true, "url": "/#chat"],
    ["id": "5", "title": "Sommerfest", "sender": "Jonas", "preview": "Wer bringt den Grill mit?", "at": ms(26 * 60), "unread": true, "url": "/#chat"],
  ]]

  static let call: [String: Any] = ["title": "Nächster Anruf",
    "next": ["title": "Kundentermin Müller & Söhne", "start": at(25), "end": at(85), "joinUrl": "https://zoom.us/j/0000000000", "url": "/"],
    "after": ["title": "Sprint-Review", "start": at(4 * 60)]]
  /// A call of Flowplan's own (no video address): "Join" opens its page.
  static let callRoom: [String: Any] = ["title": "Nächster Anruf",
    "next": ["title": "Team-Call", "start": at(-5), "end": at(25), "joinUrl": NSNull(), "url": "/#chat"],
    "after": NSNull()]

  static let onThisDay: [String: Any] = ["title": "An diesem Tag", "date": day(0), "items": [
    ["yearsAgo": 1, "kind": "journal", "title": "Erster Schnee am See", "excerpt": "Morgens um den See gelaufen, alles weiß und still.", "url": "/"],
    ["yearsAgo": 1, "kind": "page", "title": "Wochenplan KW 51", "excerpt": "Jahresabschluss vorbereiten, Weihnachtsfeier planen.", "url": "/"],
    ["yearsAgo": 2, "kind": "journal", "title": "Umzug ins neue Büro", "excerpt": "Endlich Platz für alle – und eine richtige Kaffeemaschine.", "url": "/"],
    ["yearsAgo": 5, "kind": "journal", "title": "Der erste Tag mit Flowplan", "excerpt": "", "url": "/"],
  ]]

  static let progress: [String: Any] = ["title": "Fortschritt", "done": 4, "planned": 6, "streak": 12, "best": 21, "url": "/#tasks"]

  // MARK: Cases

  /// Every kind of the suite with the families SuiteWidgets.swift gives it.
  static var cases: [FPShotCase] {
    let all: [WidgetFamily] = [.systemSmall, .systemMedium, .systemLarge, .systemExtraLarge, .accessoryCircular, .accessoryRectangular, .accessoryInline]
    var captureCase = FPShotCase(id: "capture", kind: "capture", families: [.systemSmall, .systemMedium, .accessoryCircular], data: Self.capture)
    captureCase.settings.buttons = ["note", "task", "voice", "photo"]
    var deadlineCase = FPShotCase(id: "deadline", kind: "deadline", families: [.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline], data: Self.deadline)
    deadlineCase.settings.deadline = ["pageId": "fixture", "rowId": "r1"]
    var mentionsCase = FPShotCase(id: "inbox-mentions", kind: "inbox", families: [.systemSmall, .systemMedium], data: mentionsInbox)
    mentionsCase.settings.show = "mentions"
    var cockpitAllCase = FPShotCase(id: "cockpit-all", kind: "cockpit", families: [.systemSmall, .systemMedium, .systemLarge], data: cockpitAll)
    cockpitAllCase.settings.show = "all"
    func statusCase(_ id: String, _ show: String, state: String = "ok", families: [WidgetFamily]) -> FPShotCase {
      var item = FPShotCase(id: id, kind: "status", families: families, data: Self.status(state))
      item.settings.show = show
      return item
    }
    return [
      FPShotCase(id: "myday", kind: "myday", families: [.systemSmall, .systemMedium, .systemLarge, .accessoryCircular, .accessoryRectangular, .accessoryInline], data: calendar,
                 extras: ["tasks": tasks, "journal": journal]),
      FPShotCase(id: "tasks", kind: "tasks", families: all, data: tasks),
      FPShotCase(id: "calendar", kind: "calendar", families: all, data: calendar, extras: ["event": events, "mentions": mentions]),
      FPShotCase(id: "pinned", kind: "pinned", families: all, data: pinned),
      FPShotCase(id: "pinned-recent", kind: "pinned", families: [.systemSmall, .systemMedium, .systemLarge], data: reading, request: "reading"),
      FPShotCase(id: "metric", kind: "metric", families: [.systemSmall, .systemMedium, .systemLarge, .accessoryCircular, .accessoryRectangular, .accessoryInline], data: metric),
      FPShotCase(id: "metric-counter", kind: "metric", families: [.systemSmall, .systemMedium], data: counter, request: "counter"),
      FPShotCase(id: "journal", kind: "journal", families: [.systemSmall, .systemMedium, .systemLarge, .accessoryCircular, .accessoryRectangular, .accessoryInline], data: journal),
      FPShotCase(id: "time", kind: "time", families: [.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular], data: time),
      FPShotCase(id: "study", kind: "study", families: [.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline], data: study),
      deadlineCase,
      FPShotCase(id: "inbox", kind: "inbox", families: all, data: inbox),
      mentionsCase,
      statusCase("status-health", "health", families: [.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline]),
      statusCase("status-problem", "health", state: "problem", families: [.systemSmall, .systemMedium]),
      statusCase("status-backup", "backup", families: [.systemSmall, .systemMedium]),
      statusCase("status-disk", "disk", families: [.systemSmall, .systemMedium, .accessoryCircular]),
      statusCase("status-live", "live:activeNow", families: [.systemSmall, .systemMedium]),
      captureCase,
      // flowplan#1158.
      FPShotCase(id: "cockpit", kind: "cockpit", families: [.systemSmall, .systemMedium, .systemLarge, .systemExtraLarge], data: cockpit()),
      FPShotCase(id: "cockpit-problem", kind: "cockpit", families: [.systemSmall, .systemMedium, .systemLarge], data: cockpit("problem")),
      cockpitAllCase,
      FPShotCase(id: "cockpit-admin-only", kind: "cockpit", families: [.systemSmall], data: [:], state: .adminOnly),
      FPShotCase(id: "chat", kind: "chat", families: [.systemSmall, .systemMedium, .systemLarge], data: chat),
      FPShotCase(id: "chat-empty", kind: "chat", families: [.systemSmall, .systemMedium], data: ["title": "Chat", "unread": 0, "items": [Any]()]),
      FPShotCase(id: "call", kind: "call", families: [.systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline], data: call),
      FPShotCase(id: "call-room", kind: "call", families: [.systemSmall, .systemMedium], data: callRoom),
      FPShotCase(id: "call-none", kind: "call", families: [.systemMedium, .accessoryRectangular], data: ["title": "Nächster Anruf", "next": NSNull(), "after": NSNull()]),
      FPShotCase(id: "onthisday", kind: "onthisday", families: [.systemMedium, .systemLarge], data: onThisDay),
      FPShotCase(id: "onthisday-empty", kind: "onthisday", families: [.systemMedium], data: ["title": "An diesem Tag", "date": day(0), "items": [Any]()]),
      FPShotCase(id: "progress", kind: "progress", families: [.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline], data: progress),
      // The old ones (still on screens): drawn like the widget they were merged into.
      FPShotCase(id: "old-counter", kind: "counter", families: [.systemSmall, .systemMedium, .systemLarge, .accessoryCircular, .accessoryRectangular], data: counter),
      FPShotCase(id: "old-reading", kind: "reading", families: [.systemSmall, .systemMedium, .systemLarge], data: reading),
      FPShotCase(id: "old-event", kind: "event", families: [.systemSmall, .systemMedium, .systemLarge, .accessoryRectangular, .accessoryInline], data: events),
      // Closed states, once.
      FPShotCase(id: "state-signed-out", kind: "tasks", families: [.systemSmall, .systemMedium], data: [:], state: .signedOut),
      FPShotCase(id: "state-offline", kind: "calendar", families: [.systemSmall, .systemMedium], data: [:], state: .offline),
    ]
  }

  /// The entry FPProvider would build from this answer.
  static func entry(_ shot: FPShotCase) -> FPEntry {
    var entry = FPEntry(date: now, kind: shot.kind, state: shot.state, data: FPJSON(shot.state == .data ? shot.data : nil), settings: shot.settings)
    if shot.state == .data {
      entry.fetched = now.addingTimeInterval(-4 * 60)
      entry.request = shot.request
      for (kind, data) in shot.extras { entry.extras[kind] = FPJSON(data) }
    }
    return entry
  }

  /// A second instance (another profile): its own colour and the profile badge.
  static let secondPalette = FPPalette(light: Color(red: 0.06, green: 0.46, blue: 0.43), dark: Color(red: 0.37, green: 0.92, blue: 0.83), system: false)
  static let secondBadge = FPBadge(name: "Sportverein", light: Color(red: 0.06, green: 0.46, blue: 0.43), dark: Color(red: 0.37, green: 0.92, blue: 0.83))
}
