import Charts
import SwiftUI
import WidgetKit

// The other widgets: "My day", "Pages" (favorites, recently opened, one
// page), "Key figure" (a database's or a dashboard's number with its trend),
// a deadline's countdown and the next appointment (now the small size of
// "Today"; the old widget of its own stays for the screens it is on).
// SuiteViews.swift has the building blocks. Countdowns are live Texts
// (style .relative): the system keeps them current between refreshes.

enum FPExternal {
  /// A video call's address from the instance ("Join"): https only, no
  /// credentials – the instance names known meeting hosts only.
  static func join(_ value: String?) -> URL? {
    guard let value, value.count <= 2000, let url = URL(string: value), url.scheme == "https",
          url.user == nil, url.password == nil, let host = url.host, host.contains(".") else { return nil }
    return url
  }
}

/// One appointment of a next-appointment answer.
struct FPEvent {
  let title: String
  let start: Date
  let end: Date
  let allDay: Bool
  let location: String
  let calendar: String
  let join: URL?
  let url: String?

  static func list(_ data: FPJSON?, showJoin: Bool = true, now: Date = Date()) -> [FPEvent] {
    guard let data else { return [] }
    return data["items"].array.compactMap { item -> FPEvent? in
      let allDay: Bool = item["allDay"].bool
      let start: Date?
      let end: Date?
      if allDay {
        start = FPFormat.day(item["start"].string)
        let last: Date? = FPFormat.day(item["end"].string) ?? start
        end = last.flatMap { Calendar.current.date(bySettingHour: 23, minute: 59, second: 59, of: $0) }
      } else {
        start = item["start"].date
        end = item["end"].date ?? start
      }
      guard let start, let end, end >= now.addingTimeInterval(-60) else { return nil }
      return FPEvent(
        title: item["title"].text,
        start: start,
        end: end,
        allDay: allDay,
        location: item["location"].text,
        calendar: item["calendarName"].text,
        join: showJoin ? FPExternal.join(item["joinUrl"].string) : nil,
        url: item["url"].string
      )
    }
  }

  func running(at now: Date) -> Bool { !allDay && start <= now && now < end }

  /// "14:00–15:00", "Tomorrow 09:30", "Friday 09:30", "All day" – times in
  /// the person's clock (hours24, FPClock).
  func when(_ hours24: Bool?) -> String {
    let calendar = Calendar.current
    let offset = FPWhen.days(from: Date(), to: start)
    let prefix: String = offset == 0 ? "" : FPWhen.name(start, offset: offset)
    if allDay { return prefix.isEmpty ? L("All day") : prefix + " · " + L("All day") }
    let time: String = calendar.isDate(start, inSameDayAs: end) && end > start
      ? FPClock.time(start, hours24: hours24) + "–" + FPClock.time(end, hours24: hours24)
      : FPClock.time(start, hours24: hours24)
    return prefix.isEmpty ? time : prefix + " " + time
  }
}

/// "in 25 min" (live), "Now", or nothing for an all-day appointment.
@available(iOS 17.0, *)
struct FPCountdown: View {
  let event: FPEvent
  var now = Date()
  var font: Font = .caption.weight(.semibold)
  @Environment(\.colorScheme) private var scheme
  @Environment(\.fpPalette) private var palette

  var body: some View {
    if event.running(at: now) {
      Text(L("Now")).font(font).foregroundStyle(palette.accent(scheme)).widgetAccentable()
    } else if !event.allDay {
      let key: LocalizedStringKey = "in \(Text(event.start, style: .relative))"
      Text(key).font(font).monospacedDigit().foregroundStyle(palette.accent(scheme)).widgetAccentable().lineLimit(1).minimumScaleFactor(0.6)
    }
  }
}

// MARK: - Next appointment (the old widget of its own)

@available(iOS 17.0, *)
struct FPEventView: View {
  let entry: FPEntry
  @FPFamily private var family

  /// The next appointment, and below it those after it.
  @ViewBuilder private func eventBlock(_ next: FPEvent, more: [FPEvent]) -> some View {
    VStack(alignment: .leading, spacing: FPGrid.section) {
      HStack(alignment: .top, spacing: 10) {
        VStack(alignment: .leading, spacing: 3) {
          FPCountdown(event: next, now: entry.date, font: .subheadline.weight(.bold))
          FPLinkView(url: FPLink.page(next.url)) {
            Text(next.title).font(.headline).lineLimit(family.isLarge ? 2 : 1)
          }
          Text([next.when(entry.hours24), next.location.isEmpty ? next.calendar : next.location].filter { !$0.isEmpty }.joined(separator: " · "))
            .font(.caption)
            .foregroundStyle(.secondary)
            .lineLimit(1)
        }
        Spacer(minLength: 4)
        if let join = next.join { FPJoinButton(url: join) }
      }
      if !more.isEmpty {
        Divider()
        ForEach(Array(more.enumerated()), id: \.offset) { _, event in
          FPLinkView(url: FPLink.page(event.url)) {
            HStack(spacing: 8) {
              RoundedRectangle(cornerRadius: 2).fill(.secondary).frame(width: 3, height: 26).accessibilityHidden(true)
              VStack(alignment: .leading, spacing: 0) {
                Text(event.title).font(.subheadline).lineLimit(1)
                Text(event.when(entry.hours24)).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
              }
            }
          }
          .accessibilityElement(children: .combine)
        }
      }
    }
  }

