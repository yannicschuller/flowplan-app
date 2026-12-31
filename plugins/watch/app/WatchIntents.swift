import AppIntents
import Foundation

// Siri, Shortcuts and the Action button (Apple Watch Ultra: Settings →
// Action Button → Shortcut) on the watch: a new task, a note into the
// inbox, start and stop the timer, focus, tick off the next task. They run
// in the watch app and go through its queue like a tap (WatchModel.swift):
// kept at once, sent through the iPhone or straight to the instance. They
// say that it is done only when the instance took it (`answer` below).
// The phrases are in AppShortcuts.strings (plugins/with-watch.js).

enum FWIntentError: Error, CustomLocalizedStringResourceConvertible {
  case notConnected
  case nothing(String)
  // Why the instance did not take it.
  case refused(String)

  var localizedStringResource: LocalizedStringResource {
    switch self {
    case .notConnected: return "Connect the watch in Flowplan on your iPhone first."
    case .nothing(let message), .refused(let message): return "\(message)"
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

/// What Siri says of what was just queued, as the app's own screens do
/// (FWOutcomeLine): `dialog` once the instance took it, that it will be sent
/// when no answer came in a few seconds, its reason as an error when it was
/// refused.
@MainActor
private func answer(_ clientId: String?, dialog: IntentDialog) async throws -> IntentDialog {
  guard let clientId else { throw FWIntentError.notConnected }
  switch await FWModel.shared.settled(clientId) {
  case .done: return dialog
  case .waiting: return "Will be sent when connected."
  case .refused(let reason): throw FWIntentError.refused(reason)
  }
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
    let said = try await answer(model.capture(clean, target: "task"), dialog: "Task saved")
    return .result(dialog: said)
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
    let said = try await answer(model.capture(clean, target: "inbox"), dialog: "Saved to the inbox")
    return .result(dialog: said)
  }
}

struct FWTickNextTaskIntent: AppIntent {
  static var title: LocalizedStringResource = "Tick off the next task"
  static var description = IntentDescription("Marks your next task due today as done.")

  init() {}

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    let model = try connectedModel()
    guard let next = model.doneNext() else { throw FWIntentError.nothing(L("Nothing due today.")) }
    let said = try await answer(next.clientId, dialog: "Done: \(next.task.title ?? "")")
    return .result(dialog: said)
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
    let said = try await answer(model.startTimer(recent), dialog: "Timer started: \(recent.title ?? "")")
    return .result(dialog: said)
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
    let said = try await answer(model.stopTimer(), dialog: "Timer stopped")
    return .result(dialog: said)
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
    let said = try await answer(model.startFocus(minutes: minutes), dialog: "Focus started")
    return .result(dialog: said)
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
