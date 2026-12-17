import SwiftUI
import WidgetKit

// The widgets of flowplan#1158: the administrators' cockpit (one instance or
// all of them), unread chats, the next call, on this day in earlier years
// and today's progress with the streak. The answers are read as Android
// reads them (src/widgets/present.ts: cockpitOf, cockpitAllOf …), defensively:
// an older or newer instance may send less. SuiteViews.swift has the
// building blocks (header, card, footer, grid).

/// The status palette's tones ("late", "warn", "good"; "" for none).
enum FPTone {
  static func of(state: String) -> String {
    state == "problem" ? "late" : state == "notice" ? "warn" : state == "ok" ? "good" : ""
  }

  static func color(_ tone: String) -> Color? {
    switch tone {
    case "late": return FPStyle.late
    case "warn": return FPStyle.warn
    case "good": return FPStyle.good
    default: return nil
    }
  }

  /// The traffic light's words.
  static func label(_ tone: String) -> String {
    switch tone {
    case "late": return L("Problem")
    case "warn": return L("Needs attention")
    case "good": return L("All fine")
    default: return "–"
    }
  }

  static let rank: [String: Int] = ["late": 0, "warn": 1, "": 2, "good": 3]
}

// MARK: - Instance cockpit (administrators)

/// One number of the cockpit: its value over what it is.
struct FPTile {
  let id: String
  let label: String
  let value: String
  var tone: String = ""
}

struct FPIssue {
  let text: String
  let tone: String
}

struct FPTileGroup {
  let title: String
  let tiles: [FPTile]
}

/// The cockpit's answer: { state, problems, notices, metrics, activeNow,
/// signinsToday, requestsPerMinute, errorRate, series, disk, backup, quota,
/// version, update, mail, push, ai, security, server, restarts }.
struct FPCockpit {
  let light: String
  let issues: [FPIssue]
  let active: FPTile
  // Active now, error rate, free disk, last backup; then sign-ins today,
  // requests/min, version, mail and push.
  let tiles: [FPTile]
  // AI, security and the server (the iPad's widest size).
  let extra: [FPTileGroup]
  // Requests per hour, the last 24 hours (empty: nothing counted).
  let series: [Double]

  var lightLabel: String { FPTone.label(light) }
  var issue: String { issues.first?.text ?? "" }
  var more: String { issues.count > 1 ? FPFormat.count("+%d more", issues.count - 1) : "" }

  private static func number(_ value: FPJSON) -> String {
    guard let number = value.double else { return "–" }
    return number.formatted(.number.precision(.fractionLength(0)))
  }

  private static func percent(_ share: Double?) -> String {
    guard let share else { return "–" }
    return share.formatted(.percent.precision(.fractionLength(share > 0 && share < 0.1 ? 0...1 : 0...0)))
  }

  /// A share the instance sends as 0–1 or as a percentage.
  static func share(_ value: FPJSON) -> Double? {
    guard let number = value.double else { return nil }
    return min(1, max(0, number > 1 ? number / 100 : number))
  }

  /// One line for a problem or notice code – the words of the instance's
  /// state; unknown codes of newer instances get a general word.
  static func text(_ code: String, problem: Bool, _ data: FPJSON) -> String {
    switch code {
    case "workers": return L("Workers failing")
    case "alerts": return L("Alert active")
    case "backup": return L("Backup failed")
    case "s3": return L("S3 reports errors")
    case "key": return L("Encryption key not readable")
    case "mail": return L("E-mails given up")
    case "export": return L("Export failed")
    case "ldap": return L("LDAP sync failed")
    case "restore": return L("Restore waits for a restart")
    case "quota":
      let count: Int = data["quota"]["nearlyFull"].int ?? 0
      return count == 1 ? L("1 workspace nearly full") : count > 1 ? FPFormat.count("%d workspaces nearly full", count) : L("Workspaces nearly full")
    case "backupOff": return L("Scheduled backup off")
    case "mailOff": return L("No mail server set up")
    case "domains": return L("Domain not confirmed")
    case "maintenance": return L("Maintenance planned or running")
    default: return problem ? L("Problem") : L("Notice")
    }
  }

  /// The problems first, then the notices.
  static func issues(_ data: FPJSON) -> [FPIssue] {
    let problems: [FPIssue] = data["problems"].array.compactMap(\.string).map { FPIssue(text: text($0, problem: true, data), tone: "late") }
    let notices: [FPIssue] = data["notices"].array.compactMap(\.string).map { FPIssue(text: text($0, problem: false, data), tone: "warn") }
    return problems + notices
  }

