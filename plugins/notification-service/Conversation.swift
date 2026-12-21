import Foundation
import Intents
import UIKit
import UserNotifications

// Chat messages and chat mentions as communication notifications
// (flowplan#1468): a decrypted relay message whose data carries `chat` (the
// instance's lib/push-conversation.ts) becomes a notification from its
// sender – their name and picture, the conversation's name for a group –
// through an incoming INSendMessageIntent (plugins/with-notification-
// service.js adds IntentsSupported, the app's NSUserActivityTypes and the
// Communication Notifications entitlement).
//
// - Only from data decrypted here: the picture is drawn from the sender's
//   name on the device, nothing is fetched. End-to-end encrypted
//   conversations never carry `chat` (the instance cannot read them).
// - Profiles stay apart: the conversation and the people carry the profile
//   whose key opened the message.
// - Whatever does not check out or fails keeps the notification as it is.
enum FPConversation {
  struct Chat {
    let id: String
    let message: String
    let title: String?
    let group: Bool
    let sender: String
    let senderId: String?
    let text: String?
  }

  static func isUUID(_ value: String) -> Bool {
    guard value.count == 36 else { return false }
    let allowed = CharacterSet(charactersIn: "0123456789abcdef-")
    return value.unicodeScalars.allSatisfy { allowed.contains($0) }
  }

  static func isSenderId(_ value: String) -> Bool {
    guard !value.isEmpty, value.count <= 64 else { return false }
    let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-")
    return value.unicodeScalars.allSatisfy { allowed.contains($0) }
  }

  /// The `chat` object of a decrypted message, checked like the rest of it.
  static func parse(_ value: Any?) -> Chat? {
    guard let object = value as? [String: Any],
          let id = object["id"] as? String, isUUID(id),
          let message = object["message"] as? String, isUUID(message),
          let rawSender = object["sender"] as? String else { return nil }
    let sender = FPPushMessage.clean(rawSender, max: 80)
    guard !sender.isEmpty else { return nil }
    let title = (object["title"] as? String).map { FPPushMessage.clean($0, max: 80) }.flatMap { $0.isEmpty ? nil : $0 }
    let senderId = (object["senderId"] as? String).flatMap { isSenderId($0) ? $0 : nil }
    let text = (object["text"] as? String).map { FPPushMessage.clean($0, max: 1000) }.flatMap { $0.isEmpty ? nil : $0 }
    let group = (object["group"] as? NSNumber).map { $0.boolValue } ?? false
    return Chat(id: id, message: message, title: title, group: group, sender: sender, senderId: senderId, text: text)
  }

  /// The content as a communication notification, or `content` unchanged.
  static func communication(_ content: UNMutableNotificationContent, data: [String: Any], profile: String) -> UNNotificationContent {
    // iOS 15 and newer (the extension's deployment target is 16.4).
    guard let chat = parse(data["chat"]) else { return content }
    let senderKey = "\(profile):" + (chat.senderId ?? "name:\(chat.sender)")
    let sender = INPerson(
      personHandle: INPersonHandle(value: senderKey, type: .unknown),
      nameComponents: nil,
      displayName: chat.sender,
      image: initials(chat.sender, key: senderKey).map { INImage(imageData: $0) },
      contactIdentifier: nil,
      customIdentifier: senderKey
    )
    let me = INPerson(
      personHandle: INPersonHandle(value: "\(profile):me", type: .unknown),
      nameComponents: nil, displayName: nil, image: nil, contactIdentifier: nil, customIdentifier: nil, isMe: true
    )
    let conversation = "chat:\(profile):\(chat.id)"
    let groupName = chat.group ? INSpeakableString(spokenPhrase: chat.title ?? chat.sender) : nil
    let intent = INSendMessageIntent(
      // iOS shows the name of a group only with two recipients or more.
      recipients: chat.group ? [me, sender] : nil,
      outgoingMessageType: .outgoingMessageText,
      content: chat.text ?? content.body,
      speakableGroupName: groupName,
      conversationIdentifier: conversation,
      serviceName: nil,
      sender: sender,
      attachments: nil
    )
    if chat.group, let image = initials(chat.title ?? chat.sender, key: conversation) {
      intent.setImage(INImage(imageData: image), forParameterNamed: \.speakableGroupName)
    }
    let interaction = INInteraction(intent: intent, response: nil)
    interaction.direction = .incoming
    interaction.donate(completion: nil)
    // The message's own text rather than "Ed wrote to you" – only together
    // with the sender: the plain notification keeps the sentence naming them.
    let spoken = (content.mutableCopy() as? UNMutableNotificationContent) ?? content
    if let text = chat.text { spoken.body = text }
    do {
      return try spoken.updating(from: intent)
    } catch {
      // Without the entitlement (a build without the capability) or
      // refused: the plain notification.
      return content
    }
  }

  /// Up to two letters: the first of the first and of the last word.
  static func letters(_ name: String) -> String {
    let words = name.components(separatedBy: CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: ",")))
      .map { $0.trimmingCharacters(in: CharacterSet(charactersIn: "#@")) }
      .filter { !$0.isEmpty }
    guard let first = words.first else { return "?" }
    let picks = words.count > 1 ? [first, words[words.count - 1]] : [first]
    return picks.compactMap { $0.first.map(String.init) }.joined().uppercased()
  }

  // Calm tones that carry white text; the same as on Android (Conversations.kt).
  static let colors: [UInt32] = [0x4146E6, 0x1F6FEB, 0x0F7F85, 0x2F855A, 0xA86B12, 0xC05621, 0xB83280, 0x6B46C1]

  /// A stable index from the key (not hashValue, which changes per launch).
  static func colorIndex(_ key: String) -> Int {
    var hash: UInt32 = 2_166_136_261
    for byte in key.utf8 { hash = (hash ^ UInt32(byte)) &* 16_777_619 }
    return Int(hash % UInt32(colors.count))
  }

  /// The initials on a circle of their colour, as PNG.
  static func initials(_ name: String, key: String) -> Data? {
    let size = CGSize(width: 120, height: 120)
    let rgb = colors[colorIndex(key)]
    let color = UIColor(red: CGFloat((rgb >> 16) & 0xFF) / 255, green: CGFloat((rgb >> 8) & 0xFF) / 255, blue: CGFloat(rgb & 0xFF) / 255, alpha: 1)
    let text = letters(name) as NSString
    let attributes: [NSAttributedString.Key: Any] = [
      .font: UIFont.systemFont(ofSize: 48, weight: .semibold),
      .foregroundColor: UIColor.white,
    ]
    let renderer = UIGraphicsImageRenderer(size: size)
    let image = renderer.image { context in
      color.setFill()
      context.cgContext.fillEllipse(in: CGRect(origin: .zero, size: size))
      let bounds = text.size(withAttributes: attributes)
      text.draw(at: CGPoint(x: (size.width - bounds.width) / 2, y: (size.height - bounds.height) / 2), withAttributes: attributes)
    }
    return image.pngData()
  }
}
