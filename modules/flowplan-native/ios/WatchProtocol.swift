import Foundation

// What the iPhone and the Apple Watch app say to each other over
// WatchConnectivity (flowplan#1471; docs/specs/watch.md §7 in Flowplan).
// This one file is compiled twice: into the FlowplanNative module (the
// phone's side, FlowplanWatchBridge.swift) and into the watch app
// (plugins/with-watch.js copies it there), so both read the same keys.
//
// - watch → phone, sendMessage with a reply (the phone app is woken in the
//   background for it):
//   - "snapshot" { profile, etag?, today, zone, lang } → { status, etag?, body? }:
//     GET /api/watch/snapshot with the profile's own device token (fpd_);
//     body is the instance's JSON, with the titles of end-to-end encrypted
//     tasks the phone decrypted filled in (never by the instance).
//   - "actions" { profile, body } → { status, body? }: POST /api/watch/actions,
//     body the same JSON the watch would send itself (clientIds included).
//   status 0: the phone could not reach the instance; 401: that profile is
//   signed out on the phone.
// - phone → watch, transferUserInfo (delivered in order, also later):
//   - "pair" { profile, server, lang, headers?, token, entry, approvalSecret? }:
//     the watch token (fpw_) of a profile, issued by POST /api/watch/token;
//   - "unpair" { profile }: the watch forgets that profile and its token.
// - phone → watch, application context: { profiles: [{ id, name, color,
//   colorDark, active, server, lang, headers? }], at } – a profile that is
//   no longer listed is forgotten on the watch.
// - watch → phone, application context: { installation, name, model,
//   appVersion, profiles: [ids the watch holds a token for] }.
enum FPWatchKey {
  static let kind = "kind"
  static let profile = "profile"
  static let profiles = "profiles"
  static let etag = "etag"
  static let today = "today"
  static let zone = "zone"
  static let lang = "lang"
  static let body = "body"
  static let status = "status"
  static let server = "server"
  static let headers = "headers"
  static let token = "token"
  static let entry = "entry"
  static let approvalSecret = "approvalSecret"
  static let installation = "installation"
  static let name = "name"
  static let model = "model"
  static let appVersion = "appVersion"
  static let at = "at"
}

enum FPWatchKind {
  static let snapshot = "snapshot"
  static let actions = "actions"
  static let pair = "pair"
  static let unpair = "unpair"
}

/// A profile id as the app makes them (src/profiles.ts): anything else
/// never reaches a keychain account or a request.
enum FPWatchID {
  static func valid(_ value: Any?) -> String? {
    guard let text = value as? String, text.range(of: "^[a-z0-9]{1,32}$", options: .regularExpression) != nil else { return nil }
    return text
  }
}