  init(_ data: FPJSON, now: Date) {
    light = FPTone.of(state: data["state"].text)
    issues = Self.issues(data)
    let metrics: Bool = data["metrics"].raw == nil || data["metrics"].bool

    let rate: Double? = metrics ? data["errorRate"].double : nil
    var rateTone = ""
    if let rate { rateTone = rate >= 0.05 ? "late" : rate >= 0.01 ? "warn" : "" }
    var free: Double? = nil
    if let total = data["disk"]["total"].double, total > 0, let used = data["disk"]["used"].double {
      free = min(1, max(0, (total - used) / total))
    }
    var freeTone = ""
    if let free { freeTone = free < 0.05 ? "late" : free < 0.15 ? "warn" : "" }

    let backup = data["backup"]
    let backupTile: FPTile
    if backup["enabled"].raw != nil && !backup["enabled"].bool {
      backupTile = FPTile(id: "backup", label: L("Backup"), value: L("Off"), tone: "warn")
    } else if backup["failed"].bool {
      backupTile = FPTile(id: "backup", label: L("Backup"), value: L("Failed"), tone: "late")
    } else if let at = backup["lastAt"].date {
      let age: TimeInterval = now.timeIntervalSince(at)
      backupTile = FPTile(id: "backup", label: L("Backup"), value: at.formatted(.relative(presentation: .numeric, unitsStyle: .abbreviated)),
                          tone: age > 2 * 86_400 ? "late" : age > 86_400 + 3600 ? "warn" : "good")
    } else {
      backupTile = FPTile(id: "backup", label: L("Backup"), value: L("No backup yet"), tone: "late")
    }

    let version: String = data["version"].text
    let update: String = data["update"].text
    let shownVersion: String = version.isEmpty ? "–" : version
    let versionTile = FPTile(id: "version", label: L("Version"), value: update.isEmpty ? shownVersion : shownVersion + " → " + update, tone: update.isEmpty ? "" : "warn")

    let mail = data["mail"]
    let failedMail: Int = mail["failed"].int ?? 0
    let queued: Int = mail["pending"].int ?? 0
    let push: String = data["push"].text
    let mailTile: FPTile
    if failedMail > 0 {
      mailTile = FPTile(id: "mail", label: L("Mail · Push"), value: FPFormat.count("%d failed", failedMail), tone: "late")
    } else if push == "problem" {
      mailTile = FPTile(id: "mail", label: L("Mail · Push"), value: L("Push failing"), tone: "late")
    } else if queued > 0 {
      mailTile = FPTile(id: "mail", label: L("Mail · Push"), value: FPFormat.count("%d queued", queued))
    } else if mail.isNull && push != "ok" {
      mailTile = FPTile(id: "mail", label: L("Mail · Push"), value: "–")
    } else {
      mailTile = FPTile(id: "mail", label: L("Mail · Push"), value: L("OK"), tone: "good")
    }

    active = FPTile(id: "active", label: L("Active now"), value: metrics ? Self.number(data["activeNow"]) : "–")
    tiles = [
      active,
      FPTile(id: "errors", label: L("Error rate"), value: Self.percent(rate), tone: rateTone),
      FPTile(id: "disk", label: L("Disk free"), value: Self.percent(free), tone: freeTone),
      backupTile,
      FPTile(id: "signins", label: L("Sign-ins"), value: metrics ? Self.number(data["signinsToday"]) : "–"),
      FPTile(id: "requests", label: L("Requests/min"), value: metrics ? Self.number(data["requestsPerMinute"]) : "–"),
      versionTile,
      mailTile,
    ]

    let ai = data["ai"]
    let budget: Double? = Self.share(ai["budgetShare"])
    var budgetTone = ""
    if let budget { budgetTone = budget >= 1 ? "late" : budget >= 0.8 ? "warn" : "" }
    let tokens: String = ai["tokensToday"].double.map { $0.formatted(.number.notation(.compactName)) } ?? "–"
    let security = data["security"]
    let cpu: Double? = Self.share(data["server"]["cpu"])
    let memory: Double? = Self.share(data["server"]["memory"])
    func load(_ share: Double?) -> String {
      guard let share else { return "" }
      return share >= 0.9 ? "late" : share >= 0.75 ? "warn" : ""
    }
    let crashes: Int = data["restarts"]["crashes"].int ?? 0
    extra = [
      FPTileGroup(title: L("AI"), tiles: [
        FPTile(id: "aiTokens", label: L("AI tokens today"), value: tokens),
        FPTile(id: "aiBudget", label: L("AI budget used"), value: Self.percent(budget), tone: budgetTone),
      ]),
      FPTileGroup(title: L("Security"), tiles: [
        FPTile(id: "failedSignins", label: L("Failed sign-ins"), value: Self.number(security["failedSignins"])),
        FPTile(id: "incidents", label: L("Open incidents"), value: Self.number(security["openIncidents"]), tone: (security["openIncidents"].int ?? 0) > 0 ? "late" : ""),
        FPTile(id: "reports", label: L("Reports"), value: Self.number(security["reports"]), tone: (security["reports"].int ?? 0) > 0 ? "warn" : ""),
      ]),
      FPTileGroup(title: L("Server"), tiles: [
        FPTile(id: "cpu", label: L("CPU"), value: Self.percent(cpu), tone: load(cpu)),
        FPTile(id: "memory", label: L("Memory"), value: Self.percent(memory), tone: load(memory)),
        FPTile(id: "crashes", label: L("Crashes"), value: Self.number(data["restarts"]["crashes"]), tone: crashes > 0 ? "warn" : ""),
      ]),
    ]

    let values: [Double] = data["series"].array.map { $0.double ?? 0 }.suffix(24).map { $0 }
    series = metrics && values.contains(where: { $0 > 0 }) ? values : []
  }
}

