import Foundation
import os
import WatchConnectivity

/// The iPhone's side of the Apple Watch app (flowplan#1471, README → Apple
/// Watch; the messages: WatchProtocol.swift). Active from the launch
/// (FlowplanNativeAppDelegate), so a watch that asks wakes the app in the
/// background and gets its answer without the JavaScript side.
///
/// - The watch's requests go to the profile's own instance with that
///   profile's own device token (the widgets' session in the App Group's
///   keychain, WidgetShared.swift): one profile never answers for another,
///   and a profile the phone does not know answers 401.
/// - Titles of end-to-end encrypted tasks: the instance sends them empty.
///   What the page decrypted on this phone (setDecrypted, kept in memory
///   only, never written) fills them in before the snapshot goes on.
/// - Pairing: the app issues the watch token (POST /api/watch/token,
///   src/native/watch.ts) and hands it over here; it goes to the watch with
///   transferUserInfo (in order, also when the watch is not reachable now).
final class FPWatchBridge: NSObject, WCSessionDelegate {
  static let shared = FPWatchBridge()
  static let stateChanged = Notification.Name("FlowplanWatchState")

  private let log = OSLog(subsystem: "app.flowplan.mobile", category: "watch")
  private let lock = NSLock()
  // profile → task id → { title, page }: decrypted on this phone.
  private var decrypted: [String: [String: [String: String]]] = [:]
  // The profiles last handed to the watch (sent again after activation).
  private var profiles: [[String: Any]]?

  private var session: WCSession? { WCSession.isSupported() ? WCSession.default : nil }

  func activate() {
    guard let session else { return }
    if session.delegate == nil { session.delegate = self }
    if session.activationState != .activated { session.activate() }
  }

  // MARK: State for the app's settings

  func state() -> [String: Any] {
    guard let session else { return ["supported": false] }
    var out: [String: Any] = [
      "supported": true,
      "activated": session.activationState == .activated,
      "paired": session.isPaired,
      "installed": session.isWatchAppInstalled,
      "reachable": session.isReachable,
      "pending": session.outstandingUserInfoTransfers.count,
    ]
    let context = session.receivedApplicationContext
    if let installation = context[FPWatchKey.installation] as? String {
      out["watch"] = [
        "installation": installation,
        "name": (context[FPWatchKey.name] as? String) ?? "",
        "model": (context[FPWatchKey.model] as? String) ?? "",
        "appVersion": (context[FPWatchKey.appVersion] as? String) ?? "",
        "profiles": ((context[FPWatchKey.profiles] as? [String]) ?? []).compactMap { FPWatchID.valid($0) },
      ] as [String: Any]
    }
    return out
  }

  // MARK: From the app

  /// The watch token of one profile, to the watch. false: no watch app to
  /// send it to (the app shows that).
  func pair(_ entry: [String: Any]) -> Bool {
    guard let session, session.activationState == .activated, session.isPaired, session.isWatchAppInstalled,
          let profile = FPWatchID.valid(entry[FPWatchKey.profile]),
          let server = entry[FPWatchKey.server] as? String, server.hasPrefix("http"),
          let token = entry[FPWatchKey.token] as? String, token.hasPrefix("fpw_"),
          let id = entry[FPWatchKey.entry] as? String else { return false }
    var info: [String: Any] = [
      FPWatchKey.kind: FPWatchKind.pair,
      FPWatchKey.profile: profile,
      FPWatchKey.server: server,
      FPWatchKey.lang: (entry[FPWatchKey.lang] as? String) ?? "en",
      FPWatchKey.token: token,
      FPWatchKey.entry: id,
    ]
    if let headers = FPHeaders.clean(entry[FPWatchKey.headers]) { info[FPWatchKey.headers] = headers }
    if let secret = entry[FPWatchKey.approvalSecret] as? String, secret.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil {
      info[FPWatchKey.approvalSecret] = secret
    }
    session.transferUserInfo(info)
    os_log("Watch token handed over for profile %{public}@", log: log, type: .default, profile)
    return true
  }

