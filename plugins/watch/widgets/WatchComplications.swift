import SwiftUI
import WidgetKit

// Complications and Smart Stack widgets of the watch (flowplan#1471): the
// next task, how many are due today, the running timer, the next event.
// They draw from the snapshot the watch app keeps in the App Group
// (WatchShared.swift) and never ask an instance themselves; the app
// reloads them after each snapshot. In the Smart Stack a running timer and
// an event about to start come first (relevance).

struct FWEntry: TimelineEntry {
  let date: Date
  let snapshot: FWSnapshot?
  let paired: Bool
  var relevance: TimelineEntryRelevance? = nil
}

struct FWProvider: TimelineProvider {
  let kind: String

  func placeholder(in context: Context) -> FWEntry {
    FWEntry(date: Date(), snapshot: nil, paired: true)
  }

  func getSnapshot(in context: Context, completion: @escaping (FWEntry) -> Void) {
    completion(entry(at: Date()))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<FWEntry>) -> Void) {
    let now = Date()
    var entries = [entry(at: now)]
    // The next event: again when it starts and when it ends.
    if kind == FWKinds.event, let snapshot = entries.first?.snapshot {
      for event in (snapshot.agenda ?? []).prefix(4) {
        for date in [event.startDate, event.endDate].compactMap({ $0 }) where date > now {
          entries.append(entry(at: date))
        }
      }
      entries.sort { $0.date < $1.date }
    }
    completion(Timeline(entries: entries, policy: .after(now.addingTimeInterval(30 * 60))))
  }

  private func entry(at date: Date) -> FWEntry {
    let profile = FWCache.current
    let snapshot = profile.flatMap(FWCache.snapshot)
    var entry = FWEntry(date: date, snapshot: snapshot, paired: profile != nil)
    switch kind {
    case FWKinds.timer:
      if snapshot?.timer != nil || snapshot?.focus?.active == true { entry.relevance = TimelineEntryRelevance(score: 90, duration: 3600) }
    case FWKinds.event:
      if let start = snapshot?.nextEvent(now: date)?.startDate, start.timeIntervalSince(date) < 30 * 60 {
        entry.relevance = TimelineEntryRelevance(score: 80, duration: max(60, start.timeIntervalSince(date) + 15 * 60))
      }
    case FWKinds.next, FWKinds.count:
      if (snapshot?.tasks?.overdue ?? 0) > 0 { entry.relevance = TimelineEntryRelevance(score: 40) }
    default:
      break
    }
    return entry
  }
}

enum FWKinds {
  static let next = "FlowplanWatchNextTask"
  static let count = "FlowplanWatchCount"
  static let timer = "FlowplanWatchTimer"
  static let event = "FlowplanWatchEvent"
}

@main
struct FlowplanWatchWidgets: WidgetBundle {
  var body: some Widget {
    FWNextTaskWidget()
    FWCountWidget()
    FWTimerWidget()
    FWEventWidget()
  }
}

private let families: [WidgetFamily] = [.accessoryCircular, .accessoryRectangular, .accessoryInline, .accessoryCorner]

struct FWNextTaskWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: FWKinds.next, provider: FWProvider(kind: FWKinds.next)) { entry in
      FWNextTaskView(entry: entry)
        .widgetURL(URL(string: "flowplanwatch://today"))
        .containerBackground(.fill.tertiary, for: .widget)
    }
    .configurationDisplayName("Next task")
    .description("Your next task due today.")
    .supportedFamilies(families)
  }
}

struct FWCountWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: FWKinds.count, provider: FWProvider(kind: FWKinds.count)) { entry in
      FWCountView(entry: entry)
        .widgetURL(URL(string: "flowplanwatch://today"))
        .containerBackground(.fill.tertiary, for: .widget)
    }
    .configurationDisplayName("Due today")
    .description("How many tasks are due today and overdue.")
    .supportedFamilies(families)
  }
}

struct FWTimerWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: FWKinds.timer, provider: FWProvider(kind: FWKinds.timer)) { entry in
      FWTimerView(entry: entry)
        .widgetURL(URL(string: "flowplanwatch://time"))
        .containerBackground(.fill.tertiary, for: .widget)
    }
    .configurationDisplayName("Timer and focus")
    .description("The running timer or focus session.")
    .supportedFamilies(families)
  }
}

struct FWEventWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: FWKinds.event, provider: FWProvider(kind: FWKinds.event)) { entry in
      FWEventView(entry: entry)
        .widgetURL(URL(string: "flowplanwatch://agenda"))
        .containerBackground(.fill.tertiary, for: .widget)
    }
    .configurationDisplayName("Next event")
    .description("Your next event today, with its time.")
    .supportedFamilies(families)
  }
}

// MARK: Views

struct FWNextTaskView: View {
  @Environment(\.widgetFamily) private var family
  let entry: FWEntry