/// One tile: the value (in the status palette's colour where it needs
/// attention) over its label, on a quiet fill.
@available(iOS 17.0, *)
struct FPTileView: View {
  let tile: FPTile

  var body: some View {
    let tone: Color? = tile.tone == "late" || tile.tone == "warn" ? FPTone.color(tile.tone) : nil
    VStack(alignment: .leading, spacing: 0) {
      Text(tile.value)
        .font(.system(.subheadline, design: .rounded, weight: .bold))
        .monospacedDigit()
        .foregroundStyle(tone.map { AnyShapeStyle($0) } ?? AnyShapeStyle(.primary))
        .lineLimit(1)
        .minimumScaleFactor(0.6)
      Text(tile.label)
        .font(.caption2)
        .foregroundStyle(.secondary)
        .lineLimit(1)
        .minimumScaleFactor(0.65)
    }
    .padding(.horizontal, 8)
    .padding(.vertical, 5)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(.fill.quaternary, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    .accessibilityElement(children: .combine)
  }
}

@available(iOS 17.0, *)
struct FPTileRow: View {
  let tiles: [FPTile]

  var body: some View {
    HStack(spacing: 6) {
      ForEach(tiles, id: \.id) { tile in FPTileView(tile: tile) }
    }
  }
}

/// The traffic light: a dot in the status palette (grey: unknown).
@available(iOS 17.0, *)
struct FPLight: View {
  let tone: String
  var size: CGFloat = 10

  var body: some View {
    Circle()
      .fill(FPTone.color(tone) ?? Color.secondary)
      .frame(width: size, height: size)
      .accessibilityHidden(true)
  }
}

@available(iOS 17.0, *)
struct FPCockpitView: View {
  let entry: FPEntry
  @FPFamily private var family

  /// The traffic light and the most important problem (or "All fine").
  private func lightLine(_ cockpit: FPCockpit, font: Font, lines: Int, dot: CGFloat = 10) -> some View {
    HStack(spacing: 6) {
      FPLight(tone: cockpit.light, size: dot)
      Text(cockpit.issue.isEmpty ? cockpit.lightLabel : cockpit.issue)
        .font(font)
        .foregroundStyle(cockpit.issue.isEmpty ? AnyShapeStyle(.primary) : AnyShapeStyle(FPTone.color(cockpit.light) ?? Color.primary))
        .lineLimit(lines)
        .minimumScaleFactor(0.8)
    }
    .accessibilityElement(children: .combine)
  }

  /// Large: two rows of tiles, the requests of the last 24 hours and the
  /// open problems, as many as fit.
  @ViewBuilder private func large(_ cockpit: FPCockpit, height: CGFloat) -> some View {
    let chart: CGFloat = cockpit.series.count > 1 ? 56 : 0
    let room: CGFloat = height - 18 - 2 * (41 + 6) - chart - 6
    let shown: Int = max(0, min(cockpit.issues.count, Int(room / 18)))
    VStack(alignment: .leading, spacing: 6) {
      lightLine(cockpit, font: .subheadline.weight(.semibold), lines: 1)
      FPTileRow(tiles: Array(cockpit.tiles.prefix(4)))
      FPTileRow(tiles: Array(cockpit.tiles.dropFirst(4).prefix(4)))
      if cockpit.series.count > 1 {
        VStack(alignment: .leading, spacing: 2) {
          FPTrendChart(values: cockpit.series, estimated: 0).frame(maxWidth: .infinity, minHeight: 30, maxHeight: 38)
          Text(L("Requests per hour, last 24 hours")).font(.caption2).foregroundStyle(.tertiary).lineLimit(1)
        }
      }
      if shown > 0 {
        VStack(alignment: .leading, spacing: 2) {
          ForEach(0..<shown, id: \.self) { index in
            HStack(spacing: 6) {
              FPLight(tone: cockpit.issues[index].tone, size: 6)
              Text(cockpit.issues[index].text).font(.caption).lineLimit(1)
            }
            .frame(height: 16)
          }
        }
      }
      Spacer(minLength: 0)
    }
  }

