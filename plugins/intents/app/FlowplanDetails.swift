import Foundation
import UIKit
import WebKit

// "Copy Flowplan details" (FPCopyDetailsIntent, flowplan#780): the line of
// the web app's Settings → About Flowplan → "Copy for bug report"
// (lib/diagnostics-text.ts in Flowplan), built here:
//
//   Flowplan 0.12.1 (beta, build 28c0c38, built 2026-11-27T12:10Z, …)
//     · Frontend: iPad Pro 11-inch (M4), iPadOS 26.1, Flowplan app 1.1.11
//
// The backend part is the instance's own text from GET /api/diagnostics –
// the request the web button makes, with the sign-in of the app's web view
// for the active profile's instance (its cookies of exactly that host; the
// device token of the widgets is not accepted there). The instance decides
// what it tells: version, channel, build and build date to everyone, Node.js,
// install method, database, storage and mode only to administrators – as the
// web button shows them. Read-only, nothing is sent but the cookies (and the
// profile's custom headers, flowplan#860 – the line names them, never their
// values). The
// frontend part is read here: the device's model (its identifier as a name
// where the table below knows it), the system's version and the app's.

enum FPDetailsBackend {
  case text(String)
  // No instance set up in the app.
  case noServer
  // The instance answered, but not to this sign-in (signed out in the app).
  case signedOut
  // An instance without GET /api/diagnostics (before Flowplan 0.12.2).
  case unsupported
  // Offline, the instance down or an answer that is not the expected one.
  case unreachable
}

enum FPDetails {
  /// The whole line, as the web app's diagnosticsText builds it.
  static func line(backend: FPDetailsBackend, frontend: String) -> String {
    let server: String
    switch backend {
    case .text(let text): server = text
    case .noServer: server = "Flowplan (no server set up in the app)"
    case .signedOut: server = "Flowplan (server details need a sign-in)"
    case .unsupported: server = "Flowplan (server too old for these details)"
    case .unreachable: server = "Flowplan (server not reachable)"
    }
    return "\(server) · Frontend: \(frontend)"
  }

