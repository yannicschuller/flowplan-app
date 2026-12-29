import Foundation
import UserNotifications

// The Notification Service Extension FlowplanNotifications (plugins/
// with-notification-service.js): every alert through the Flowplan push relay
// arrives with mutable-content, a placeholder text and the encrypted payload
// in `fp` (PROTOCOL.md §3; the placeholder as FP_PUSH_TITLE / FP_PUSH_BODY of
// the app's Localizable.strings, §6.8). Here – on the device, in the App Group – the
// payload is decrypted with the profile's key (PushShared.swift) and becomes
// title, text, buttons (category) and the data the app and its buttons read
// (userInfo["body"]: url, notificationId, origin). Whatever does not decrypt
// or check out stays a placeholder ("New notification") without buttons and
// without a link – never a plaintext from outside the encryption.
final class NotificationService: UNNotificationServiceExtension {
  private let lock = NSLock()
  private var handler: ((UNNotificationContent) -> Void)?
  private var fallback: UNNotificationContent?

  override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
    // Not from the relay (no `fp`): left as it came.
    guard let payload = request.content.userInfo["fp"] as? String else {
      contentHandler(request.content)
      return
    }
    let placeholder = FPNotificationContent.placeholder(from: request.content)
    lock.lock()
    handler = contentHandler
    fallback = placeholder
    lock.unlock()
    let result = FPNotificationContent.decrypted(payload, from: request.content) ?? placeholder
    finish(with: result)
  }

  // Time is up (about 30 seconds): the placeholder.
  override func serviceExtensionTimeWillExpire() {
    lock.lock()
    let content = fallback
    lock.unlock()
    if let content = content { finish(with: content) }
  }

  private func finish(with content: UNNotificationContent) {
    lock.lock()
    let deliver = handler
    handler = nil
    fallback = nil
    lock.unlock()
    deliver?(content)
  }
}

enum FPNotificationContent {
  /// "Flowplan" – "New notification" in the phone's language, no buttons, no
  /// link, no ciphertext left in it.
  static func placeholder(from original: UNNotificationContent) -> UNNotificationContent {
    let content = (original.mutableCopy() as? UNMutableNotificationContent) ?? UNMutableNotificationContent()
    content.title = "Flowplan"
    content.subtitle = ""
    content.body = placeholderText()
    content.categoryIdentifier = ""
    content.userInfo = [:]
    return content
  }

  static func decrypted(_ payload: String, from original: UNNotificationContent) -> UNNotificationContent? {
    guard let opened = FPPushCrypto.open(payload) else { return nil }
    guard let message = FPPushMessage.parse(opened.plaintext, origin: opened.key.origin) else { return nil }
    // Shown before (the relay repeating a message): its content not again.
    // Without Apple's filtering entitlement the extension cannot drop a
    // notification, so it stays the placeholder.
    if FPPushSeen.again(message.id, origin: message.origin) { return nil }
    let content = (original.mutableCopy() as? UNMutableNotificationContent) ?? UNMutableNotificationContent()
    content.title = message.title
    content.subtitle = ""
    content.body = message.body
    // Buttons only from the encrypted category (NotificationActions.swift
    // answers them with the notification's id).
    content.categoryIdentifier = message.category ?? ""
    content.userInfo = message.userInfo
    // Stacked by conversation or workspace (FPNotificationThread, flowplan#1467),
    // set first: the sender's version below is a copy and keeps it.
    content.threadIdentifier = FPNotificationThread.of(message) ?? ""
    // A chat message or mention: from its sender (Conversation.swift).
    return FPConversation.communication(content, data: message.data, profile: opened.key.profile)
  }

  static func placeholderText() -> String {
    let preferred = Locale.preferredLanguages.first?.lowercased() ?? "en"
    let language = preferred.prefix(2)
    switch language {
    case "de": return "Neue Mitteilung"
    case "es": return "Nueva notificación"
    case "fr": return "Nouvelle notification"
    case "hi": return "नई सूचना"
    case "pl": return "Nowe powiadomienie"
    case "pt" where preferred.hasPrefix("pt-br"): return "Nova notificação"
    case "pt": return "Nova notificação"
    case "ru": return "Новое уведомление"
    // Simplified (zh-Hans) and Traditional (zh-Hant) Chinese, as the app.
    case "zh" where preferred.hasPrefix("zh-hans"): return "新通知"
    case "zh" where preferred.hasPrefix("zh-hant"): return "新通知"
    default: return "New notification"
    }
  }
}

/// Which notifications iOS stacks together (flowplan#1467): the messages of
/// one chat conversation, or the notifications of one workspace – the same
/// rules as src/notification-group.ts, with the instance's origin in front so
/// two profiles never share a thread.
enum FPNotificationThread {
  // src/notification-group.ts GROUP_HINT and CHAT_PATH.
  static let hint = try! NSRegularExpression(pattern: "^[A-Za-z0-9_.:-]{1,64}$")
  static let chat = try! NSRegularExpression(pattern: "^/#chat/([A-Za-z0-9_-]{1,64})(?:[/?]|$)")

  static func of(_ message: FPPushMessage) -> String? {
    guard !message.origin.isEmpty else { return nil }
    if let group = message.data["group"] as? String, matches(hint, group) {
      return "\(message.origin)|\(group)"
    }
    guard let path = message.path else { return nil }
    let range = NSRange(path.startIndex..., in: path)
    guard let match = chat.firstMatch(in: path, range: range), let id = Range(match.range(at: 1), in: path) else { return nil }
    return "\(message.origin)|chat:\(path[id])"
  }

  private static func matches(_ expression: NSRegularExpression, _ text: String) -> Bool {
    // The whole text (NSRegularExpression's "$" would also stop before a final line break).
    let whole = NSRange(text.startIndex..., in: text)
    return expression.firstMatch(in: text, range: whole)?.range == whole
  }
}