  var body: some View {
    if !entry.data["instances"].isNull {
      FPCockpitAllView(entry: entry)
    } else {
      let cockpit = FPCockpit(entry.data, now: entry.date)
      let title: String = entry.data["title"].string ?? L("Instance cockpit")
      switch family {
      case .systemSmall:
        // The light and the main problem (or "All fine"), who is active now.
        VStack(alignment: .leading, spacing: 3) {
          FPHeader(icon: "gauge.medium", title: title)
          Spacer(minLength: 0)
          lightLine(cockpit, font: .subheadline.weight(.semibold), lines: 2, dot: 12)
          FPBigNumber(value: cockpit.active.value, size: 28)
          Text(cockpit.active.label).font(.caption).foregroundStyle(.secondary).lineLimit(1)
        }
      case .systemMedium:
        FPCard(FPHeader(icon: "gauge.medium", title: title, trailing: [cockpit.lightLabel, cockpit.more].filter { !$0.isEmpty }.joined(separator: " · "))) { _ in
          VStack(alignment: .leading, spacing: 6) {
            lightLine(cockpit, font: .subheadline.weight(.semibold), lines: 1)
            Spacer(minLength: 0)
            FPTileRow(tiles: Array(cockpit.tiles.prefix(4)))
          }
        }
      case .systemExtraLarge:
        // The iPad's widest: the large layout and AI, security and server.
        FPCard(FPHeader(icon: "gauge.medium", title: title, trailing: [cockpit.lightLabel, cockpit.more].filter { !$0.isEmpty }.joined(separator: " · "))) { height in
          HStack(alignment: .top, spacing: 16) {
            large(cockpit, height: height)
              .frame(maxWidth: .infinity, alignment: .topLeading)
            VStack(alignment: .leading, spacing: 6) {
              ForEach(cockpit.extra, id: \.title) { group in
                FPGroupHeading(title: group.title)
                FPTileRow(tiles: group.tiles)
              }
              Spacer(minLength: 0)
            }
            .frame(width: 290, alignment: .topLeading)
          }
        }
      default:
        FPCard(FPHeader(icon: "gauge.medium", title: title, trailing: [cockpit.lightLabel, cockpit.more].filter { !$0.isEmpty }.joined(separator: " · "))) { height in
          large(cockpit, height: height)
        }
      }
    }
  }
}

/// "All instances": one row per signed-in profile where the account
/// administers the instance – the light, the profile's name and the main
/// problem; the ones that need attention first. Each row opens that
/// instance's monitoring page in its profile.
@available(iOS 17.0, *)
struct FPCockpitAllView: View {
  let entry: FPEntry
  @FPFamily private var family
  @Environment(\.colorScheme) private var scheme

  private struct Row {
    let profile: String
    let name: String
    let dot: Color
    let light: String
    let issue: String
    let url: URL
  }

  private var rows: [Row] {
    let all: [Row] = entry.data["instances"].array.map { item in
      let data = item["data"]
      let profile: String = item["profile"].text
      let page: URL = FPLink.with(FPLink.page(data["url"].string ?? "/#admin/monitoring"), profile: profile.isEmpty ? nil : profile)
      let dot: Color = FPPalette.hex(scheme == .dark ? item["colorDark"].string : item["color"].string) ?? Color.secondary
      let name: String = item["name"].text.isEmpty ? L("Instance cockpit") : item["name"].text
      guard item["reachable"].bool else {
        let status: Int = item["status"].int ?? 0
        let text: String = status > 0 ? FPFormat.count("The server answered with an error (HTTP %d)", status) : L("Can’t be reached right now")
        return Row(profile: profile, name: name, dot: dot, light: "", issue: text, url: page)
      }
      let light: String = FPTone.of(state: data["state"].text)
      let issue: String = FPCockpit.issues(data).first?.text ?? FPTone.label(light)
      return Row(profile: profile, name: name, dot: dot, light: light, issue: issue, url: page)
    }
    return all.enumerated().sorted { a, b in
      let left: Int = FPTone.rank[a.element.light] ?? 2
      let right: Int = FPTone.rank[b.element.light] ?? 2
      return left == right ? a.offset < b.offset : left < right
    }.map(\.element)
  }

