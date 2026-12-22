import Foundation
import os
import WatchConnectivity
import WatchKit

// The watch's side of WatchConnectivity (the messages: WatchProtocol.swift,
// the phone's side: modules/flowplan-native/ios/FlowplanWatchBridge.swift).
// The phone pairs and unpairs profiles and sends their names; the watch asks
// it for snapshots and sends it actions while it is reachable, and tells it
// which profiles it holds a token for.
final class FWConnector: NSObject, WCSessionDelegate {
  static let shared = FWConnector()
  static let changed = Notification.Name("FlowplanWatchChanged")

  private var session: WCSession? { WCSession.isSupported() ? WCSession.default : nil }

  func activate() {
    guard let session else { return }
    if session.delegate == nil { session.delegate = self }
    if session.activationState != .activated { session.activate() }
  }

  var reachable: Bool { session?.activationState == .activated && session?.isReachable == true }

  /// A request to the phone with its answer; nil when the phone cannot be asked now.
  func ask(_ message: [String: Any], timeout: TimeInterval = 20) async -> [String: Any]? {
    guard let session, reachable else { return nil }
    return await withCheckedContinuation { (continuation: CheckedContinuation<[String: Any]?, Never>) in
      let once = FWOnce(continuation)
      session.sendMessage(message, replyHandler: { reply in once.resume(reply) }, errorHandler: { error in
        os_log("Phone did not answer: %{public}@", log: fwLog, type: .error, String(describing: error))
        once.resume(nil)
      })
      DispatchQueue.global().asyncAfter(deadline: .now() + timeout) { once.resume(nil) }
    }
  }

  /// What the phone's settings show about this watch.
  func report() {
    guard let session, session.activationState == .activated else { return }
    let device = WKInterfaceDevice.current()
    let profiles = FWKeychain.paired(among: FWCache.profiles().map(\.id))
    let context: [String: Any] = [
      FPWatchKey.installation: FWInstallation.id,
      FPWatchKey.name: device.name,
      FPWatchKey.model: device.model,
      FPWatchKey.appVersion: (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? "",
      FPWatchKey.profiles: profiles,
    ]
    try? session.updateApplicationContext(context)
  }

  // MARK: WCSessionDelegate

  func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
    if activationState == .activated {
      // What the phone sent while the app was not running.
      apply(context: session.receivedApplicationContext)
      report()
    }
  }

  func sessionReachabilityDidChange(_ session: WCSession) {
    NotificationCenter.default.post(name: Self.changed, object: nil)
  }

  func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
    apply(context: applicationContext)
  }

  func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
    guard let profile = FPWatchID.valid(userInfo[FPWatchKey.profile]) else { return }
    switch userInfo[FPWatchKey.kind] as? String {
    case FPWatchKind.pair:
      guard let server = userInfo[FPWatchKey.server] as? String, let token = userInfo[FPWatchKey.token] as? String,
            let entry = userInfo[FPWatchKey.entry] as? String else { return }
      let credential = FWCredential(server: server, token: token, entry: entry, lang: (userInfo[FPWatchKey.lang] as? String) ?? "en", headers: userInfo[FPWatchKey.headers] as? [String: String])
      FWKeychain.save(credential, profile: profile)
      FWKeychain.saveApprovalSecret(userInfo[FPWatchKey.approvalSecret] as? String, profile: profile)
      os_log("Paired with profile %{public}@", log: fwLog, type: .default, profile)
    case FPWatchKind.unpair:
      forget(profile)
    default:
      return
    }
    report()
    NotificationCenter.default.post(name: Self.changed, object: nil)
  }

  private func apply(context: [String: Any]) {
    guard let raw = context[FPWatchKey.profiles] as? [[String: Any]] else { return }
    let list: [FWProfile] = raw.compactMap { entry in
      guard let id = FPWatchID.valid(entry["id"]), let server = entry["server"] as? String else { return nil }
      return FWProfile(
        id: id,
        name: (entry["name"] as? String) ?? "",
        color: (entry["color"] as? String) ?? "#4146e6",
        colorDark: (entry["colorDark"] as? String) ?? "#8f93ff",
        active: (entry["active"] as? Bool) ?? false,
        server: server,
        lang: (entry["lang"] as? String) ?? "en",
        headers: entry["headers"] as? [String: String]
      )
    }
    // Profiles that are gone on the phone go here too, with their tokens.
    for gone in FWCache.profiles() where !list.contains(where: { $0.id == gone.id }) { forget(gone.id) }
    FWCache.saveProfiles(list)
    for profile in list {
      guard var credential = FWKeychain.credential(profile.id) else { continue }
      // Another address: the token belongs to the old instance and never
      // goes to the new one – connect again on the phone.
      if credential.server != profile.server {
        forget(profile.id)
        continue
      }
      // New custom headers or language reach the token.
      if credential.headers != profile.headers || credential.lang != profile.lang {
        credential.headers = profile.headers
        credential.lang = profile.lang
        FWKeychain.save(credential, profile: profile.id)
      }
    }
    report()
    NotificationCenter.default.post(name: Self.changed, object: nil)
  }

  private func forget(_ profile: String) {
    FWKeychain.forget(profile)
    FWCache.clear(profile)
    FWQueue.clear(profile)
  }
}

/// Resumes a continuation once (reply, error or timeout, whichever is first).
final class FWOnce<T>: @unchecked Sendable {
  private var continuation: CheckedContinuation<T, Never>?
  private let lock = NSLock()

  init(_ continuation: CheckedContinuation<T, Never>) {
    self.continuation = continuation
  }

  func resume(_ value: T) {
    lock.lock()
    let pending = continuation
    continuation = nil
    lock.unlock()
    pending?.resume(returning: value)
  }
}
