import Foundation

/// The relay's decryption for other parts of the app (flowplan#955): the call module
/// (modules/flowplan-calls) opens the payload of a VoIP push – a ring – before it reports the
/// call to CallKit. The same keys and checks as the Notification Service Extension
/// (PushShared.swift); nil for anything that does not decrypt or check out.
public enum FlowplanPushOpen {
  /// The checked message: title, body, id, origin, sentAt and its data (the ring's call,
  /// context and caller). A message shown before (the relay repeating it) is nil.
  public static func ring(_ payload: String, now: Date = Date()) -> [String: Any]? {
    guard let opened = FPPushCrypto.open(payload) else { return nil }
    guard let message = FPPushMessage.parse(opened.plaintext, origin: opened.key.origin, now: now) else { return nil }
    let sentAt = ((try? JSONSerialization.jsonObject(with: opened.plaintext)) as? [String: Any])?["sentAt"] as? NSNumber
    if FPPushSeen.again(message.id, origin: message.origin) { return nil }
    var out = message.data
    out["title"] = message.title
    out["body"] = message.body
    out["notificationId"] = message.id
    out["origin"] = message.origin
    if let path = message.path { out["url"] = path }
    out["sentAt"] = sentAt?.doubleValue ?? now.timeIntervalSince1970
    return out
  }
}
