import AVFAudio
import CallKit
import FlowplanPush
import Foundation
import PushKit
import UIKit
import WebKit

/// Calls on the iPhone and iPad (flowplan#955): CallKit for the system's call screen, the lock
/// screen, the headset's buttons and the audio in the background, and PushKit for rings while the
/// app is not running.
///
/// - PushKit: the VoIP token goes to JavaScript (registered with the push relay together with the
///   APNs token, relay PROTOCOL.md §6.12). A VoIP push is a ring of Flowplan's `call_ring`: its
///   `fp` is decrypted with the relay's keys (FlowplanPushOpen) and reported to CallKit at once –
///   Apple ends an app that receives a VoIP push without reporting a call, so a ring that does not
///   decrypt is reported and ended right away.
/// - CallKit: answering, declining, ending and muting go to JavaScript as events
///   (src/native/calls.ts); what happened before JavaScript ran (the app started by the ring) waits
///   in `pending`.
/// - The audio session belongs to CallKit: its activation is passed on to WebRTC by JavaScript
///   (RTCAudioSession.audioSessionDidActivate of @livekit/react-native-webrtc).
final class FPCalls: NSObject, PKPushRegistryDelegate, CXProviderDelegate {
  static let shared = FPCalls()

  private var registry: PKPushRegistry?
  private lazy var provider: CXProvider = {
    let configuration = CXProviderConfiguration()
    configuration.supportsVideo = true
    configuration.maximumCallGroups = 2
    configuration.maximumCallsPerCallGroup = 1
    configuration.supportedHandleTypes = [.generic]
    // Calls of Flowplan are not phone calls: not in the phone app's recents.
    configuration.includesCallsInRecents = false
    if let image = UIImage(named: "CallKitIcon"), let data = image.pngData() {
      configuration.iconTemplateImageData = data
    }
    let provider = CXProvider(configuration: configuration)
    provider.setDelegate(self, queue: nil)
    return provider
  }()
  private let controller = CXCallController()

  /// key (the call's id, or "conversation:<id>") ↔ CallKit's UUID.
  private var uuids: [String: UUID] = [:]
  private var keys: [UUID: String] = [:]
  /// Rings and answers JavaScript has not taken yet.
  private(set) var pendingRings: [[String: Any]] = []
  private(set) var pendingAnswers: [String] = []
  private(set) var voipToken: String?

  /// Set by the module while JavaScript listens.
  var emit: ((String, [String: Any]) -> Void)?

  func start() {
    guard registry == nil else { return }
    let registry = PKPushRegistry(queue: .main)
    registry.delegate = self
    registry.desiredPushTypes = [.voIP]
    self.registry = registry
    _ = provider
  }

  private func send(_ event: String, _ body: [String: Any]) {
    if Thread.isMainThread { emit?(event, body) } else { DispatchQueue.main.async { self.emit?(event, body) } }
  }

  private func uuid(for key: String) -> UUID {
    if let existing = uuids[key] { return existing }
    let fresh = UUID()
    uuids[key] = fresh
    keys[fresh] = key
    return fresh
  }

  private func forget(_ uuid: UUID) {
    if let key = keys.removeValue(forKey: uuid) { uuids.removeValue(forKey: key) }
  }

  // MARK: PushKit

  func pushRegistry(_ registry: PKPushRegistry, didUpdate credentials: PKPushCredentials, for type: PKPushType) {
    guard type == .voIP else { return }
    let token = credentials.token.map { String(format: "%02x", $0) }.joined()
    voipToken = token
    send("onVoipToken", ["token": token])
  }