  /// The watch forgets the profile (after the app revoked its token).
  func unpair(_ profile: String) -> Bool {
    guard let session, session.activationState == .activated, session.isPaired, session.isWatchAppInstalled,
          let id = FPWatchID.valid(profile) else { return false }
    // A pairing of this profile still on its way is not delivered anymore.
    for transfer in session.outstandingUserInfoTransfers where (transfer.userInfo[FPWatchKey.profile] as? String) == id {
      transfer.cancel()
    }
    session.transferUserInfo([FPWatchKey.kind: FPWatchKind.unpair, FPWatchKey.profile: id])
    return true
  }

  /// Names, colours and instances of the profiles (no tokens): the watch
  /// shows them and forgets profiles that are gone.
  func setProfiles(_ list: [[String: Any]]) -> Bool {
    let clean: [[String: Any]] = list.prefix(20).compactMap { entry in
      guard let id = FPWatchID.valid(entry["id"]), let server = entry["server"] as? String else { return nil }
      var out: [String: Any] = [
        "id": id,
        "name": (entry["name"] as? String) ?? "",
        "color": (entry["color"] as? String) ?? "#4146e6",
        "colorDark": (entry["colorDark"] as? String) ?? "#8f93ff",
        "active": (entry["active"] as? Bool) ?? false,
        "server": server,
        "lang": (entry["lang"] as? String) ?? "en",
      ]
      if let headers = FPHeaders.clean(entry["headers"]) { out["headers"] = headers }
      return out
    }
    lock.lock()
    profiles = clean
    for id in decrypted.keys where !clean.contains(where: { ($0["id"] as? String) == id }) { decrypted[id] = nil }
    lock.unlock()
    return sendProfiles()
  }

  @discardableResult
  private func sendProfiles() -> Bool {
    lock.lock()
    let list = profiles
    lock.unlock()
    guard let list, let session, session.activationState == .activated, session.isPaired, session.isWatchAppInstalled else { return false }
    do {
      try session.updateApplicationContext([FPWatchKey.profiles: list, FPWatchKey.at: Date().timeIntervalSince1970])
      return true
    } catch {
      os_log("Watch profiles not handed over: %{public}@", log: log, type: .error, String(describing: error))
      return false
    }
  }

  /// What the page decrypted on this phone: [{ id, title, page }] of the
  /// snapshot's encrypted tasks. Memory only; an empty list clears.
  func setDecrypted(_ profile: String, _ items: [[String: Any]]) {
    guard let id = FPWatchID.valid(profile) else { return }
    var map: [String: [String: String]] = [:]
    for item in items.prefix(100) {
      guard let task = item["id"] as? String, let title = item["title"] as? String, !title.isEmpty else { continue }
      map[task] = ["title": String(title.prefix(300)), "page": String(((item["page"] as? String) ?? "").prefix(120))]
    }
    lock.lock()
    decrypted[id] = map.isEmpty ? nil : map
    lock.unlock()
  }

  // MARK: WCSessionDelegate