  var body: some View {
    let rows: [Row] = self.rows
    let attention: Int = rows.filter { $0.light == "late" || $0.light == "warn" }.count
    let headline: String = attention > 0 ? FPFormat.count("Attention needed: %d", attention) : L("All fine")
    let title: String = L("Instance cockpit")
    if family == .systemSmall {
      VStack(alignment: .leading, spacing: FPGrid.section) {
        FPHeader(icon: "gauge.medium", title: title)
        VStack(alignment: .leading, spacing: FPGrid.gap) {
          ForEach(Array(rows.prefix(4).enumerated()), id: \.offset) { _, row in
            HStack(spacing: 6) {
              FPLight(tone: row.light, size: 10)
              Text(row.name).font(.subheadline.weight(.semibold)).lineLimit(1)
            }
            .frame(height: FPGrid.row)
            .accessibilityElement(children: .combine)
            .accessibilityLabel(row.name + ": " + row.issue)
          }
        }
        Spacer(minLength: 0)
      }
    } else {
      FPCard(FPHeader(icon: "gauge.medium", title: title, trailing: headline)) { height in
        let most: Int = min(family.isLarge ? 6 : 3, FPGrid.rows(height, row: FPGrid.tallRow))
        VStack(alignment: .leading, spacing: FPGrid.gap) {
          ForEach(Array(rows.prefix(most).enumerated()), id: \.offset) { _, row in
            FPLinkView(url: row.url) {
              HStack(spacing: 8) {
                FPLight(tone: row.light, size: 10)
                VStack(alignment: .leading, spacing: 0) {
                  HStack(spacing: 5) {
                    Text(row.name).font(.subheadline.weight(.semibold)).lineLimit(1)
                    Circle().fill(row.dot).frame(width: 6, height: 6).accessibilityHidden(true)
                  }
                  Text(row.issue)
                    .font(.caption2)
                    .foregroundStyle(row.light == "late" ? AnyShapeStyle(FPStyle.late) : AnyShapeStyle(.secondary))
                    .lineLimit(1)
                }
                Spacer(minLength: 0)
              }
              .frame(height: FPGrid.tallRow)
            }
            .accessibilityElement(children: .combine)
          }
        }
      }
    }
  }
}

// MARK: - Chat

/// Unread conversations: small the count and who wrote last; larger one row
/// each with sender and preview – an end-to-end encrypted message shows a
/// lock and no text.
@available(iOS 17.0, *)
struct FPChatView: View {
  let entry: FPEntry
  @FPFamily private var family
  @Environment(\.colorScheme) private var scheme
  @Environment(\.fpPalette) private var palette

  private var items: [FPJSON] { Array(entry.data["items"].array.prefix(entry.settings.max)) }
  private var unread: Int { entry.data["unread"].int ?? entry.data["items"].array.filter { $0["unread"].raw == nil || $0["unread"].bool }.count }

  private static func encrypted(_ item: FPJSON) -> Bool { item["preview"].isNull || item["encrypted"].bool }

  /// "Ada: text"; in a direct conversation only the text; encrypted only
  /// the sender.
  private static func line(_ item: FPJSON) -> String {
    let title: String = item["title"].text
    let sender: String = item["sender"].text
    let direct: Bool = sender.isEmpty || sender == title
    if encrypted(item) { return direct ? "" : sender }
    let preview: String = item["preview"].text.split(whereSeparator: \.isNewline).joined(separator: " ")
    return direct ? preview : sender + ": " + preview
  }

  private func when(_ item: FPJSON) -> String {
    guard let at = item["at"].date else { return "" }
    return Calendar.current.isDate(at, inSameDayAs: entry.date) ? FPClock.time(at, hours24: entry.hours24) : at.formatted(.dateTime.day().month(.abbreviated))
  }

