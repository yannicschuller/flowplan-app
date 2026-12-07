import Foundation

/// The notifications between the extension and the app across processes (the names
/// @livekit/react-native-webrtc's screen capturer listens for).
enum FPBDarwinNotifications {
  static let started = "iOS_BroadcastStarted"
  static let stopped = "iOS_BroadcastStopped"

  static func post(_ name: String) {
    CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), CFNotificationName(rawValue: name as CFString), nil, nil, true)
  }
}