  var body: some View {
    let events = FPEvent.list(entry.data, now: entry.date)
    let title = entry.data["title"].string ?? L("Next appointment")
    if let next = events.first {
      switch family {
      case .accessoryInline:
        Label(next.title, systemImage: "calendar.badge.clock")
      case .accessoryRectangular:
        VStack(alignment: .leading, spacing: 1) {
          FPCountdown(event: next, now: entry.date, font: .caption)
          Text(next.title).font(.headline).lineLimit(1).widgetAccentable()
          Text(next.when(entry.hours24)).font(.caption2).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      case .systemSmall:
        VStack(alignment: .leading, spacing: 3) {
          FPHeader(icon: "calendar.badge.clock", title: title)
          Spacer(minLength: 0)
          FPCountdown(event: next, now: entry.date, font: .title3.weight(.bold))
          Text(next.title).font(.headline).lineLimit(2).minimumScaleFactor(0.85)
          Text(next.when(entry.hours24)).font(.caption).foregroundStyle(.secondary).lineLimit(1)
          if let join = next.join {
            FPJoinButton(url: join, compact: true, inSmall: true).padding(.top, 2)
          }
        }
      default:
        FPCard(FPHeader(icon: "calendar.badge.clock", title: title)) { height in
          // The appointments after the next one only as far as they fit
          // whole: never over the footer (in the medium size often none).
          let most: Int = min(events.count - 1, FPGrid.rows(height, row: FPGrid.tallRow))
          ViewThatFits(in: .vertical) {
            eventBlock(next, more: Array(events.dropFirst().prefix(most)))
            eventBlock(next, more: Array(events.dropFirst().prefix(min(most, 1))))
            eventBlock(next, more: [])
          }
        }
      }
    } else {
      switch family {
      case .accessoryInline:
        Label(L("No appointments coming up"), systemImage: "calendar")
      case .accessoryRectangular:
        VStack(alignment: .leading, spacing: 1) {
          Text(title).font(.caption).lineLimit(1)
          Text(L("No appointments coming up")).font(.headline).lineLimit(2)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
      default:
        FPCard(FPHeader(icon: "calendar.badge.clock", title: title)) { _ in
          FPEmpty(icon: "calendar", text: L("No appointments coming up"))
        }
      }
    }
  }
}

// MARK: - Pages: favorites, recently opened, one page or database view

@available(iOS 17.0, *)
struct FPPagesView: View {
  let entry: FPEntry
  @FPFamily private var family
  @Environment(\.colorScheme) private var scheme
  @Environment(\.fpPalette) private var palette

  static func icon(_ kind: String) -> String {
    switch kind {
    case "database": return "tablecells"
    case "record": return "rectangle.portrait.on.rectangle.portrait"
    case "whiteboard": return "scribble.variable"
    case "journal": return "book.closed"
    case "form": return "list.bullet.rectangle"
    case "book": return "book"
    default: return "doc.text"
    }
  }

  /// Recently opened (a "reading" answer), the favorites or one page.
  private var recent: Bool { entry.dataKind == "reading" }
  private var favorites: Bool { !recent && entry.data["properties"].isNull && entry.data["url"].isNull }

  private func row(_ item: FPJSON, tall: Bool) -> some View {
    let closed: String = item["locked"].bool ? L("Locked") : item["encrypted"].bool ? L("Encrypted") : ""
    let progress: Double? = closed.isEmpty ? item["progress"].double.map { min(1, max(0, $0)) } : nil
    let values: String = item["values"].array.compactMap(\.string).filter { !$0.isEmpty }.prefix(2).joined(separator: " · ")
    let detail: String = closed.isEmpty ? (values.isEmpty ? item["detail"].text : values) : ""
    let opened: Date? = closed.isEmpty ? item["lastOpened"].date : nil
    return FPLinkView(url: FPLink.page(item["url"].string)) {
      HStack(spacing: 8) {
        Image(systemName: closed.isEmpty ? Self.icon(item["kind"].text) : "lock.fill")
          .font(.subheadline)
          .foregroundStyle(palette.accent(scheme))
          .widgetAccentable()
          .frame(width: 20)
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 2) {
          Text(closed.isEmpty ? item["title"].text : closed).font(.subheadline).lineLimit(1)
          if tall {
            if let progress {
              HStack(spacing: 6) {
                ProgressView(value: progress)
                  .tint(palette.accent(scheme))
                  .widgetAccentable()
                Text(FPFormat.count("%d%% read", Int((progress * 100).rounded())))
                  .font(.caption2.weight(.medium))
                  .monospacedDigit()
                  .foregroundStyle(.secondary)
                  .lineLimit(1)
              }
            } else if !detail.isEmpty {
              Text(detail).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
            } else if let opened {
              Text(FPWhen.moment(opened, now: entry.date, hours24: entry.hours24)).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
            }
          }
        }
        Spacer(minLength: 0)
      }
      .frame(height: tall ? FPGrid.tallRow : FPGrid.row)
    }
    .accessibilityElement(children: .combine)
  }

  var body: some View {
    let items = Array(entry.data["items"].array.prefix(entry.settings.max))
    let title: String = entry.data["title"].string ?? (recent ? L("Recently opened") : L("Favorites"))
    let icon: String = recent ? "clock.arrow.circlepath" : favorites ? "star" : "tablecells"
    let tall: Bool = family != .systemSmall
    switch family {
    case .accessoryInline:
      // Lock screen (flowplan#1147): the first page.
      Label(items.first?["title"].string ?? title, systemImage: icon)
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        Image(systemName: icon).font(.title3).widgetAccentable()
      }
      .accessibilityLabel(title)
    case .accessoryRectangular:
      VStack(alignment: .leading, spacing: 1) {
        Label(title, systemImage: icon).font(.caption).lineLimit(1).widgetAccentable()
        ForEach(Array(items.prefix(2).enumerated()), id: \.offset) { _, item in
          Text(item["title"].text).font(.headline).lineLimit(1)
        }
        if items.isEmpty { Text(L("Nothing here yet")).font(.caption2).lineLimit(1) }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    default:
      cards(items: items, title: title, icon: icon, tall: tall)
    }
  }

  @ViewBuilder private func cards(items: [FPJSON], title: String, icon: String, tall: Bool) -> some View {
    FPCard(FPHeader(icon: icon, title: title)) { height in
      if items.isEmpty {
        FPEmpty(icon: recent ? "clock" : "star", text: recent ? L("Nothing opened lately") : favorites ? L("No favorites yet – star a page in Flowplan") : L("Nothing here yet"))
      } else {
        let rows: Int = min(items.count, FPGrid.rows(height, row: tall ? FPGrid.tallRow : FPGrid.row))
        VStack(alignment: .leading, spacing: FPGrid.gap) {
          ForEach(0..<rows, id: \.self) { index in
            row(items[index], tall: tall)
          }
        }
      }
    }
  }
}

// MARK: - Key figure: a database's number or a dashboard's, with its trend

/// The number of a "counter" or a "metric" answer, as one shape.
struct FPFigure {
  let title: String
  let value: String
  let label: String
  let series: [Double]
  // Days before the first refresh (counter): drawn lighter and dashed.
  let estimated: Int
  let delta: Double?
  let percent: Bool
  // What the change compares with ("last 14 days"), or nothing.
  let period: String