  func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
    if let error { os_log("Watch session not activated: %{public}@", log: log, type: .error, String(describing: error)) }
    if activationState == .activated { sendProfiles() }
    NotificationCenter.default.post(name: Self.stateChanged, object: nil)
  }

  func sessionDidBecomeInactive(_ session: WCSession) {}

  // Another watch was chosen in the Watch app: activate again for it.
  func sessionDidDeactivate(_ session: WCSession) {
    session.activate()
  }

  func sessionWatchStateDidChange(_ session: WCSession) {
    NotificationCenter.default.post(name: Self.stateChanged, object: nil)
  }

  func sessionReachabilityDidChange(_ session: WCSession) {
    NotificationCenter.default.post(name: Self.stateChanged, object: nil)
  }

  func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
    NotificationCenter.default.post(name: Self.stateChanged, object: nil)
  }

  func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
    let kind: String = (message[FPWatchKey.kind] as? String) ?? ""
    Task {
      let reply: [String: Any]
      switch kind {
      case FPWatchKind.snapshot: reply = await self.snapshot(message)
      case FPWatchKind.actions: reply = await self.actions(message)
      default: reply = [FPWatchKey.status: 400]
      }
      replyHandler(reply)
    }
  }

  // MARK: Requests for the watch

  /// The profile's own session only – never the active one in its place.
  private func profileSession(for message: [String: Any]) -> FPSession? {
    guard let profile = FPWatchID.valid(message[FPWatchKey.profile]),
          let session = FPKeychain.session(for: profile), session.profile == profile,
          session.token != nil, !FPStore.signedOut(session) else { return nil }
    return session
  }

  private func request(_ path: String, query: [URLQueryItem], session: FPSession, timeout: TimeInterval = 15) -> URLRequest? {
    guard let token = session.token, var components = URLComponents(string: session.server) else { return nil }
    components.path = path
    components.queryItems = query + [URLQueryItem(name: "lang", value: session.lang)]
    guard let url = components.url else { return nil }
    var request = URLRequest(url: url, timeoutInterval: timeout)
    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    FPHeaders.apply(session.headers, to: &request)
    return request
  }

  private func snapshot(_ message: [String: Any]) async -> [String: Any] {
    guard let session = profileSession(for: message) else { return [FPWatchKey.status: 401] }
    let today: String = (message[FPWatchKey.today] as? String) ?? FPAPI.today()
    let zone: String = (message[FPWatchKey.zone] as? String) ?? TimeZone.current.identifier
    guard var request = request("/api/watch/snapshot", query: [URLQueryItem(name: "today", value: today), URLQueryItem(name: "zone", value: zone)], session: session) else {
      return [FPWatchKey.status: 0]
    }
    lock.lock()
    let overlay: [String: [String: String]]? = decrypted[session.profile]
    lock.unlock()
    // With decrypted titles the answer differs from the instance's: always the full one.
    if overlay == nil, let etag = message[FPWatchKey.etag] as? String, !etag.isEmpty {
      request.setValue(etag, forHTTPHeaderField: "If-None-Match")
    }
    do {
      let (data, response) = try await URLSession.shared.data(for: request)
      let http = response as? HTTPURLResponse
      let status: Int = http?.statusCode ?? 0
      if status == 401 { FPStore.markSignedOut(session) }
      var reply: [String: Any] = [FPWatchKey.status: status]
      if let etag = http?.value(forHTTPHeaderField: "ETag") { reply[FPWatchKey.etag] = etag }
      if status == 200, let overlay { reply[FPWatchKey.body] = Self.fillIn(data, overlay) } else if status != 304 { reply[FPWatchKey.body] = data }
      return reply
    } catch {
      os_log("Watch snapshot failed: %{public}@", log: log, type: .error, String(describing: error))
      return [FPWatchKey.status: 0]
    }
  }

  private func actions(_ message: [String: Any]) async -> [String: Any] {
    guard let session = profileSession(for: message) else { return [FPWatchKey.status: 401] }
    guard let body = message[FPWatchKey.body] as? Data, body.count <= 64 * 1024,
          var request = request("/api/watch/actions", query: [], session: session, timeout: 20) else { return [FPWatchKey.status: 400] }
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = body
    do {
      let (data, response) = try await URLSession.shared.data(for: request)
      let status: Int = (response as? HTTPURLResponse)?.statusCode ?? 0
      if status == 401 { FPStore.markSignedOut(session) }
      // Something changed: the widgets ask again too.
      if status == 200 { FPWidgets.reloadAll() }
      return [FPWatchKey.status: status, FPWatchKey.body: data]
    } catch {
      os_log("Watch actions failed: %{public}@", log: log, type: .error, String(describing: error))
      return [FPWatchKey.status: 0]
    }
  }

  /// The snapshot with the titles this phone decrypted in its encrypted tasks.
  static func fillIn(_ data: Data, _ overlay: [String: [String: String]]) -> Data {
    guard var root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          var tasks = root["tasks"] as? [String: Any],
          let items = tasks["items"] as? [[String: Any]] else { return data }
    tasks["items"] = items.map { item -> [String: Any] in
      guard (item["encrypted"] as? Bool) == true, let id = item["id"] as? String, let known = overlay[id] else { return item }
      var out = item
      out["title"] = known["title"] ?? ""
      out["page"] = known["page"] ?? ""
      out["decrypted"] = true
      return out
    }
    root["tasks"] = tasks
    return (try? JSONSerialization.data(withJSONObject: root)) ?? data
  }
}