  func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
    guard type == .voIP else { return }
    voipToken = nil
    send("onVoipToken", ["token": NSNull()])
  }

  func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload, for type: PKPushType, completion: @escaping () -> Void) {
    guard type == .voIP else { return completion() }
    let fp = payload.dictionaryPayload["fp"] as? String
    let ring = fp.flatMap { FlowplanPushOpen.ring($0) }
    let call = (ring?["call"] as? String).flatMap { FPCalls.isUuid($0) ? $0.lowercased() : nil }
    let url = ring?["url"] as? String
    let conversation = url.flatMap { FPCalls.conversation(of: $0) }
    let key = call ?? conversation.map { "conversation:\($0)" } ?? "unknown:\(UUID().uuidString)"
    let sentAt = (ring?["sentAt"] as? Double) ?? Date().timeIntervalSince1970
    let fresh = Date().timeIntervalSince1970 - sentAt < 60
    let caller = FPCalls.clean((ring?["by"] as? String) ?? (ring?["title"] as? String) ?? "Flowplan")
    let update = CXCallUpdate()
    update.remoteHandle = CXHandle(type: .generic, value: caller.isEmpty ? "Flowplan" : caller)
    update.localizedCallerName = caller.isEmpty ? "Flowplan" : caller
    update.hasVideo = false
    update.supportsHolding = false
    update.supportsGrouping = false
    update.supportsUngrouping = false
    update.supportsDTMF = false
    let id = uuid(for: key)
    provider.reportNewIncomingCall(with: id, update: update) { [weak self] error in
      guard let self = self else { return completion() }
      if error != nil || ring == nil || !fresh || (call == nil && conversation == nil) {
        // Apple's rule is met; a ring that cannot be answered ends at once.
        self.provider.reportCall(with: id, endedAt: Date(), reason: error == nil ? .failed : .remoteEnded)
        self.forget(id)
        return completion()
      }
      var event = ring ?? [:]
      event["key"] = key
      self.pendingRings.append(event)
      if self.pendingRings.count > 5 { self.pendingRings.removeFirst() }
      self.send("onRing", event)
      completion()
    }
  }

  // MARK: What JavaScript asks for

  func takePending() -> [String: Any] {
    let out: [String: Any] = ["rings": pendingRings, "answers": pendingAnswers]
    pendingRings = []
    pendingAnswers = []
    return out
  }

  /// A call joined from the app (the page's call button, a link): CallKit learns of it as
  /// outgoing, so the audio goes on in the background and the system knows a call runs.
  func startOutgoing(key: String, title: String, video: Bool) {
    let id = uuid(for: key)
    let handle = CXHandle(type: .generic, value: title.isEmpty ? "Flowplan" : title)
    let action = CXStartCallAction(call: id, handle: handle)
    action.isVideo = video
    controller.request(CXTransaction(action: action)) { [weak self] error in
      if error == nil { self?.provider.reportOutgoingCall(with: id, startedConnectingAt: Date()) }
    }
  }

  func connected(key: String) {
    guard let id = uuids[key] else { return }
    provider.reportOutgoingCall(with: id, connectedAt: Date())
  }

  /// The call ended in the app or on the server: CallKit ends it without asking back.
  func ended(key: String, reason: String) {
    guard let id = uuids[key] else { return }
    let why: CXCallEndedReason
    switch reason {
    case "unanswered": why = .unanswered
    case "declined": why = .declinedElsewhere
    case "answeredElsewhere": why = .answeredElsewhere
    case "failed": why = .failed
    default: why = .remoteEnded
    }
    if reason == "local" {
      controller.request(CXTransaction(action: CXEndCallAction(call: id))) { _ in }
    } else {
      provider.reportCall(with: id, endedAt: Date(), reason: why)
    }
    forget(id)
  }

  func setMuted(key: String, muted: Bool) {
    guard let id = uuids[key] else { return }
    controller.request(CXTransaction(action: CXSetMutedCallAction(call: id, muted: muted))) { _ in }
  }

  func setVideo(key: String, video: Bool) {
    guard let id = uuids[key] else { return }
    let update = CXCallUpdate()
    update.hasVideo = video
    provider.reportCall(with: id, updated: update)
  }

  // MARK: CallKit

  func providerDidReset(_ provider: CXProvider) {
    for key in uuids.keys { send("onEnd", ["key": key]) }
    uuids.removeAll()
    keys.removeAll()
  }

  func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
    guard let key = keys[action.callUUID] else { return action.fail() }
    pendingAnswers.append(key)
    send("onAnswer", ["key": key])
    action.fulfill()
  }

  func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
    if let key = keys[action.callUUID] {
      pendingAnswers.removeAll { $0 == key }
      send("onEnd", ["key": key])
      forget(action.callUUID)
    }
    action.fulfill()
  }

  func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
    if let key = keys[action.callUUID] { send("onMute", ["key": key, "muted": action.isMuted]) }
    action.fulfill()
  }

  func provider(_ provider: CXProvider, perform action: CXStartCallAction) {
    action.fulfill()
  }

  func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
    send("onAudioSession", ["active": true])
  }

  func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
    send("onAudioSession", ["active": false])
  }

  // MARK: The window's session for the app's own call requests

  /// The web view's cookies for exactly this origin as one Cookie header (src/calls/network.ts):
  /// host-only cookies of the host, domain cookies that cover it, secure ones only over https.
  static func cookieHeader(origin: String, completion: @escaping (String?) -> Void) {
    guard let url = URL(string: origin), let host = url.host?.lowercased() else { return completion(nil) }
    let secure = url.scheme == "https"
    DispatchQueue.main.async {
      WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
        let matching = cookies.filter { cookie in
          if cookie.isSecure && !secure { return false }
          if let expires = cookie.expiresDate, expires < Date() { return false }
          let domain = cookie.domain.lowercased()
          if domain.hasPrefix(".") { return host == String(domain.dropFirst()) || host.hasSuffix(domain) }
          return host == domain
        }
        completion(matching.isEmpty ? nil : matching.map { "\($0.name)=\($0.value)" }.joined(separator: "; "))
      }
    }
  }

  // MARK: Checks

  static func isUuid(_ value: String) -> Bool {
    return value.range(of: "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$", options: .regularExpression) != nil
  }

  static func conversation(of path: String) -> String? {
    guard let range = path.range(of: "#chat/") else { return nil }
    let id = String(path[range.upperBound...])
    return isUuid(id) ? id.lowercased() : nil
  }

  static func clean(_ text: String) -> String {
    let scalars = text.unicodeScalars.filter { $0.value >= 0x20 && $0.value != 0x7F }
    return String(String.UnicodeScalarView(scalars)).trimmingCharacters(in: .whitespacesAndNewlines).prefix(100).description
  }
}