  init(_ data: FPJSON, kind: String) {
    title = data["title"].string ?? L("Key figure")
    if kind == "counter" {
      value = data["formatted"].string ?? "–"
      label = [data["label"].text, data["group"].text].filter { !$0.isEmpty }.joined(separator: " · ")
      let history = data["history"].array
      series = history.map { $0["value"].double ?? 0 }
      estimated = (history.lastIndex { $0["estimated"].bool } ?? -1) + 1
      // The trend of the history: its last day against its first.
      if let first = series.first, let last = series.last, series.count > 1 {
        delta = last - first
        period = FPFormat.count("last %d days", series.count)
      } else {
        delta = nil
        period = ""
      }
      percent = false
    } else {
      if let formatted = data["formatted"].string, !formatted.isEmpty {
        value = formatted
      } else if let number = data["value"].double {
        value = number.formatted()
      } else {
        value = "–"
      }
      label = data["label"].text
      series = data["series"].array.compactMap(\.double).suffix(30).map { $0 }
      estimated = 0
      delta = data["delta"].double
      percent = data["unit"].text == "%"
      period = ""
    }
  }

  /// "+3.4", "−12", "±0" (and " %" for a percentage); up: nil when flat.
  var change: (text: String, up: Bool?)? {
    guard let delta else { return nil }
    let sign: String = delta > 0 ? "+" : delta < 0 ? "−" : "±"
    let number: String = abs(delta).formatted(.number.precision(.fractionLength(0...2)))
    return (sign + number + (percent ? " %" : ""), delta == 0 ? nil : delta > 0)
  }
}

@available(iOS 17.0, *)
struct FPTrendChart: View {
  let values: [Double]
  var estimated = 0
  @Environment(\.colorScheme) private var scheme
  @Environment(\.fpPalette) private var palette

  private struct Point: Identifiable {
    let id: Int
    let x: Int
    let value: Double
    let series: String
  }

  var body: some View {
    if values.count > 1 {
      let low: Double = values.min() ?? 0
      let high: Double = values.max() ?? 1
      // Estimated days lighter and dashed; the measured line starts where
      // they end.
      let points: [Point] = values.enumerated().flatMap { index, value -> [Point] in
        if index < estimated - 1 { return [Point(id: index, x: index, value: value, series: "estimated")] }
        if index == estimated - 1 {
          return [Point(id: index, x: index, value: value, series: "estimated"), Point(id: index + 1000, x: index, value: value, series: "measured")]
        }
        return [Point(id: index, x: index, value: value, series: "measured")]
      }
      Chart(points) { point in
        if point.series == "measured" {
          AreaMark(x: .value("Day", point.x), yStart: .value("Low", low), yEnd: .value("Value", point.value))
            .foregroundStyle(palette.accent(scheme).opacity(0.15))
        }
        LineMark(x: .value("Day", point.x), y: .value("Value", point.value), series: .value("Series", point.series))
          .foregroundStyle(palette.accent(scheme).opacity(point.series == "estimated" ? 0.35 : 1))
          .lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round, dash: point.series == "estimated" ? [3, 3] : []))
          .interpolationMethod(.monotone)
      }
      .chartXAxis(.hidden)
      .chartYAxis(.hidden)
      .chartLegend(.hidden)
      .chartYScale(domain: low...(high > low ? high : low + 1))
      .widgetAccentable()
      .accessibilityHidden(true)
    }
  }
}

@available(iOS 17.0, *)
struct FPFigureView: View {
  let entry: FPEntry
  @FPFamily private var family

  @ViewBuilder private func change(_ figure: FPFigure, font: Font) -> some View {
    if let change = figure.change {
      Text(change.text)
        .font(font)
        .monospacedDigit()
        .foregroundStyle(change.up == nil ? AnyShapeStyle(.secondary) : change.up == true ? AnyShapeStyle(FPStyle.good) : AnyShapeStyle(FPStyle.late))
        .lineLimit(1)
    }
  }

