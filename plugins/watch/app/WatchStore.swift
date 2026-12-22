import Foundation
import Security

// What only the watch app keeps (never the complications):
// - per profile its watch token (fpw_, from the phone: "pair") and the
//   watch entry's id, in the watch's keychain, this device only, readable
//   after the first unlock (background refreshes);
// - the secret behind "Approve" (its SHA-256 is the instance's approvalKey),
//   readable only while the watch is unlocked on the wrist;
// - the installation id (the phone derives the instance's watchId from it);
// - the actions not yet answered (FWQueue), each with its clientId, so a
//   retry is applied once (docs/specs/watch.md §5).

struct FWCredential: Codable, Equatable {
  var server: String
  var token: String
  var entry: String
  var lang: String
  var headers: [String: String]?
}

enum FWKeychain {
  private static let service = "app.flowplan.watch"

  private static func base(_ account: String) -> [String: Any] {
    [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
  }

  private static func read(_ account: String) -> Data? {
    var query = base(account)
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess else { return nil }
    return item as? Data
  }

  @discardableResult
  private static func write(_ data: Data?, account: String, accessible: CFString) -> Bool {
    let query = base(account)
    guard let data else {
      let status = SecItemDelete(query as CFDictionary)
      return status == errSecSuccess || status == errSecItemNotFound
    }
    SecItemDelete(query as CFDictionary)
    var item = query
    item[kSecValueData as String] = data
    item[kSecAttrAccessible as String] = accessible
    return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
  }

  static func credential(_ profile: String) -> FWCredential? {
    read("token." + profile).flatMap { try? JSONDecoder().decode(FWCredential.self, from: $0) }
  }

  static func save(_ credential: FWCredential?, profile: String) {
    write(credential.flatMap { try? JSONEncoder().encode($0) }, account: "token." + profile, accessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly)
  }

  static func approvalSecret(_ profile: String) -> String? {
    read("approval." + profile).flatMap { String(data: $0, encoding: .utf8) }
  }

  static func saveApprovalSecret(_ secret: String?, profile: String) {
    write(secret.map { Data($0.utf8) }, account: "approval." + profile, accessible: kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly)
  }

  static func forget(_ profile: String) {
    save(nil, profile: profile)
    saveApprovalSecret(nil, profile: profile)
  }

  /// The profiles the watch holds a token for (reported to the phone).
  static func paired(among profiles: [String]) -> [String] {
    profiles.filter { credential($0) != nil }
  }
}

enum FWInstallation {
  private static let key = "flowplan.watch.installation"

  static var id: String {
    if let value = UserDefaults.standard.string(forKey: key) { return value }
    let value = UUID().uuidString
    UserDefaults.standard.set(value, forKey: key)
    return value
  }
}

/// The voice notes recorded on the watch until they are uploaded, by file
/// name (the container's path may change with an update).
enum FWVoiceFiles {
  static var folder: URL {
    let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("voice", isDirectory: true)
    try? FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
    return base
  }

  static func newFile() -> URL { folder.appendingPathComponent(UUID().uuidString + ".m4a") }
  static func url(_ name: String) -> URL { folder.appendingPathComponent((name as NSString).lastPathComponent) }
  static func remove(_ name: String) { try? FileManager.default.removeItem(at: url(name)) }

  /// Recordings no queue waits for (left unsaved) go; only older ones, a
  /// recording may be running.
  static func cleanUp(keeping names: Set<String>) {
    let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
    for file in files where !names.contains(file.lastPathComponent) {
      let modified = (try? file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
      if Date().timeIntervalSince(modified) > 3600 { try? FileManager.default.removeItem(at: file) }
    }
  }
}

/// One action for POST /api/watch/actions, as JSON; `audio`: the file name
/// of a voice note recorded on the watch still to upload (the capture
/// follows with its audioId).
struct FWAction {
  var clientId: String
  var type: String
  var fields: [String: Any]
  var at: Date
  var audio: String?

  static func make(_ type: String, _ fields: [String: Any] = [:], audio: String? = nil) -> FWAction {
    FWAction(clientId: UUID().uuidString, type: type, fields: fields, at: Date(), audio: audio)
  }

  var json: [String: Any] {
    var out = fields
    out["clientId"] = clientId
    out["type"] = type
    return out
  }

  var stored: [String: Any] {
    var out: [String: Any] = ["clientId": clientId, "type": type, "fields": fields, "at": at.timeIntervalSince1970]
    if let audio { out["audio"] = audio }
    return out
  }

  init(clientId: String, type: String, fields: [String: Any], at: Date, audio: String?) {
    self.clientId = clientId
    self.type = type
    self.fields = fields
    self.at = at
    self.audio = audio
  }

  init?(stored: [String: Any]) {
    guard let clientId = stored["clientId"] as? String, let type = stored["type"] as? String else { return nil }
    self.init(clientId: clientId, type: type, fields: (stored["fields"] as? [String: Any]) ?? [:], at: Date(timeIntervalSince1970: (stored["at"] as? Double) ?? 0), audio: stored["audio"] as? String)
  }

  /// "Approve" needs the watch's own token and secret: never through the
  /// phone (it would check the phone's key).
  var direct: Bool { audio != nil || (type == "approval.answer" && (fields["approve"] as? Bool) == true) }
}

/// The actions not answered yet, per profile, oldest first. The instance
/// keeps a clientId 7 days: older ones go (a retry then could apply twice).
enum FWQueue {
  private static func key(_ profile: String) -> String { "flowplan.watch.queue." + profile }
  private static let keep: TimeInterval = 6 * 86_400
  private static let limit = 200
  private static let lock = NSLock()

  static func all(_ profile: String) -> [FWAction] {
    lock.lock()
    defer { lock.unlock() }
    return load(profile)
  }

  private static func load(_ profile: String) -> [FWAction] {
    let raw = (UserDefaults.standard.array(forKey: key(profile)) as? [[String: Any]]) ?? []
    let now = Date()
    return raw.compactMap(FWAction.init(stored:)).filter { now.timeIntervalSince($0.at) < keep }
  }

  private static func store(_ actions: [FWAction], profile: String) {
    let list = actions.suffix(limit).map(\.stored)
    if list.isEmpty { UserDefaults.standard.removeObject(forKey: key(profile)) } else { UserDefaults.standard.set(list, forKey: key(profile)) }
  }

  static func add(_ action: FWAction, profile: String) {
    lock.lock()
    defer { lock.unlock() }
    store(load(profile) + [action], profile: profile)
  }

  static func remove(_ ids: Set<String>, profile: String) {
    lock.lock()
    defer { lock.unlock() }
    store(load(profile).filter { !ids.contains($0.clientId) }, profile: profile)
  }

  /// The voice note was uploaded: the capture now carries its audioId.
  static func replace(_ action: FWAction, profile: String) {
    lock.lock()
    defer { lock.unlock() }
    store(load(profile).map { $0.clientId == action.clientId ? action : $0 }, profile: profile)
  }

  static func clear(_ profile: String) {
    lock.lock()
    defer { lock.unlock() }
    for action in load(profile) { if let audio = action.audio { FWVoiceFiles.remove(audio) } }
    UserDefaults.standard.removeObject(forKey: key(profile))
  }

  static func count(_ profile: String) -> Int { all(profile).count }
}
