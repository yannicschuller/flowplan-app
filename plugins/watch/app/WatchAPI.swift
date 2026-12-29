import Foundation
import os

// The watch's own requests to a profile's instance, with that profile's
// watch token (fpw_; docs/specs/watch.md in Flowplan): when the phone is not
// near (Wi-Fi or cellular of the watch) and always for voice notes and
// "Approve". The instance refuses the token everywhere else.

let fwLog = OSLog(subsystem: "app.flowplan.mobile", category: "watch")

struct FWAnswer {
  // 0: no answer (offline, timeout).
  let status: Int
  let data: Data?
  var etag: String? = nil
}

enum FWAPI {
  private static let session: URLSession = {
    let configuration = URLSessionConfiguration.default
    configuration.timeoutIntervalForRequest = 20
    configuration.waitsForConnectivity = false
    configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
    return URLSession(configuration: configuration)
  }()

  private static func makeRequest(_ path: String, query: [URLQueryItem] = [], credential: FWCredential) -> URLRequest? {
    guard var components = URLComponents(string: credential.server) else { return nil }
    components.path = path
    components.queryItems = query + [URLQueryItem(name: "lang", value: credential.lang)]
    guard let url = components.url else { return nil }
    var request = URLRequest(url: url)
    request.setValue("Bearer \(credential.token)", forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    // An instance that does not know this variant ("pt-BR") answers in its
    // base language, not in the system's (src/custom-headers.ts → languageHeader).
    if credential.lang.contains("-") {
      request.setValue("\(credential.lang), \(credential.lang.prefix(2));q=0.9", forHTTPHeaderField: "Accept-Language")
    }
    // The profile's custom headers (a proxy in front of the instance); the app's own win.
    for (name, value) in credential.headers ?? [:] where request.value(forHTTPHeaderField: name) == nil {
      request.setValue(value, forHTTPHeaderField: name)
    }
    return request
  }

  private static func send(_ request: URLRequest) async -> FWAnswer {
    do {
      let (data, response) = try await session.data(for: request)
      let http = response as? HTTPURLResponse
      return FWAnswer(status: http?.statusCode ?? 0, data: data, etag: http?.value(forHTTPHeaderField: "ETag"))
    } catch {
      os_log("Watch request %{public}@ failed: %{public}@", log: fwLog, type: .error, request.url?.path ?? "", String(describing: error))
      return FWAnswer(status: 0, data: nil)
    }
  }

  static func snapshot(_ credential: FWCredential, etag: String?) async -> FWAnswer {
    let query = [URLQueryItem(name: "today", value: FWFormat.today()), URLQueryItem(name: "zone", value: TimeZone.current.identifier)]
    guard var request = makeRequest("/api/watch/snapshot", query: query, credential: credential) else { return FWAnswer(status: 0, data: nil) }
    if let etag { request.setValue(etag, forHTTPHeaderField: "If-None-Match") }
    return await send(request)
  }

  static func actions(_ credential: FWCredential, body: Data) async -> FWAnswer {
    guard var request = makeRequest("/api/watch/actions", credential: credential) else { return FWAnswer(status: 0, data: nil) }
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = body
    return await send(request)
  }

  /// A voice note's audio (POST /api/watch/audio): its audioId, or the status.
  static func upload(_ credential: FWCredential, file: URL) async -> (audioId: String?, status: Int) {
    guard var request = makeRequest("/api/watch/audio", credential: credential), let audio = try? Data(contentsOf: file) else { return (nil, 400) }
    let boundary = "flowplan-" + UUID().uuidString
    request.httpMethod = "POST"
    request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
    var body = Data()
    body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"voice-note.m4a\"\r\nContent-Type: audio/mp4\r\n\r\n".utf8))
    body.append(audio)
    body.append(Data("\r\n--\(boundary)--\r\n".utf8))
    request.httpBody = body
    request.timeoutInterval = 60
    let answer = await send(request)
    guard answer.status == 200, let data = answer.data,
          let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          let id = json["audioId"] as? String else { return (nil, answer.status) }
    return (id, 200)
  }

  /// Signs this watch out of the profile on its instance.
  static func signOut(_ credential: FWCredential) async {
    guard var request = makeRequest("/api/watch/token", credential: credential) else { return }
    request.httpMethod = "DELETE"
    _ = await send(request)
  }
}