  var body: some View {
    let figure = FPFigure(entry.data, kind: entry.dataKind)
    switch family {
    case .accessoryInline:
      Text("\(figure.label.isEmpty ? figure.title : figure.label): \(figure.value)")
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        VStack(spacing: 0) {
          Image(systemName: figure.change?.up == false ? "chart.line.downtrend.xyaxis" : "chart.line.uptrend.xyaxis").font(.caption2)
          Text(figure.value).font(.system(.callout, design: .rounded, weight: .bold)).minimumScaleFactor(0.4).lineLimit(1).widgetAccentable()
        }
        .padding(4)
      }
      .accessibilityLabel("\(figure.title): \(figure.value)")
    case .accessoryRectangular:
      VStack(alignment: .leading, spacing: 0) {
        Text(figure.title).font(.caption).lineLimit(1)
        Text(figure.value).font(.title3.weight(.bold)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.6).widgetAccentable()
        if let change = figure.change {
          Text([change.text, figure.period].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption2).lineLimit(1)
        } else if !figure.label.isEmpty {
          Text(figure.label).font(.caption2).lineLimit(1)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    case .systemSmall:
      VStack(alignment: .leading, spacing: 2) {
        FPHeader(icon: "chart.line.uptrend.xyaxis", title: figure.title)
        Spacer(minLength: 0)
        FPBigNumber(value: figure.value, size: 36)
        // The change first, as in the bigger sizes.
        HStack(spacing: 6) {
          change(figure, font: .caption.weight(.semibold))
          if !figure.label.isEmpty { Text(figure.label).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
        }
      }
      .accessibilityElement(children: .combine)
    default:
      FPCard(FPHeader(icon: "chart.line.uptrend.xyaxis", title: figure.title, trailing: entry.data["view"].text)) { height in
        VStack(alignment: .leading, spacing: 4) {
          HStack(alignment: .bottom, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
              FPBigNumber(value: figure.value, size: family.isLarge ? 52 : 40)
              HStack(spacing: 6) {
                change(figure, font: .caption.weight(.semibold))
                Text([figure.label, figure.period].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary).lineLimit(1)
              }
            }
            // The number and its line whole; the chart takes the rest.
            .layoutPriority(1)
            .accessibilityElement(children: .combine)
            if family == .systemMedium {
              FPTrendChart(values: figure.series, estimated: figure.estimated).frame(maxWidth: .infinity, maxHeight: min(64, height))
            }
          }
          if family != .systemMedium {
            // Room above the footer: the area ends on the bottom line.
            FPTrendChart(values: figure.series, estimated: figure.estimated)
              .frame(maxWidth: .infinity, maxHeight: .infinity)
              .padding(.vertical, FPGrid.section)
          }
          if figure.estimated > 0, family.isLarge {
            Text(L("History partly estimated")).font(.caption2).foregroundStyle(.tertiary).lineLimit(1)
          }
        }
      }
    }
  }
}

// MARK: - Deadline countdown

@available(iOS 17.0, *)
struct FPDeadlineView: View {
  let entry: FPEntry
  @FPFamily private var family
  @Environment(\.colorScheme) private var scheme
  @Environment(\.fpPalette) private var palette
  @Environment(\.fpProfile) private var profile

  /// "Done" was tapped (until the instance's next answer).
  private var tapped: Bool {
    guard let target = entry.settings.deadline else { return false }
    return entry.marks.isPending(FPActions.deadlineID(pageId: target["pageId"] ?? "", rowId: target["rowId"] ?? "", taskKey: target["taskKey"] ?? ""))
  }

  /// "Done" (deadline.done, flowplan#1147): while it is open and the instance
  /// lets the person change it.
  @ViewBuilder private var doneButton: some View {
    if let target = entry.settings.deadline, let pageId = target["pageId"], !entry.data["done"].bool, !tapped,
       entry.data["completable"].bool {
      let failed: Bool = entry.marks.hasFailed(FPActions.deadlineID(pageId: pageId, rowId: target["rowId"] ?? "", taskKey: target["taskKey"] ?? ""))
      VStack(alignment: .leading, spacing: 2) {
        Button(intent: FPDeadlineDoneIntent(pageId: pageId, rowId: target["rowId"] ?? "", taskKey: target["taskKey"] ?? "", index: Int(target["index"] ?? "") ?? -1, profile: profile)) {
          Label(L("Done"), systemImage: "checkmark")
            .font(.caption.weight(.semibold))
            .lineLimit(1)
            .padding(.horizontal, 12)
            .frame(minHeight: 28)
            .foregroundStyle(palette.accent(scheme))
            .background(.fill.tertiary, in: Capsule())
            .widgetAccentable()
        }
        .buttonStyle(.plain)
        .accessibilityLabel(L("Mark as done"))
        if failed { FPHint(text: L("Couldn’t check off – open in Flowplan")) }
      }
    }
  }

  @ViewBuilder private func countdown(_ font: Font) -> some View {
    let done: Bool = entry.data["done"].bool || tapped
    if done {
      Label(L("Done"), systemImage: "checkmark.circle.fill").font(font).foregroundStyle(FPStyle.good).lineLimit(1)
    } else if let due = FPDeadline.dueDate(entry.data) {
      if entry.data["overdue"].bool || due < entry.date {
        let key: LocalizedStringKey = "\(Text(due, style: .relative)) overdue"
        Text(key).font(font).monospacedDigit().foregroundStyle(FPStyle.late).lineLimit(1).minimumScaleFactor(0.6)
      } else {
        let key: LocalizedStringKey = "\(Text(due, style: .relative)) left"
        Text(key).font(font).monospacedDigit().foregroundStyle(palette.accent(scheme)).widgetAccentable().lineLimit(1).minimumScaleFactor(0.6)
      }
    }
  }

  /// "due Today 14:00", "due Friday", "due Overdue · 3 d" – the same words
  /// as the lists.
  private var dueLine: String {
    guard let due = FPDeadline.dueDate(entry.data) else { return "" }
    let allDay: Bool = entry.data["allDay"].bool || (entry.data["due"].string?.count ?? 0) == 10
    let text: String = allDay ? FPWhen.day(due, now: entry.date).label : FPWhen.moment(due, now: entry.date, hours24: entry.hours24)
    return String(format: L("due %@"), text)
  }