  private func row(_ item: FPJSON) -> some View {
    let isUnread: Bool = item["unread"].raw == nil || item["unread"].bool
    let line: String = Self.line(item)
    return FPLinkView(url: FPLink.page(item["url"].string ?? "/#chat")) {
      HStack(spacing: 6) {
        Circle()
          .fill(isUnread ? AnyShapeStyle(palette.accent(scheme)) : AnyShapeStyle(Color.clear))
          .frame(width: 6, height: 6)
          .widgetAccentable()
        VStack(alignment: .leading, spacing: 0) {
          HStack(spacing: 4) {
            Text(item["title"].text).font(.subheadline.weight(isUnread ? .semibold : .regular)).lineLimit(1)
            Spacer(minLength: 2)
            Text(when(item)).font(.caption2).foregroundStyle(.secondary).monospacedDigit().lineLimit(1)
          }
          HStack(spacing: 3) {
            if Self.encrypted(item) {
              Image(systemName: "lock.fill").font(.caption2).foregroundStyle(.secondary).accessibilityLabel(L("Encrypted message"))
            }
            if !line.isEmpty { Text(line).font(.caption2).foregroundStyle(.secondary).lineLimit(1) }
          }
        }
      }
      .frame(height: FPGrid.tallRow)
    }
    .accessibilityElement(children: .combine)
  }

  var body: some View {
    let title: String = entry.data["title"].string ?? L("Chat")
    if family == .systemSmall {
      if let latest = items.first {
        let sender: String = latest["sender"].text.isEmpty ? latest["title"].text : latest["sender"].text
        VStack(alignment: .leading, spacing: 2) {
          FPHeader(icon: "bubble.left.and.bubble.right", title: title)
          Spacer(minLength: 0)
          FPBigNumber(value: String(unread), size: 36)
          Text(sender).font(.subheadline.weight(.semibold)).lineLimit(1)
          if sender != latest["title"].text {
            Text(latest["title"].text).font(.caption).foregroundStyle(.secondary).lineLimit(1)
          }
        }
        .accessibilityElement(children: .combine)
      } else {
        FPCard(FPHeader(icon: "bubble.left.and.bubble.right", title: title)) { _ in
          FPEmpty(icon: "bubble.left.and.bubble.right", text: L("No unread messages"))
        }
      }
    } else {
      FPCard(FPHeader(icon: "bubble.left.and.bubble.right", title: title, trailing: unread > 0 ? FPFormat.count("%d unread", unread) : "")) { height in
        if items.isEmpty {
          FPEmpty(icon: "bubble.left.and.bubble.right", text: L("No unread messages"))
        } else {
          VStack(alignment: .leading, spacing: FPGrid.gap) {
            ForEach(0..<min(items.count, FPGrid.rows(height, row: FPGrid.tallRow)), id: \.self) { index in
              row(items[index])
            }
          }
        }
      }
    }
  }
}

// MARK: - Next call

/// The next call with its countdown and "Join" – its video address, or its
/// page in the app – and the one after it.
@available(iOS 17.0, *)
struct FPCallView: View {
  let entry: FPEntry
  @FPFamily private var family
  @Environment(\.fpProfile) private var profile

  /// The next call as an appointment (FPEvent: countdown, "14:00–15:00").
  private var next: FPEvent? {
    let item = entry.data["next"]
    guard let start = item["start"].date else { return nil }
    let end: Date = item["end"].date ?? start
    guard end >= entry.date.addingTimeInterval(-60) else { return nil }
    return FPEvent(title: item["title"].text, start: start, end: end, allDay: false, location: "", calendar: "", join: FPExternal.join(item["joinUrl"].string), url: item["url"].string)
  }

  /// "Then: Retro · 15:00".
  private var after: String {
    let item = entry.data["after"]
    guard let start = item["start"].date else { return "" }
    return String(format: L("Then: %@"), item["title"].text + " · " + FPWhen.moment(start, now: entry.date, hours24: entry.hours24))
  }

  @ViewBuilder private func join(_ event: FPEvent, small: Bool) -> some View {
    if let external = event.join {
      FPJoinButton(url: external, compact: small, inSmall: small)
    } else if !small {
      // No video address: "Join" opens the call's page in the app.
      FPJoinButton(url: FPLink.with(FPLink.page(event.url), profile: profile))
    }
  }

