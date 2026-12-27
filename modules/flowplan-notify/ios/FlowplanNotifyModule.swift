import ExpoModulesCore
import Foundation
import UserNotifications

/// What the app hands to the notification buttons (NotificationActions.swift):
/// the session they act with and the texts of the "did not work" notification.
public class FlowplanNotifyModule: Module {
  public func definition() -> ModuleDefinition {
    Name("FlowplanNotify")

    // Instance, device token and language; nil (or no token): signed out,
    // the buttons answer with "did not work".
    Function("setSession") { (session: [String: Any]?) -> Bool in
      guard let session = session,
            let server = session["server"] as? String,
            let token = session["token"] as? String,
            !token.isEmpty else {
        return FPNotifyKeychain.save(nil)
      }
      let lang = session["lang"] as? String ?? "en"
      // The profile's custom headers (flowplan#860), checked by the app.
      var headers: [String: String] = [:]
      for (name, value) in (session["headers"] as? [String: Any]) ?? [:] {
        if let text = value as? String, !name.isEmpty, !text.isEmpty, headers.count < 10 { headers[name] = text }
      }
      return FPNotifyKeychain.save(FPNotifySession(server: server, token: token, lang: lang, headers: headers.isEmpty ? nil : headers))
    }

    // Whether notifications are allowed: "granted", "denied" or
    // "undetermined". Asked without waiting on the thread – expo-notifications
    // waits for the answer on the queue every Expo module shares, and a system
    // that never answers (the simulators with iOS 27) stopped the offline
    // copy's files with it.
    AsyncFunction("permission") { (promise: Promise) in
      UNUserNotificationCenter.current().getNotificationSettings { settings in
        switch settings.authorizationStatus {
        case .authorized: promise.resolve("granted")
        case .denied: promise.resolve("denied")
        default: promise.resolve("undetermined")
        }
      }
    }

    Function("setTexts") { (texts: [String: String]) in
      UserDefaults.standard.set(texts, forKey: FPNotificationActions.textsKey)
    }
  }
}