  var body: some View {
    let title = entry.data["title"].string ?? L("Deadline")
    switch family {
    case .accessoryInline:
      Label(title, systemImage: "hourglass")
    case .accessoryRectangular:
      VStack(alignment: .leading, spacing: 1) {
        Text(title).font(.caption).lineLimit(1)
        countdown(.headline)
        Text(dueLine).font(.caption2).lineLimit(1)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    default:
      VStack(alignment: .leading, spacing: 4) {
        FPHeader(icon: "hourglass", title: L("Deadline"), trailing: family == .systemSmall ? "" : entry.data["page"].text)
        Spacer(minLength: 0)
        Text(title).font(.headline).lineLimit(2).minimumScaleFactor(0.85)
        countdown(family == .systemSmall ? .title3.weight(.bold) : .title2.weight(.bold))
        if !dueLine.isEmpty { Text(dueLine).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
        if family != .systemSmall { doneButton }
      }
    }
  }
}

// MARK: - My day: today's appointments, what is due and the habits

@available(iOS 17.0, *)
struct FPMyDayView: View {
  let entry: FPEntry
  @FPFamily private var family
  @Environment(\.colorScheme) private var scheme
  @Environment(\.fpPalette) private var palette

  /// Today's appointments still to come (or running), all-day ones first.
  private var events: [FPJSON] {
    entry.data["items"].array.filter { item in
      item["type"].string != "task" && (!item["timed"].bool || (item["end"].date ?? item["start"].date ?? .distantFuture) >= entry.date)
    }
  }

  /// Open tasks due today or overdue.
  private var tasks: [FPJSON] {
    (entry.extras["tasks"]?["items"].array ?? []).filter { FPWhen.group($0["due"].string, now: entry.date) < 2 }
  }

  private var habits: FPJSON { entry.extras["journal"]?["habits"] ?? FPJSON(nil) }
  private var habitItems: [FPJSON] {
    let closed = habits["locked"].bool || habits["encrypted"].bool
    return closed ? [] : habits["items"].array
  }

  @ViewBuilder private func eventRows(_ rows: Int) -> some View {
    let shown = Array(events.prefix(rows))
    VStack(alignment: .leading, spacing: FPGrid.gap) {
      ForEach(0..<shown.count, id: \.self) { index in
        FPCalendarRow(item: shown[index], compact: false)
      }
    }
  }

  @ViewBuilder private func taskRows(_ rows: Int) -> some View {
    let shown = Array(tasks.prefix(rows))
    VStack(alignment: .leading, spacing: FPGrid.gap) {
      ForEach(0..<shown.count, id: \.self) { index in
        FPTaskRow(item: shown[index], marks: entry.marks, now: entry.date)
      }
    }
  }

  /// Habits in the large sizes: checkboxes in columns wide enough for their
  /// names (two, four in the extra large size), at most two rows.
  private var habitColumns: Int { family == .systemExtraLarge ? 4 : 2 }
  private var habitLines: Int { min(2, (habitItems.count + habitColumns - 1) / habitColumns) }

  @ViewBuilder private var habitGrid: some View {
    let columns: Int = habitColumns
    let shown: [FPJSON] = Array(habitItems.prefix(columns * habitLines))
    VStack(alignment: .leading, spacing: FPGrid.gap) {
      ForEach(0..<habitLines, id: \.self) { line in
        HStack(spacing: 12) {
          ForEach(0..<columns, id: \.self) { column in
            let index: Int = line * columns + column
            if index < shown.count {
              FPHabitRow(habits: habits, item: shown[index], marks: entry.marks)
                .frame(maxWidth: .infinity, alignment: .leading)
            } else {
              Color.clear.frame(maxWidth: .infinity, maxHeight: 1)
            }
          }
        }
      }
    }
  }

  /// Habits in the medium size: their name and one dot per habit, filled
  /// when done – checked off in the journal widget or in Flowplan.
  @ViewBuilder private var habitDots: some View {
    let done: Int = FPHabits.done(habits, marks: entry.marks)
    let total: Int = habits["total"].int ?? habitItems.count
    let name: String = habits["name"].string ?? L("Habits")
    FPLinkView(url: FPLink.page(habits["url"].string ?? "/#home")) {
      HStack(spacing: 8) {
        Text(name)
          .font(.caption.weight(.medium))
          .foregroundStyle(.secondary)
          .lineLimit(1)
        HStack(spacing: 4) {
          ForEach(0..<min(total, 12), id: \.self) { index in
            Circle()
              .fill(index < done ? AnyShapeStyle(palette.accent(scheme)) : AnyShapeStyle(.quaternary))
              .frame(width: 8, height: 8)
          }
        }
        .widgetAccentable()
        Spacer(minLength: 0)
      }
      .frame(height: FPGrid.row)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel("\(name): \(done)/\(total)")
  }

  /// "2 appointments · 5 tasks · 1/3 habits".
  private var counter: String {
    var parts: [String] = []
    if !events.isEmpty { parts.append(FPFormat.count("%d appointments", events.count)) }
    if !tasks.isEmpty {
      let open = tasks.filter { !entry.marks.isPending(FPTaskList.id($0)) }.count
      parts.append(FPFormat.count("%d tasks", open))
    }
    if !habitItems.isEmpty { parts.append("\(FPHabits.done(habits, marks: entry.marks))/\(habits["total"].int ?? habitItems.count)") }
    return parts.joined(separator: " · ")
  }

  /// Lock screen and the small size (flowplan#1147): the next appointment,
  /// how many tasks are due and the habits done.
  @ViewBuilder private var compact: some View {
    let open: Int = tasks.filter { !entry.marks.isPending(FPTaskList.id($0)) }.count
    let next: FPJSON? = events.first
    let habitsDone: String = habitItems.isEmpty ? "" : "\(FPHabits.done(habits, marks: entry.marks))/\(habits["total"].int ?? habitItems.count)"
    switch family {
    case .accessoryInline:
      if let next, next["timed"].bool, let start = next["start"].date {
        Text(FPClock.time(start, hours24: entry.hours24) + " " + next["title"].text)
      } else {
        Label(counter.isEmpty ? L("Nothing left for today") : counter, systemImage: "sun.max")
      }
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        VStack(spacing: 0) {
          Image(systemName: "sun.max").font(.caption2)
          Text(String(open)).font(.system(.title3, design: .rounded, weight: .bold)).monospacedDigit().minimumScaleFactor(0.5).lineLimit(1).widgetAccentable()
        }
      }
      .accessibilityLabel(counter.isEmpty ? L("Nothing left for today") : counter)
    case .accessoryRectangular:
      VStack(alignment: .leading, spacing: 1) {
        Label(L("My day"), systemImage: "sun.max").font(.caption).lineLimit(1).widgetAccentable()
        if let next {
          Text(next["title"].text).font(.headline).lineLimit(1)
        }
        Text(counter.isEmpty ? L("Nothing left for today") : counter).font(.caption2).lineLimit(1)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    default:
      VStack(alignment: .leading, spacing: 4) {
        FPHeader(icon: "sun.max", title: L("My day"), trailing: habitsDone)
        Spacer(minLength: 0)
        if let next {
          FPCalendarRow(item: next, compact: true)
        }
        if open > 0 {
          Text(FPFormat.count("%d tasks", open)).font(.subheadline.weight(.semibold)).foregroundStyle(.primary).lineLimit(1)
        }
        if next == nil && open == 0 {
          Label(L("Nothing left for today"), systemImage: "sun.max").font(.subheadline.weight(.medium)).foregroundStyle(.secondary).lineLimit(2)
        }
      }
    }
  }

  var body: some View {
    if family == .systemSmall || family.isAccessory {
      compact
    } else {
      full
    }
  }

  @ViewBuilder private var full: some View {
    let header = FPHeader(icon: "sun.max", title: L("My day"), trailing: family == .systemSmall ? "" : counter)
    FPCard(header) { height in
      if events.isEmpty && tasks.isEmpty && habitItems.isEmpty {
        FPEmpty(icon: "sun.max", text: L("Nothing left for today"), action: (L("New task"), FPLink.capture("task", target: nil)))
      } else if family == .systemMedium {
        // One column, each row in the full width: the next appointments,
        // then the tasks due (the time and the checkbox tell them apart),
        // the habits as one line of dots at the bottom.
        let space: CGFloat = height - (habitItems.isEmpty ? 0 : FPGrid.row + FPGrid.section)
        let rows: Int = FPGrid.rows(space)
        let eventCount: Int = min(events.count, tasks.isEmpty ? rows : max(1, rows / 2))
        let taskCount: Int = min(tasks.count, max(0, rows - eventCount))
        VStack(alignment: .leading, spacing: FPGrid.gap) {
          if eventCount > 0 { eventRows(eventCount) }
          if taskCount > 0 { taskRows(taskCount) }
          Spacer(minLength: 0)
          if !habitItems.isEmpty { habitDots }
        }
      } else {
        // One column: appointments (up to four), the tasks in the room left,
        // the habits at the bottom.
        let habitHeight: CGFloat = habitItems.isEmpty ? 0 : FPGrid.heading + FPGrid.gap + CGFloat(habitLines) * (FPGrid.row + FPGrid.gap) + FPGrid.section
        let headings: CGFloat = (events.isEmpty ? 0 : FPGrid.heading + FPGrid.gap) + (tasks.isEmpty ? 0 : FPGrid.heading + FPGrid.gap + FPGrid.section)
        let total: Int = FPGrid.rows(height - habitHeight - headings)
        let eventCount: Int = min(events.count, tasks.isEmpty ? total : min(4, max(1, total / 2)))
        let taskCount: Int = max(0, total - eventCount)
        VStack(alignment: .leading, spacing: FPGrid.gap) {
          if !events.isEmpty {
            FPGroupHeading(title: L("Appointments"))
            eventRows(eventCount)
          }
          if !tasks.isEmpty, taskCount > 0 {
            FPGroupHeading(title: L("Due")).padding(.top, events.isEmpty ? 0 : FPGrid.section)
            taskRows(taskCount)
          }
          Spacer(minLength: 0)
          if !habitItems.isEmpty {
            FPGroupHeading(title: habits["name"].string ?? L("Habits"))
            habitGrid
          }
        }
      }
    }
  }
}

// MARK: - Inbox (flowplan#1147)

/// The inbox, or only mentions: the newest first, "read" per item (medium
/// and up) and for all in the header; read here: read until the next answer.
@available(iOS 17.0, *)
struct FPInboxView: View {
  let entry: FPEntry
  @FPFamily private var family
  @Environment(\.colorScheme) private var scheme
  @Environment(\.fpPalette) private var palette
  @Environment(\.fpProfile) private var profile

  private var allRead: Bool { entry.marks.isPending(FPActions.inboxID(nil)) }
  private func read(_ item: FPJSON) -> Bool {
    item["read"].bool || allRead || entry.marks.isPending(FPActions.inboxID(item["id"].text))
  }
  private var items: [FPJSON] { Array(entry.data["items"].array.prefix(entry.settings.max)) }
  private var unread: Int {
    if allRead { return 0 }
    let counted: Int = entry.data["unread"].int ?? entry.data["items"].array.filter { !$0["read"].bool }.count
    let justRead: Int = entry.data["items"].array.filter { !$0["read"].bool && entry.marks.isPending(FPActions.inboxID($0["id"].text)) }.count
    return max(0, counted - justRead)
  }
  private var mentions: Bool { entry.settings.show == "mentions" || entry.data["filter"].string == "mentions" }

  private func row(_ item: FPJSON) -> some View {
    let isRead: Bool = read(item)
    let at: Date? = item["at"].date
    return HStack(spacing: 6) {
      Circle()
        .fill(isRead ? AnyShapeStyle(Color.clear) : AnyShapeStyle(palette.accent(scheme)))
        .frame(width: 6, height: 6)
        .widgetAccentable()
      FPLinkView(url: FPLink.page(item["link"].string ?? item["url"].string ?? "/#inbox")) {
        HStack(spacing: 6) {
          VStack(alignment: .leading, spacing: 0) {
            Text(item["title"].text).font(.subheadline).foregroundStyle(isRead ? HierarchicalShapeStyle.secondary : HierarchicalShapeStyle.primary).lineLimit(1)
            let detail: String = [item["text"].text, at.map { FPWhen.moment($0, now: entry.date, hours24: entry.hours24) } ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
            if !detail.isEmpty { Text(detail).font(.caption2).foregroundStyle(.secondary).lineLimit(1) }
          }
          Spacer(minLength: 2)
        }
      }
      .accessibilityElement(children: .combine)
      if !isRead && family != .systemSmall {
        Button(intent: FPInboxReadIntent(id: item["id"].text, profile: profile)) {
          Image(systemName: "envelope.open")
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .frame(width: 28, height: FPGrid.tallRow)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(L("Mark as read"))
      }
    }
    .frame(height: FPGrid.tallRow)
    .invalidatableContent()
  }

  var body: some View {
    let title: String = entry.data["title"].string ?? L("Inbox")
    let failed: Bool = entry.data["items"].array.contains { entry.marks.hasFailed(FPActions.inboxID($0["id"].text)) } || entry.marks.hasFailed(FPActions.inboxID(nil))
    switch family {
    case .accessoryInline:
      Label(unread > 0 ? FPFormat.count("%d unread", unread) : L("All read"), systemImage: "tray")
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        VStack(spacing: 0) {
          Image(systemName: "tray").font(.caption2)
          Text(String(unread)).font(.system(.title3, design: .rounded, weight: .bold)).monospacedDigit().minimumScaleFactor(0.5).lineLimit(1).widgetAccentable()
        }
      }
      .accessibilityLabel(unread > 0 ? FPFormat.count("%d unread", unread) : L("All read"))
    case .accessoryRectangular:
      VStack(alignment: .leading, spacing: 1) {
        Label(unread > 0 ? FPFormat.count("%d unread", unread) : L("All read"), systemImage: "tray").font(.caption).lineLimit(1).widgetAccentable()
        ForEach(Array(items.filter { !read($0) }.prefix(2).enumerated()), id: \.offset) { _, item in
          Text(item["title"].text).font(.headline).lineLimit(1)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    default:
      FPCard(FPHeader(icon: "tray", title: title, trailing: unread > 0 ? FPFormat.count("%d unread", unread) : "")) { height in
        if items.isEmpty {
          FPEmpty(icon: "tray", text: mentions ? L("No new mentions") : L("Nothing new in your inbox"))
        } else {
          VStack(alignment: .leading, spacing: FPGrid.gap) {
            if failed { FPHint(text: L("Didn’t work – open Flowplan")) }
            ForEach(0..<min(items.count, FPGrid.rows(height - (failed ? 16 : 0), row: FPGrid.tallRow)), id: \.self) { index in
              row(items[index])
            }
            if unread > 0 && family != .systemSmall {
              Button(intent: FPInboxReadAllIntent(filter: mentions ? "mentions" : "all", profile: profile)) {
                Label(L("Mark all read"), systemImage: "checkmark.circle")
                  .font(.caption.weight(.semibold))
                  .foregroundStyle(palette.accent(scheme))
                  .widgetAccentable()
              }
              .buttonStyle(.plain)
            }
          }
        }
      }
    }
  }
}

// MARK: - Instance status (administrators; flowplan#1147)

/// One thing of the instance's state, big; in the status palette's colour
/// where it needs attention. Read defensively, as Android's statusOf
/// (src/widgets/present.ts): the part named like the setting, or the same
/// fields at the top of the answer.
@available(iOS 17.0, *)
struct FPStatusView: View {
  let entry: FPEntry
  @FPFamily private var family
  @Environment(\.colorScheme) private var scheme
  @Environment(\.fpPalette) private var palette

  private struct Shown {
    var value: String
    var label: String
    var tone: String
    var detail: String = ""
    var share: Double? = nil
    var series: [Double] = []
  }

  /// The setting (FPStatusConfiguration: "health" … or "live:<metric>"),
  /// else what the answer says.
  private var setting: (show: String, metric: String) {
    let raw: String = entry.settings.show.isEmpty ? (entry.data["show"].string ?? "health") : entry.settings.show
    let parts = raw.split(separator: ":", maxSplits: 1).map(String.init)
    let metric: String = parts.count > 1 ? parts[1] : (entry.data["metric"].string ?? "activeNow")
    return (parts.first ?? "health", metric)
  }
  private var show: String { setting.show }

  private static func bytes(_ value: Double) -> String {
    ByteCountFormatter.string(fromByteCount: Int64(value), countStyle: .file)
  }

  /// The answer (lib/mobile-widget-kinds.ts in Flowplan): { title, show,
  /// state: "ok" | "notice" | "problem", at, url } and the fields of what it
  /// shows – the same reading as Android's statusOf (src/widgets/present.ts).
  private var shown: Shown {
    let data = entry.data
    let state: String = data["state"].text
    let stateTone: String = state == "problem" ? "late" : state == "notice" ? "warn" : state == "ok" ? "good" : ""
    switch show {
    case "errors":
      let count: Int = data["errorsHour"].int ?? 0
      return Shown(value: String(count), label: L("Errors (1 h)"), tone: stateTone.isEmpty ? (count >= 10 ? "late" : count > 0 ? "warn" : "good") : stateTone)
    case "backup":
      let at: Date? = data["lastAt"].date
      let failed: Bool = data["failed"].bool
      let off: Bool = data["enabled"].raw != nil && !data["enabled"].bool
      let old: Bool = at.map { entry.date.timeIntervalSince($0) > 2 * 86_400 } ?? true
      let tone: String = !stateTone.isEmpty ? stateTone : failed ? "late" : (off || old) ? "warn" : "good"
      let value: String = at.map { FPWhen.moment($0, now: entry.date, hours24: entry.hours24) } ?? L("No backup yet")
      let detail: String = failed ? L("Backup failed") : off ? L("Scheduled backup off") : ""
      return Shown(value: value, label: L("Last backup"), tone: tone, detail: detail)
    case "disk", "database", "quota":
      let used: Double? = data["used"].double
      let total: Double? = data["total"].double
      let shares: Bool = data["unit"].string == "share"
      var share: Double? = nil
      if let used, let total, total > 0 { share = min(1, max(0, used / total)) }
      let label: String = show == "disk" ? L("Disk used") : show == "database" ? L("Database and files") : L("Fullest workspace")
      var value = "–"
      if let share {
        value = share.formatted(.percent.precision(.fractionLength(0)))
      } else if !shares, let used {
        value = Self.bytes(used)
      }
      var detail = ""
      if !shares, let used, let total, total > 0 { detail = "\(Self.bytes(used)) / \(Self.bytes(total))" }
      var tone: String = stateTone
      if tone.isEmpty, let share { tone = share >= 0.9 ? "late" : share >= 0.75 ? "warn" : "good" }
      return Shown(value: value, label: label, tone: tone, detail: detail, share: share)
    case "live":
      let metric: String = setting.metric
      let value: Double? = data["value"].double
      let formatted: String
      if let value {
        formatted = metric == "errorRate" && value <= 1 ? value.formatted(.percent.precision(.fractionLength(0...1))) : value.formatted(.number.precision(.fractionLength(0...1)))
      } else {
        formatted = "–"
      }
      let label: String
      switch metric {
      case "requestsPerMinute": label = L("Requests/min")
      case "errorRate": label = L("Error rate (1 h)")
      case "errorsHour": label = L("Errors (1 h)")
      case "signinsToday": label = L("Sign-ins today")
      default: label = L("Active now")
      }
      // Oldest first; gaps (null) left out.
      let series: [Double] = data["series"].array.compactMap(\.double).suffix(24).map { $0 }
      return Shown(value: formatted, label: label, tone: stateTone == "late" || stateTone == "warn" ? stateTone : "", series: series)
    default:
      let problems: Int = data["problems"].array.count
      let notices: Int = data["notices"].array.count
      if stateTone == "late" {
        return Shown(value: problems > 1 ? FPFormat.count("%d problems", problems) : L("1 problem"), label: L("Health"), tone: "late", detail: data["version"].text)
      }
      if stateTone == "warn" {
        return Shown(value: notices > 1 ? FPFormat.count("%d notices", notices) : L("1 notice"), label: L("Health"), tone: "warn", detail: data["version"].text)
      }
      return Shown(value: stateTone.isEmpty ? "–" : L("All fine"), label: L("Health"), tone: stateTone, detail: data["version"].text)
    }
  }

  private func toneColor(_ tone: String) -> Color {
    switch tone {
    case "late": return FPStyle.late
    case "warn": return FPStyle.warn
    case "good": return FPStyle.good
    default: return palette.accent(scheme)
    }
  }

  private var icon: String {
    switch show {
    case "live": return "waveform.path.ecg"
    case "disk", "database", "quota": return "internaldrive"
    case "backup": return "clock.arrow.circlepath"
    default: return "server.rack"
    }
  }

  var body: some View {
    let s = shown
    let title: String = entry.data["title"].string ?? L("Instance status")
    let attention: Bool = s.tone == "late" || s.tone == "warn"
    switch family {
    case .accessoryInline:
      Label("\(s.label): \(s.value)", systemImage: icon)
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        if let share = s.share {
          Gauge(value: share) { Image(systemName: icon) }
            .gaugeStyle(.accessoryCircularCapacity)
            .widgetAccentable()
        } else {
          VStack(spacing: 0) {
            Image(systemName: attention ? "exclamationmark.triangle.fill" : icon).font(.caption2)
            Text(s.value).font(.system(.footnote, design: .rounded, weight: .semibold)).minimumScaleFactor(0.5).lineLimit(1).widgetAccentable()
          }
          .padding(4)
        }
      }
      .accessibilityLabel("\(s.label): \(s.value)")
    case .accessoryRectangular:
      VStack(alignment: .leading, spacing: 1) {
        Label(s.label, systemImage: icon).font(.caption).lineLimit(1)
        Text(s.value).font(.headline).lineLimit(1).minimumScaleFactor(0.7).widgetAccentable()
        if !s.detail.isEmpty { Text(s.detail).font(.caption2).lineLimit(1) }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    default:
      FPCard(FPHeader(icon: icon, title: title, trailing: family == .systemSmall ? "" : s.detail)) { height in
        VStack(alignment: .leading, spacing: 4) {
          Spacer(minLength: 0)
          HStack(spacing: 6) {
            if !s.tone.isEmpty {
              Circle().fill(toneColor(s.tone)).frame(width: 8, height: 8).accessibilityHidden(true)
            }
            Text(s.value)
              .font(.system(family == .systemSmall ? .title2 : .largeTitle, design: .rounded, weight: .bold))
              .foregroundStyle(attention ? AnyShapeStyle(toneColor(s.tone)) : AnyShapeStyle(.primary))
              .lineLimit(1)
              .minimumScaleFactor(0.5)
          }
          Text(s.label)
            .font(.caption)
            .foregroundStyle(.secondary)
            .lineLimit(1)
          // Small: the detail (version, "41 GB / 128 GB") on a line of its
          // own instead of in the header.
          if family == .systemSmall, !s.detail.isEmpty {
            Text(s.detail)
              .font(.caption2)
              .foregroundStyle(.secondary)
              .monospacedDigit()
              .lineLimit(1)
              .minimumScaleFactor(0.8)
          }
          if let share = s.share {
            ProgressView(value: share)
              .tint(attention ? toneColor(s.tone) : palette.accent(scheme))
              .widgetAccentable()
          }
          if family != .systemSmall, s.series.count > 1 {
            FPTrendChart(values: s.series, estimated: 0).frame(maxWidth: .infinity, maxHeight: min(56, height / 2))
          }
        }
        .accessibilityElement(children: .combine)
      }
    }
  }
}