  var body: some View {
    let title: String = entry.data["title"].string ?? L("Next call")
    if let next {
      switch family {
      case .accessoryInline:
        if next.running(at: entry.date) {
          Label(L("Now") + " · " + next.title, systemImage: "video")
        } else {
          Text(FPClock.time(next.start, hours24: entry.hours24) + " " + next.title)
        }
      case .accessoryRectangular:
        VStack(alignment: .leading, spacing: 1) {
          FPCountdown(event: next, now: entry.date, font: .caption)
          Text(next.title).font(.headline).lineLimit(1).widgetAccentable()
          Text(next.when(entry.hours24)).font(.caption2).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      case .systemSmall:
        VStack(alignment: .leading, spacing: 3) {
          FPHeader(icon: "video", title: title)
          Spacer(minLength: 0)
          FPCountdown(event: next, now: entry.date, font: .title3.weight(.bold))
          Text(next.title).font(.headline).lineLimit(2).minimumScaleFactor(0.85)
          Text(next.when(entry.hours24)).font(.caption).foregroundStyle(.secondary).lineLimit(1)
          join(next, small: true).padding(.top, 2)
        }
      default:
        FPCard(FPHeader(icon: "video", title: title)) { _ in
          VStack(alignment: .leading, spacing: FPGrid.section) {
            HStack(alignment: .top, spacing: 10) {
              VStack(alignment: .leading, spacing: 3) {
                FPCountdown(event: next, now: entry.date, font: .subheadline.weight(.bold))
                FPLinkView(url: FPLink.page(next.url)) {
                  Text(next.title).font(.headline).lineLimit(2)
                }
                Text(next.when(entry.hours24)).font(.caption).foregroundStyle(.secondary).lineLimit(1)
              }
              Spacer(minLength: 4)
              join(next, small: false)
            }
            Spacer(minLength: 0)
            if !after.isEmpty {
              Text(after).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
          }
        }
      }
    } else {
      switch family {
      case .accessoryInline:
        Label(L("No calls coming up"), systemImage: "video")
      case .accessoryRectangular:
        VStack(alignment: .leading, spacing: 1) {
          Text(title).font(.caption).lineLimit(1)
          Text(L("No calls coming up")).font(.headline).lineLimit(2)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      default:
        FPCard(FPHeader(icon: "video", title: title)) { _ in
          VStack(alignment: .leading, spacing: 4) {
            FPEmpty(icon: "video", text: L("No calls coming up"))
            if !after.isEmpty && family != .systemSmall {
              Text(after).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
          }
        }
      }
    }
  }
}

// MARK: - On this day

/// What was written on this day 1, 2, 5 … years ago, under "1 year ago",
/// "2 years ago" – as many as fit.
@available(iOS 17.0, *)
struct FPOnThisDayView: View {
  let entry: FPEntry
  @Environment(\.colorScheme) private var scheme
  @Environment(\.fpPalette) private var palette

  private struct Item {
    let years: Int
    let data: FPJSON
  }

  /// The items, the most recent years first.
  private var items: [Item] {
    entry.data["items"].array.compactMap { item -> Item? in
      guard let years = item["yearsAgo"].int, years >= 1 else { return nil }
      return Item(years: years, data: item)
    }
    .enumerated()
    .sorted { a, b in a.element.years == b.element.years ? a.offset < b.offset : a.element.years < b.element.years }
    .map(\.element)
  }

  static func heading(_ years: Int) -> String {
    years == 1 ? L("1 year ago") : FPFormat.count("%d years ago", years)
  }

  private func row(_ item: FPJSON) -> some View {
    let excerpt: String = item["excerpt"].text.split(whereSeparator: \.isNewline).joined(separator: " ")
    return FPLinkView(url: FPLink.page(item["url"].string)) {
      HStack(spacing: 8) {
        Image(systemName: item["kind"].string == "journal" ? "book.closed" : "doc.text")
          .font(.caption)
          .foregroundStyle(palette.accent(scheme))
          .widgetAccentable()
          .frame(width: 16)
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 0) {
          Text(item["title"].string.flatMap { $0.isEmpty ? nil : $0 } ?? L("Untitled")).font(.subheadline).lineLimit(1)
          if !excerpt.isEmpty { Text(excerpt).font(.caption2).foregroundStyle(.secondary).lineLimit(1) }
        }
        Spacer(minLength: 0)
      }
      .frame(height: FPGrid.tallRow)
    }
    .accessibilityElement(children: .combine)
  }

  var body: some View {
    let title: String = entry.data["title"].string ?? L("On this day")
    let date: String = FPFormat.day(entry.data["date"].string).map { $0.formatted(.dateTime.day().month(.wide)) } ?? ""
    FPCard(FPHeader(icon: "clock.arrow.circlepath", title: title, trailing: date)) { height in
      let items: [Item] = self.items
      if items.isEmpty {
        FPEmpty(icon: "sparkles", text: L("Nothing from this day yet – what you write today shows up here next year."))
      } else {
        let shown: Int = FPGrid.fit(items.map(\.years), height: height, row: FPGrid.tallRow, headings: true)
        VStack(alignment: .leading, spacing: FPGrid.gap) {
          ForEach(0..<max(1, shown), id: \.self) { index in
            if index == 0 || items[index - 1].years != items[index].years {
              FPGroupHeading(title: Self.heading(items[index].years))
            }
            row(items[index].data)
          }
        }
      }
    }
  }
}

// MARK: - Progress

/// A ring from 0 to 1 in the accent, starting at the top.
@available(iOS 17.0, *)
struct FPRing<Content: View>: View {
  let share: Double
  var lineWidth: CGFloat = 8
  let label: () -> Content
  @Environment(\.colorScheme) private var scheme
  @Environment(\.fpPalette) private var palette

  var body: some View {
    ZStack {
      Circle().stroke(.fill.tertiary, lineWidth: lineWidth)
      Circle()
        .trim(from: 0, to: min(1, max(0, share)))
        .stroke(palette.accent(scheme), style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
        .rotationEffect(.degrees(-90))
        .widgetAccentable()
      label()
    }
    .accessibilityElement(children: .combine)
  }
}

/// What is done of what was planned today, as a ring, and the streak with
/// its flame.
@available(iOS 17.0, *)
struct FPProgressView: View {
  let entry: FPEntry
  @FPFamily private var family

  private var done: Int { max(0, entry.data["done"].int ?? 0) }
  private var planned: Int { max(0, entry.data["planned"].int ?? 0) }
  private var streak: Int { max(0, entry.data["streak"].int ?? 0) }
  private var best: Int { max(0, entry.data["best"].int ?? 0) }
  private var share: Double { planned > 0 ? min(1, Double(done) / Double(planned)) : done > 0 ? 1 : 0 }
  private var value: String { "\(done)/\(planned)" }
  private var label: String { planned > 0 || done > 0 ? L("done today") : L("Nothing planned today") }
  private var streakText: String { FPFormat.count("%d-day streak", streak) }

  @ViewBuilder private var flame: some View {
    if streak > 0 {
      HStack(spacing: 3) {
        Image(systemName: "flame.fill").foregroundStyle(FPStyle.warn).accessibilityHidden(true)
        Text(streakText).foregroundStyle(.primary)
      }
      .font(.caption.weight(.semibold))
      .lineLimit(1)
      .minimumScaleFactor(0.8)
    }
  }

  var body: some View {
    let title: String = entry.data["title"].string ?? L("Progress")
    switch family {
    case .accessoryInline:
      let text: String = streak > 0 ? value + " · " + streakText : value + " " + label
      Label(text, systemImage: streak > 0 ? "flame.fill" : "target")
    case .accessoryCircular:
      Gauge(value: share) {
        Image(systemName: "target")
      } currentValueLabel: {
        Text(verbatim: value).monospacedDigit()
      }
      .gaugeStyle(.accessoryCircularCapacity)
      .widgetAccentable()
      .accessibilityLabel(value + " " + label)
    case .accessoryRectangular:
      VStack(alignment: .leading, spacing: 1) {
        Label(title, systemImage: "target").font(.caption).lineLimit(1)
        Text(verbatim: value + " " + label).font(.headline).lineLimit(1).minimumScaleFactor(0.7).widgetAccentable()
        if streak > 0 {
          Label(streakText, systemImage: "flame.fill").font(.caption2).lineLimit(1)
        } else {
          ProgressView(value: share).widgetAccentable()
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    case .systemSmall:
      VStack(alignment: .leading, spacing: 4) {
        FPHeader(icon: "target", title: title)
        Spacer(minLength: 0)
        HStack(spacing: 10) {
          FPRing(share: share, lineWidth: 7) {
            Text(verbatim: value).font(.system(.callout, design: .rounded, weight: .bold)).monospacedDigit().minimumScaleFactor(0.6).lineLimit(1).padding(6)
          }
          .frame(width: 60, height: 60)
          Text(label).font(.caption).foregroundStyle(.secondary).lineLimit(3).minimumScaleFactor(0.85)
        }
        flame
      }
    default:
      FPCard(FPHeader(icon: "target", title: title, trailing: best > 0 ? FPFormat.count("Best: %d days", best) : "")) { height in
        HStack(spacing: 16) {
          FPRing(share: share, lineWidth: 9) {
            Text(verbatim: value).font(.system(.title3, design: .rounded, weight: .bold)).monospacedDigit().minimumScaleFactor(0.6).lineLimit(1).padding(8)
          }
          .frame(width: min(84, height), height: min(84, height))
          VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.subheadline.weight(.medium)).foregroundStyle(.secondary).lineLimit(2)
            flame
          }
          Spacer(minLength: 0)
        }
        .frame(maxHeight: .infinity)
      }
    }
  }
}