  var body: some View {
    let task = entry.snapshot?.nextTask
    let title = task.map { $0.closed ? L("Encrypted task") : ($0.title ?? "") } ?? (entry.paired ? L("Nothing due") : L("Not connected"))
    switch family {
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        Image(systemName: task == nil ? "checkmark.circle" : "circle")
          .font(.title2)
      }
    case .accessoryInline:
      Label(title, systemImage: "checklist")
    case .accessoryCorner:
      Image(systemName: "checklist")
        .font(.title3)
        .widgetLabel(title)
    default:
      VStack(alignment: .leading, spacing: 1) {
        Label(L("Next task"), systemImage: "checklist")
          .font(.caption2)
          .foregroundStyle(.secondary)
        Text(title)
          .font(.headline)
          .lineLimit(2)
        if let task, !FWFormat.due(task.due).isEmpty {
          Text(FWFormat.due(task.due))
            .font(.caption2)
            .foregroundStyle(task.overdue ? Color.red : Color.secondary)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}

struct FWCountView: View {
  @Environment(\.widgetFamily) private var family
  let entry: FWEntry

  var body: some View {
    let count = entry.snapshot?.countToday ?? 0
    let overdue = entry.snapshot?.tasks?.overdue ?? 0
    switch family {
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        VStack(spacing: 0) {
          Text("\(count)").font(.title2.weight(.semibold))
          Image(systemName: "checklist").font(.caption2)
        }
      }
    case .accessoryInline:
      Text(String(format: L("%d due today"), count))
    case .accessoryCorner:
      Text("\(count)")
        .font(.title2)
        .widgetLabel(L("Due today"))
    default:
      VStack(alignment: .leading, spacing: 1) {
        Label(L("Due today"), systemImage: "checklist")
          .font(.caption2)
          .foregroundStyle(.secondary)
        Text("\(count)").font(.title.weight(.semibold))
        if overdue > 0 {
          Text(String(format: L("%d overdue"), overdue)).font(.caption2).foregroundStyle(.red)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}

struct FWTimerView: View {
  @Environment(\.widgetFamily) private var family
  let entry: FWEntry

  var body: some View {
    let timer = entry.snapshot?.timer
    let focus = entry.snapshot?.focus
    let focusEnd = focus?.endsAt.flatMap { $0 > entry.date ? $0 : nil }
    switch family {
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        if let start = timer?.startDate {
          Text(start, style: .timer).font(.caption.monospacedDigit()).multilineTextAlignment(.center)
        } else if let focusEnd {
          Text(timerInterval: entry.date...focusEnd, countsDown: true).font(.caption.monospacedDigit()).multilineTextAlignment(.center)
        } else {
          Image(systemName: "timer").font(.title2)
        }
      }
    case .accessoryInline:
      if let start = timer?.startDate {
        Text(start, style: .timer)
      } else if let focusEnd {
        Text(timerInterval: entry.date...focusEnd, countsDown: true)
      } else {
        Label(L("No timer running"), systemImage: "timer")
      }
    case .accessoryCorner:
      Image(systemName: timer != nil || focusEnd != nil ? "timer.circle.fill" : "timer")
        .font(.title3)
        .widgetLabel {
          if let start = timer?.startDate { Text(start, style: .timer) } else if let focusEnd { Text(timerInterval: entry.date...focusEnd, countsDown: true) } else { Text(L("Timer")) }
        }
    default:
      VStack(alignment: .leading, spacing: 1) {
        if let timer, let start = timer.startDate {
          Label(timer.title ?? L("Timer"), systemImage: "timer").font(.caption2).lineLimit(1)
          Text(start, style: .timer).font(.title3.monospacedDigit())
        } else if let focus, let focusEnd {
          Label(focus.isBreak ? L("Break") : L("Focus"), systemImage: "brain.head.profile").font(.caption2)
          Text(timerInterval: entry.date...focusEnd, countsDown: true).font(.title3.monospacedDigit())
        } else {
          Label(L("Timer"), systemImage: "timer").font(.caption2).foregroundStyle(.secondary)
          Text(L("No timer running")).font(.headline)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}

struct FWEventView: View {
  @Environment(\.widgetFamily) private var family
  let entry: FWEntry

  var body: some View {
    let event = entry.snapshot?.nextEvent(now: entry.date)
    let time = event.map { event -> String in
      if event.allDay == true { return L("All day") }
      return event.startDate.map(FWFormat.time) ?? ""
    } ?? ""
    switch family {
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        VStack(spacing: 0) {
          Image(systemName: event?.joinUrl != nil ? "video" : "calendar").font(.caption)
          Text(time).font(.caption2).minimumScaleFactor(0.6)
        }
      }
    case .accessoryInline:
      if let event {
        Text(time + " " + (event.title ?? ""))
      } else {
        Label(L("No more events today"), systemImage: "calendar")
      }
    case .accessoryCorner:
      Image(systemName: "calendar")
        .font(.title3)
        .widgetLabel(event.map { time + " " + ($0.title ?? "") } ?? L("No events"))
    default:
      VStack(alignment: .leading, spacing: 1) {
        Label(time.isEmpty ? L("Calendar") : time, systemImage: event?.joinUrl != nil ? "video" : "calendar")
          .font(.caption2)
          .foregroundStyle(.secondary)
        Text(event?.title ?? L("No more events today"))
          .font(.headline)
          .lineLimit(2)
        if let location = event?.location, !location.isEmpty {
          Text(location).font(.caption2).lineLimit(1)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}