  /// "iPad Pro 11-inch (M4), iPadOS 26.1, Flowplan app 1.1.11".
  @MainActor
  static func frontend() -> String {
    let device = UIDevice.current
    let app = (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? ""
    var model = FPDeviceModel.name(FPDeviceModel.identifier(), fallback: device.model)
    var system = device.userInterfaceIdiom == .pad ? "iPadOS" : "iOS"
    var osVersion = device.systemVersion
    // The iPad app on a Mac with Apple silicon: the Mac's system.
    if ProcessInfo.processInfo.isiOSAppOnMac {
      let mac = ProcessInfo.processInfo.operatingSystemVersion
      model = "Mac"
      system = "macOS"
      osVersion = mac.patchVersion > 0 ? "\(mac.majorVersion).\(mac.minorVersion).\(mac.patchVersion)" : "\(mac.majorVersion).\(mac.minorVersion)"
    }
    var parts: [String] = [model, "\(system) \(osVersion)", "Flowplan app \(app)".trimmingCharacters(in: .whitespaces)]
    // Custom HTTP headers (flowplan#860): which ones are set, never their values.
    parts.append(headerNote(FPKeychain.load()?.headers))
    return parts.filter { !$0.isEmpty }.joined(separator: ", ")
  }

  /// "custom headers: CF-Access-Client-Id, CF-Access-Client-Secret" – the
  /// names only; empty without any.
  static func headerNote(_ headers: [String: String]?) -> String {
    let names: [String] = (headers ?? [:]).keys.sorted()
    return names.isEmpty ? "" : "custom headers: " + names.joined(separator: ", ")
  }

  /// The instance's backend line for the active profile.
  static func backend() async -> FPDetailsBackend {
    let session: FPSession? = FPKeychain.load()
    guard let server = session?.server,
          var components = URLComponents(string: server),
          let scheme = components.scheme?.lowercased(), scheme == "https" || scheme == "http",
          let host = components.host?.lowercased(), !host.isEmpty
    else { return .noServer }
    components.path = "/api/diagnostics"
    components.query = nil
    components.fragment = nil
    guard let url = components.url else { return .noServer }
    let cookies: [String: String] = await webCookies(host: host, secure: scheme == "https")
    if cookies.isEmpty { return .signedOut }
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    for (field, value) in cookies {
      request.setValue(value, forHTTPHeaderField: field)
    }
    // The profile's custom headers (a proxy's token, flowplan#860).
    FPHeaders.apply(session?.headers, to: &request)
    // Only the cookies set above: nothing of the shared store, nothing kept.
    let configuration = URLSessionConfiguration.ephemeral
    configuration.httpCookieStorage = nil
    configuration.httpShouldSetCookies = false
    configuration.urlCache = nil
    configuration.timeoutIntervalForRequest = 10
    configuration.timeoutIntervalForResource = 15
    let urlSession = URLSession(configuration: configuration)
    defer { urlSession.finishTasksAndInvalidate() }
    do {
      let (data, response) = try await urlSession.data(for: request)
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      if status == 401 || status == 403 { return .signedOut }
      if status == 404 { return .unsupported }
      guard status == 200 else { return .unreachable }
      guard let text = backendText(data) else { return .unreachable }
      return .text(text)
    } catch {
      return .unreachable
    }
  }

  /// The answer's `text`, when it looks like the backend line: one line
  /// that starts with "Flowplan ", not too long.
  static func backendText(_ data: Data) -> String? {
    guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let text = (object["text"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
          text.hasPrefix("Flowplan "), text.count <= 400,
          !text.contains("\n")
    else { return nil }
    return text
  }

  /// The Cookie header of the web view's cookies of exactly this host (a
  /// domain cookie may be another instance's): WebKit's store, then the
  /// shared one that react-native-webview copies into it. Expired ones and
  /// – over http – secure ones are left out. Empty: none.
  @MainActor
  static func webCookies(host: String, secure: Bool) async -> [String: String] {
    let webKit: [HTTPCookie] = await WKWebsiteDataStore.default().httpCookieStore.allCookies()
    let shared: [HTTPCookie] = HTTPCookieStorage.shared.cookies ?? []
    let now = Date()
    var seen = Set<String>()
    var cookies: [HTTPCookie] = []
    for cookie in webKit + shared {
      let domain = cookie.domain.lowercased()
      guard domain == host || domain == "." + host else { continue }
      if let expires = cookie.expiresDate, expires <= now { continue }
      if cookie.isSecure && !secure { continue }
      guard cookie.path == "/" || "/api/diagnostics".hasPrefix(cookie.path) else { continue }
      guard seen.insert(cookie.name).inserted else { continue }
      cookies.append(cookie)
    }
    return cookies.isEmpty ? [:] : HTTPCookie.requestHeaderFields(with: cookies)
  }
}

/// The device's model: its identifier ("iPad16,3") and, where known, the
/// name Apple sells it under ("iPad Pro 11-inch (M4)"). An identifier the
/// table does not know yet (a newer device) stays as it is.
enum FPDeviceModel {
  static func identifier() -> String {
    // The simulator tells the device it simulates.
    if let simulated = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"], !simulated.isEmpty { return simulated }
    var info = utsname()
    uname(&info)
    let machine = withUnsafeBytes(of: &info.machine) { raw in
      String(decoding: raw.prefix { $0 != 0 }, as: UTF8.self)
    }
    return machine
  }

  /// `fallback`: UIDevice's model ("iPhone", "iPad") when there is no identifier.
  static func name(_ identifier: String, fallback: String) -> String {
    if let name = names[identifier] { return name }
    return identifier.isEmpty ? fallback : identifier
  }

  static let names: [String: String] = [
    // iPhone
    "iPhone12,1": "iPhone 11",
    "iPhone12,3": "iPhone 11 Pro",
    "iPhone12,5": "iPhone 11 Pro Max",
    "iPhone12,8": "iPhone SE (2nd generation)",
    "iPhone13,1": "iPhone 12 mini",
    "iPhone13,2": "iPhone 12",
    "iPhone13,3": "iPhone 12 Pro",
    "iPhone13,4": "iPhone 12 Pro Max",
    "iPhone14,4": "iPhone 13 mini",
    "iPhone14,5": "iPhone 13",
    "iPhone14,2": "iPhone 13 Pro",
    "iPhone14,3": "iPhone 13 Pro Max",
    "iPhone14,6": "iPhone SE (3rd generation)",
    "iPhone14,7": "iPhone 14",
    "iPhone14,8": "iPhone 14 Plus",
    "iPhone15,2": "iPhone 14 Pro",
    "iPhone15,3": "iPhone 14 Pro Max",
    "iPhone15,4": "iPhone 15",
    "iPhone15,5": "iPhone 15 Plus",
    "iPhone16,1": "iPhone 15 Pro",
    "iPhone16,2": "iPhone 15 Pro Max",
    "iPhone17,1": "iPhone 16 Pro",
    "iPhone17,2": "iPhone 16 Pro Max",
    "iPhone17,3": "iPhone 16",
    "iPhone17,4": "iPhone 16 Plus",
    "iPhone17,5": "iPhone 16e",
    "iPhone18,1": "iPhone 17 Pro",
    "iPhone18,2": "iPhone 17 Pro Max",
    "iPhone18,3": "iPhone 17",
    "iPhone18,4": "iPhone Air",
    // iPad
    "iPad8,1": "iPad Pro 11-inch (1st generation)",
    "iPad8,2": "iPad Pro 11-inch (1st generation)",
    "iPad8,3": "iPad Pro 11-inch (1st generation)",
    "iPad8,4": "iPad Pro 11-inch (1st generation)",
    "iPad8,5": "iPad Pro 12.9-inch (3rd generation)",
    "iPad8,6": "iPad Pro 12.9-inch (3rd generation)",
    "iPad8,7": "iPad Pro 12.9-inch (3rd generation)",
    "iPad8,8": "iPad Pro 12.9-inch (3rd generation)",
    "iPad8,9": "iPad Pro 11-inch (2nd generation)",
    "iPad8,10": "iPad Pro 11-inch (2nd generation)",
    "iPad8,11": "iPad Pro 12.9-inch (4th generation)",
    "iPad8,12": "iPad Pro 12.9-inch (4th generation)",
    "iPad11,1": "iPad mini (5th generation)",
    "iPad11,2": "iPad mini (5th generation)",
    "iPad11,3": "iPad Air (3rd generation)",
    "iPad11,4": "iPad Air (3rd generation)",
    "iPad11,6": "iPad (8th generation)",
    "iPad11,7": "iPad (8th generation)",
    "iPad12,1": "iPad (9th generation)",
    "iPad12,2": "iPad (9th generation)",
    "iPad13,1": "iPad Air (4th generation)",
    "iPad13,2": "iPad Air (4th generation)",
    "iPad13,4": "iPad Pro 11-inch (3rd generation)",
    "iPad13,5": "iPad Pro 11-inch (3rd generation)",
    "iPad13,6": "iPad Pro 11-inch (3rd generation)",
    "iPad13,7": "iPad Pro 11-inch (3rd generation)",
    "iPad13,8": "iPad Pro 12.9-inch (5th generation)",
    "iPad13,9": "iPad Pro 12.9-inch (5th generation)",
    "iPad13,10": "iPad Pro 12.9-inch (5th generation)",
    "iPad13,11": "iPad Pro 12.9-inch (5th generation)",
    "iPad13,16": "iPad Air (5th generation)",
    "iPad13,17": "iPad Air (5th generation)",
    "iPad13,18": "iPad (10th generation)",
    "iPad13,19": "iPad (10th generation)",
    "iPad14,1": "iPad mini (6th generation)",
    "iPad14,2": "iPad mini (6th generation)",
    "iPad14,3": "iPad Pro 11-inch (4th generation)",
    "iPad14,4": "iPad Pro 11-inch (4th generation)",
    "iPad14,5": "iPad Pro 12.9-inch (6th generation)",
    "iPad14,6": "iPad Pro 12.9-inch (6th generation)",
    "iPad14,8": "iPad Air 11-inch (M2)",
    "iPad14,9": "iPad Air 11-inch (M2)",
    "iPad14,10": "iPad Air 13-inch (M2)",
    "iPad14,11": "iPad Air 13-inch (M2)",
    "iPad15,3": "iPad Air 11-inch (M3)",
    "iPad15,4": "iPad Air 11-inch (M3)",
    "iPad15,5": "iPad Air 13-inch (M3)",
    "iPad15,6": "iPad Air 13-inch (M3)",
    "iPad15,7": "iPad (A16)",
    "iPad15,8": "iPad (A16)",
    "iPad16,1": "iPad mini (A17 Pro)",
    "iPad16,2": "iPad mini (A17 Pro)",
    "iPad16,3": "iPad Pro 11-inch (M4)",
    "iPad16,4": "iPad Pro 11-inch (M4)",
    "iPad16,5": "iPad Pro 13-inch (M4)",
    "iPad16,6": "iPad Pro 13-inch (M4)",
    "iPad17,1": "iPad Pro 11-inch (M5)",
    "iPad17,2": "iPad Pro 11-inch (M5)",
    "iPad17,3": "iPad Pro 13-inch (M5)",
    "iPad17,4": "iPad Pro 13-inch (M5)",
  ]
}
