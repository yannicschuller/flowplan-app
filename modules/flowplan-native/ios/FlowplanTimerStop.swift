import ActivityKit
import ExpoModulesCore
import Foundation
import UIKit
import UserNotifications
import os

// "Stop" in the running timer's Live Activity (flowplan#1165, src/timer-stop.ts).
//
// The button is expo-widgets' (src/widgets/ios.tsx, target "stop"): its App Intent is a
// LiveActivityIntent, which iOS runs in the app's process – also when the app was not running –
// and which only posts "onExpoWidgetsUserInteraction" (expo-widgets' WidgetsEvents.swift). This
// answers it here in Swift, because the app's JavaScript may not be running: the same request as
// the "Time" widget's and the control's stop (FPWidgets.run, WidgetShared.swift: the widgets'
// session, POST /api/mobile/widgets/action { action: "timer.stop" } with an Idempotency-Key, the
// widgets reloaded). Then
// - stopped: the timer's Live Activity ends at once, and a running app follows (onTimerStop);
// - not stopped (offline, an error, signed out): the Live Activity stays and a notification says
//   so; tapping it opens the timer's page.

/// expo-widgets' attributes of its Live Activities (node_modules/expo-widgets/ios/Widgets/
/// WidgetLiveActivity.swift). ActivityKit knows an activity's attributes by the type's name and
/// shape – the widget extension has its own copy too –, so this finds the activities expo-widgets
/// started. Keep it the same as expo-widgets'.
struct LiveActivityAttributes: ActivityAttributes {
  var url: String?

  public struct ContentState: Codable, Hashable {
    var name: String
    var props: String?
  }
}

enum FPTimerStop {
  /// The Live Activity's view (src/widgets/ios.tsx timerActivity) and the widget kind of the
  /// "Time" widget (SuiteIntents.swift FPWidgetKind.time), which reloads first.
  static let view = "FlowplanTimer"
  static let timeWidget = "FlowplanTime"
  /// expo-widgets' notification for a tapped button (WidgetsModule.swift onUserInteraction).
  static let interaction = Notification.Name("onExpoWidgetsUserInteraction")
  /// Posted when done, for FlowplanNativeModule's onTimerStop: userInfo ["ok": Bool].
  static let done = Notification.Name("FlowplanTimerStopped")
  /// The failure notification's texts in the app's language (setTimerStopTexts).
  static let textsKey = "FlowplanTimerStopTexts"
  static let log = OSLog(subsystem: "app.flowplan.mobile", category: "widgets")

  private static var observer: NSObjectProtocol?
  // Only on the main thread.
  private static var stopping = false

  /// At launch (FlowplanNativeAppDelegate): before iOS runs the intent that started the app.
  static func observe() {
    if observer != nil { return }
    // Without a queue the block runs while the intent posts; the work starts on the main thread.
    observer = NotificationCenter.default.addObserver(forName: interaction, object: nil, queue: nil) { note in
      guard let data = note.userInfo?["eventData"] as? [String: Any],
            data["source"] as? String == view,
            data["target"] as? String == "stop" else { return }
      DispatchQueue.main.async { stop() }
    }
  }

  static func stop() {
    if stopping { return }
    stopping = true
    os_log("Timer stop from the Live Activity", log: log, type: .default)
    // The intent has returned: the app keeps running until the instance answered.
    let background = FPTimerStopBackground()
    background.begin()
    let link = timerLink()
    Task {
      let ok: Bool = await FPWidgets.run("timer.stop", [:], item: FPActions.timerStopID, kind: timeWidget)
      if ok {
        await endActivities()
      } else {
        failed(link: link)
      }
      await MainActor.run {
        stopping = false
        NotificationCenter.default.post(name: done, object: nil, userInfo: ["ok": ok])
        background.end()
      }
    }
  }

  private static func timerActivities() -> [Activity<LiveActivityAttributes>] {
    Activity<LiveActivityAttributes>.activities.filter { $0.content.state.name == view }
  }

  /// The timer's page, for the failure notification (the app opens paths, notifications.ts).
  private static func timerLink() -> String? {
    guard let url = timerActivities().first?.attributes.url,
          let components = URLComponents(string: url),
          let path = components.queryItems?.first(where: { $0.name == "path" })?.value,
          path.hasPrefix("/") else { return nil }
    return path
  }

  /// Gone at once, as the app ends it (sync.ts updateTimer, "immediate").
  private static func endActivities() async {
    for activity in timerActivities() {
      await activity.end(nil, dismissalPolicy: .immediate)
    }
  }

  private static func failed(link: String?) {
    let texts = UserDefaults.standard.dictionary(forKey: textsKey) as? [String: String] ?? [:]
    let content = UNMutableNotificationContent()
    content.title = texts["title"] ?? "Timer not stopped"
    content.body = texts["body"] ?? "The timer is still running. Open Flowplan to stop it."
    if let link {
      content.userInfo = ["url": link]
    }
    let request = UNNotificationRequest(identifier: "flowplan-timer-stop-failed", content: content, trigger: nil)
    UNUserNotificationCenter.current().add(request) { _ in }
  }

  static func setTexts(_ texts: [String: String]) {
    let kept = texts.filter { ["title", "body"].contains($0.key) && !$0.value.isEmpty }
    if UserDefaults.standard.dictionary(forKey: textsKey) as? [String: String] == kept { return }
    UserDefaults.standard.set(kept, forKey: textsKey)
  }
}

/// Keeps the app running until the instance answered (at most the time iOS grants a background
/// task); like flowplan-notify's FPBackgroundTask.
final class FPTimerStopBackground: @unchecked Sendable {
  private var identifier: UIBackgroundTaskIdentifier = .invalid

  func begin() {
    identifier = UIApplication.shared.beginBackgroundTask(withName: "FlowplanTimerStop") { [weak self] in
      self?.end()
    }
  }

  func end() {
    if identifier == .invalid { return }
    UIApplication.shared.endBackgroundTask(identifier)
    identifier = .invalid
  }
}

/// Starts listening for the Live Activity's "Stop" as the app launches – also a launch in the
/// background for that very button.
public class FlowplanNativeAppDelegate: ExpoAppDelegateSubscriber {
  public func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    FPTimerStop.observe()
    // The Apple Watch app's requests wake the app in the background
    // (FlowplanWatchBridge.swift): the session is active from the launch.
    FPWatchBridge.shared.activate()
    return true
  }
}
