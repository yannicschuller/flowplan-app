import AppIntents
import Foundation

// Siri, Shortcuts and the Action button (Apple Watch Ultra: Settings →
// Action Button → Shortcut) on the watch: a new task, a note into the
// inbox, start and stop the timer, focus, tick off the next task. They run
// in the watch app and go through its queue like a tap (WatchModel.swift):
// saved at once, sent through the iPhone or straight to the instance.
// The phrases are in AppShortcuts.strings (plugins/with-watch.js).

enum FWIntentError: Error, CustomLocalizedStringResourceConvertible {
  case notConnected
  case nothing(String)

  var localizedStringResource: LocalizedStringResource {
    switch self {
    case .notConnected: return "Connect the watch in Flowplan on your iPhone first."
    case .nothing(let message): return "\(message)"
    }
  }
}

@MainActor
private func connectedModel() throws -> FWModel {
  let model = FWModel.shared
  model.reload()
  guard model.profileId != nil, model.link != .notPaired || model.snapshot != nil else { throw FWIntentError.notConnected }
  return model
}

struct FWNewTaskIntent: AppIntent {
  static var title: LocalizedStringResource = "New task"
  static var description = IntentDescription("Adds a task in Flowplan. Say when it is due, like “tomorrow 3pm”.")

  @Parameter(title: "Task", requestValueDialog: "What's the task?")
  var text: String

  init() {}

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let model = try connectedModel()
    let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
    if clean.isEmpty { throw $text.needsValueError("What's the task?") }
    model.capture(clean, target: "task")
    return .result(dialog: "Task saved")
  }
}

struct FWCaptureIntent: AppIntent {
  static var title: LocalizedStringResource = "Capture a note"
  static var description = IntentDescription("Saves a note to your Flowplan inbox.")

  @Parameter(title: "Note", requestValueDialog: "What should the note say?")
  var text: String

  init() {}

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let model = try connectedModel()
    let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
    if clean.isEmpty { throw $text.needsValueError("What should the note say?") }
    model.capture(clean, target: "inbox")
    return .result(dialog: "Saved to the inbox")
  }
}

struct FWTickNextTaskIntent: AppIntent {
  static var title: LocalizedStringResource = "Tick off the next task"
  static var description = IntentDescription("Marks your next task due today as done.")

  init() {}

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let model = try connectedModel()
    guard let task = model.doneNext() else { throw FWIntentError.nothing(L("Nothing due today.")) }
    return .result(dialog: "Done: \(task.title ?? "")")
  }
}

struct FWStartTimerIntent: AppIntent {
  static var title: LocalizedStringResource = "Start the timer"
  static var description = IntentDescription("Starts the timer you used last in Flowplan.")

  init() {}

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let model = try connectedModel()
    if model.snapshot?.timer != nil { return .result(dialog: "The timer is running") }
    guard let recent = model.snapshot?.recentTimers?.first else { throw FWIntentError.nothing(L("Start a timer in Flowplan once; it shows up here.")) }
    model.startTimer(recent)
    return .result(dialog: "Timer started: \(recent.title ?? "")")
  }
}

struct FWStopTimerIntent: AppIntent {
  static var title: LocalizedStringResource = "Stop the timer"
  static var description = IntentDescription("Stops the running timer in Flowplan.")

  init() {}

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let model = try connectedModel()
    guard model.snapshot?.timer != nil else { throw FWIntentError.nothing(L("No timer is running.")) }
    model.stopTimer()
    return .result(dialog: "Timer stopped")
  }
}

struct FWStartFocusIntent: AppIntent {
  static var title: LocalizedStringResource = "Start focus"
  static var description = IntentDescription("Starts a focus session with a break afterwards.")

  @Parameter(title: "Minutes", default: 25, inclusiveRange: (1, 180))
  var minutes: Int

  init() {}

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let model = try connectedModel()
    model.startFocus(minutes: minutes)
    return .result(dialog: "Focus started")
  }
}

struct FWWatchShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(intent: FWNewTaskIntent(), phrases: ["New task in \(.applicationName)", "Add a task in \(.applicationName)"], shortTitle: "New task", systemImageName: "checklist")
    AppShortcut(intent: FWCaptureIntent(), phrases: ["Capture in \(.applicationName)", "Note in \(.applicationName)"], shortTitle: "Capture", systemImageName: "tray.and.arrow.down")
    AppShortcut(intent: FWTickNextTaskIntent(), phrases: ["Tick off my next task in \(.applicationName)"], shortTitle: "Next task done", systemImageName: "checkmark.circle")
    AppShortcut(intent: FWStartTimerIntent(), phrases: ["Start the timer in \(.applicationName)"], shortTitle: "Start timer", systemImageName: "play.circle")
    AppShortcut(intent: FWStopTimerIntent(), phrases: ["Stop the timer in \(.applicationName)"], shortTitle: "Stop timer", systemImageName: "stop.circle")
    AppShortcut(intent: FWStartFocusIntent(), phrases: ["Start focus in \(.applicationName)"], shortTitle: "Focus", systemImageName: "brain.head.profile")
  }
}
