import Foundation
import ImageIO
import Security
import UIKit
import UniformTypeIdentifiers

// What the share extension shares with the app and asks the instance
// (README → Capture). The session is the one the app writes for its
// widgets (FPKeychain in modules/flowplan-native/ios/WidgetShared.swift:
// the same keychain item, the App Group as access group) – read here, never
// written. The extension talks to the instance itself with the device token:
// GET /api/mobile/capture/targets, POST /api/mobile/capture/save – and, for
// a chat conversation (flowplan#955), with the share token the app keeps
// in the same item (never the web view's session):
// GET /api/mobile/share/conversations, POST /api/mobile/share/send.

struct FPSSession: Decodable {
  let server: String
  // nil: signed out in the app.
  let token: String?
  let profile: String
  let lang: String
  // The profile's custom HTTP headers for its instance (flowplan#860).
  let headers: [String: String]?
  // Sharing into a chat conversation (flowplan#955); nil on older instances.
  let shareToken: String?
}

enum FPSShared {
  static var appGroup: String? {
    Bundle.main.object(forInfoDictionaryKey: "FlowplanAppGroup") as? String
  }
  static var defaults: UserDefaults? {
    appGroup.flatMap { UserDefaults(suiteName: $0) }
  }
}

enum FPSKeychain {
  static func load() -> FPSSession? {
    guard let group = FPSShared.appGroup else { return nil }
    var query: [String: Any] = [:]
    query[kSecClass as String] = kSecClassGenericPassword
    query[kSecAttrService as String] = "app.flowplan.widgets"
    query[kSecAttrAccount as String] = "session"
    query[kSecAttrAccessGroup as String] = group
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var item: CFTypeRef?
    let status: OSStatus = SecItemCopyMatching(query as CFDictionary, &item)
    guard status == errSecSuccess, let data = item as? Data else { return nil }
    return try? JSONDecoder().decode(FPSSession.self, from: data)
  }
}

/// A place to save to: the inbox (the capture database), a database (a new
/// record), a page (a new sub page) or a space (kind "space": every file a
/// page of its own there – instances that list `spaces`, Flowplan #569).
struct FPSTarget: Identifiable, Equatable {
  let id: String
  let name: String
  let kind: String
  let place: String
  let inbox: Bool

  var label: String {
    inbox ? FPSStrings.t("inbox") + " · " + name : name
  }
  var detail: String {
    let kindText: String = kind == "database" ? FPSStrings.t("database") : kind == "space" ? FPSStrings.t("space") : kind == "chat" ? FPSStrings.t("chat") : FPSStrings.t("page")
    return place.isEmpty ? kindText : kindText + " · " + place
  }
}

struct FPSTargets {
  let targets: [FPSTarget]
  let maxFiles: Int
  let maxUploadMb: Double
}

/// A file to upload: an image (PNG, JPEG, GIF, WebP – other formats become
/// JPEG) or a PDF. A copy on disk, not in memory: iOS gives an extension
/// about 120 MB and ends it without a word when it takes more.
struct FPSFile: Identifiable {
  let id = UUID()
  let name: String
  let type: String
  let url: URL
  let size: Int
  let preview: UIImage?
}

/// What arrived from the other app.
struct FPSContent {
  var title = ""
  var text = ""
  var link = ""
  var files: [FPSFile] = []
  var skipped = 0
  // Where the files are, until the share is saved or cancelled.
  let folder: URL = FPSLoader.folder.appendingPathComponent(UUID().uuidString)

  var isEmpty: Bool { text.isEmpty && link.isEmpty && files.isEmpty }

  mutating func add(text value: String) {
    let clean: String = value.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !clean.isEmpty else { return }
    // A link on its own is the link.
    if link.isEmpty, !clean.contains(" "), let url = URL(string: clean), url.scheme == "https" || url.scheme == "http" {
      link = clean
      return
    }
    if text.contains(clean) { return }
    text = text.isEmpty ? clean : text + "\n\n" + clean
  }
}

enum FPSError: Error {
  case signedOut
  case offline
  case server(String)
}

enum FPSLoader {
  static let maxPixels = 4096
  static let folder: URL = FileManager.default.temporaryDirectory.appendingPathComponent("FlowplanShare")

  static func content(of items: [NSExtensionItem]) async -> FPSContent {
    var content = FPSContent()
    removeLeft()
    try? FileManager.default.createDirectory(at: content.folder, withIntermediateDirectories: true)
    for item in items {
      if let title = item.attributedTitle?.string {
        content.title = title.trimmingCharacters(in: .whitespacesAndNewlines)
      }
      if let text = item.attributedContentText?.string {
        content.add(text: text)
      }
      for provider in item.attachments ?? [] {
        await add(provider, to: &content)
      }
    }
    // The title some apps send is often the text again.
    if content.title == content.text { content.title = "" }
    return content
  }

  /// What a sheet that was swiped away left behind.
  private static func removeLeft() {
    let shares: [URL] = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.creationDateKey])) ?? []
    for share in shares {
      let made: Date? = (try? share.resourceValues(forKeys: [.creationDateKey]))?.creationDate
      if let made = made, made < Date(timeIntervalSinceNow: -86_400) { try? FileManager.default.removeItem(at: share) }
    }
  }

  private static func add(_ provider: NSItemProvider, to content: inout FPSContent) async {
    if provider.hasItemConformingToTypeIdentifier(UTType.pdf.identifier) {
      let item = await load(provider, UTType.pdf)
      if let file = pdf(from: item, in: content.folder) { content.files.append(file) } else { content.skipped += 1 }
      return
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
      let item = await load(provider, UTType.image)
      if let file = image(from: item, index: content.files.count + 1, in: content.folder) { content.files.append(file) } else { content.skipped += 1 }
      return
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
      let item = await load(provider, UTType.url)
      if let url = item as? URL {
        if url.isFileURL {
          content.skipped += 1
        } else if content.link.isEmpty {
          content.link = url.absoluteString
        } else {
          content.add(text: url.absoluteString)
        }
      }
      return
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
      let item = await load(provider, UTType.plainText)
      if let text = item as? String {
        content.add(text: text)
      } else if let data = item as? Data, let text = String(data: data, encoding: .utf8) {
        content.add(text: text)
      }
      return
    }
    content.skipped += 1
  }

  private static func load(_ provider: NSItemProvider, _ type: UTType) async -> Any? {
    await withCheckedContinuation { (continuation: CheckedContinuation<Any?, Never>) in
      provider.loadItem(forTypeIdentifier: type.identifier, options: nil) { item, _ in
        let value: Any? = item
        continuation.resume(returning: value)
      }
    }
  }

  /// The other app's file, or the data it handed over, as a file of our own.
  private static func keep(_ item: Any?, in folder: URL) -> URL? {
    let copy: URL = folder.appendingPathComponent(UUID().uuidString)
    do {
      if let url = item as? URL {
        let scoped: Bool = url.startAccessingSecurityScopedResource()
        defer {
          if scoped { url.stopAccessingSecurityScopedResource() }
        }
        try FileManager.default.copyItem(at: url, to: copy)
      } else if let raw = item as? Data {
        try raw.write(to: copy)
      } else if let image = item as? UIImage, let jpeg = image.jpegData(compressionQuality: 0.85) {
        try jpeg.write(to: copy)
      } else {
        return nil
      }
      return copy
    } catch {
      return nil
    }
  }

  private static func file(_ url: URL, name: String, type: String, preview: UIImage? = nil) -> FPSFile? {
    guard let size = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize else { return nil }
    return FPSFile(name: name, type: type, url: url, size: size, preview: preview)
  }

  private static func start(of url: URL) -> Data {
    guard let handle = try? FileHandle(forReadingFrom: url) else { return Data() }
    defer { try? handle.close() }
    return (try? handle.read(upToCount: 12)) ?? Data()
  }

  private static func pdf(from item: Any?, in folder: URL) -> FPSFile? {
    var name: String = (item as? URL)?.lastPathComponent ?? "Document.pdf"
    guard let copy = keep(item, in: folder), start(of: copy).starts(with: [0x25, 0x50, 0x44, 0x46]) else { return nil }
    if !name.lowercased().hasSuffix(".pdf") { name += ".pdf" }
    return file(copy, name: name, type: "application/pdf")
  }

  private static func image(from item: Any?, index: Int, in folder: URL) -> FPSFile? {
    let base: String = (item as? URL)?.deletingPathExtension().lastPathComponent ?? "Image-\(index)"
    guard let copy = keep(item, in: folder) else { return nil }
    let preview: UIImage? = autoreleasepool { scaled(copy, to: 256) }
    if let kind = webImage(start(of: copy)) {
      return file(copy, name: base + "." + kind.ext, type: kind.type, preview: preview)
    }
    // HEIC and the like: as JPEG, which every browser shows.
    let jpeg: URL = copy.appendingPathExtension("jpg")
    let written: Bool = autoreleasepool { () -> Bool in
      guard let data = scaled(copy, to: maxPixels)?.jpegData(compressionQuality: 0.85) else { return false }
      return (try? data.write(to: jpeg)) != nil
    }
    try? FileManager.default.removeItem(at: copy)
    return written ? file(jpeg, name: base + ".jpg", type: "image/jpeg", preview: preview) : nil
  }

  private static func webImage(_ bytes: Data) -> (type: String, ext: String)? {
    if bytes.starts(with: [0x89, 0x50, 0x4E, 0x47]) { return ("image/png", "png") }
    if bytes.starts(with: [0xFF, 0xD8, 0xFF]) { return ("image/jpeg", "jpg") }
    if bytes.starts(with: [0x47, 0x49, 0x46, 0x38]) { return ("image/gif", "gif") }
    let riff: Bool = bytes.starts(with: [0x52, 0x49, 0x46, 0x46])
    if riff, bytes.count >= 12, bytes.subdata(in: 8..<12) == Data([0x57, 0x45, 0x42, 0x50]) { return ("image/webp", "webp") }
    return nil
  }

  /// The image with its longest side at most this long, upright, without
  /// decoding it in full first.
  private static func scaled(_ url: URL, to pixels: Int) -> UIImage? {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary) else { return nil }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: pixels,
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
    return UIImage(cgImage: image)
  }
}

/// How much of an upload is out, from 0 to 1.
final class FPSUploadProgress: NSObject, URLSessionTaskDelegate {
  private let moved: @Sendable (Double) -> Void

  init(_ moved: @escaping @Sendable (Double) -> Void) {
    self.moved = moved
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64, totalBytesExpectedToSend: Int64) {
    guard totalBytesExpectedToSend > 0 else { return }
    moved(Double(totalBytesSent) / Double(totalBytesExpectedToSend))
  }
}

enum FPSAPI {
  private static func makeRequest(_ action: String, session: FPSSession, timeout: TimeInterval, chat: Bool = false) throws -> URLRequest {
    guard let token = chat ? session.shareToken : session.token else { throw FPSError.signedOut }
    guard var components = URLComponents(string: session.server) else { throw FPSError.signedOut }
    components.path = (chat ? "/api/mobile/share/" : "/api/mobile/capture/") + action
    components.queryItems = [URLQueryItem(name: "lang", value: FPSStrings.lang)]
    guard let url = components.url else { throw FPSError.signedOut }
    var request = URLRequest(url: url, timeoutInterval: timeout)
    request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    // An instance that does not know this variant ("pt-BR") answers in its
    // base language, not in the system's (src/custom-headers.ts → languageHeader).
    if FPSStrings.lang.contains("-") {
      request.setValue("\(FPSStrings.lang), \(FPSStrings.lang.prefix(2));q=0.9", forHTTPHeaderField: "Accept-Language")
    }
    // The profile's custom headers (a proxy's token, flowplan#860), to its
    // own instance only; the app's own headers win.
    for (name, content) in session.headers ?? [:] where request.value(forHTTPHeaderField: name) == nil {
      request.setValue(content, forHTTPHeaderField: name)
    }
    return request
  }

  private static func check(_ data: Data, _ response: URLResponse) throws -> [String: Any] {
    let status: Int = (response as? HTTPURLResponse)?.statusCode ?? 0
    let json: [String: Any] = ((try? JSONSerialization.jsonObject(with: data)) as? [String: Any]) ?? [:]
    if status == 401 { throw FPSError.signedOut }
    guard (200..<300).contains(status) else {
      let message: String = (json["error"] as? String) ?? "HTTP \(status)"
      throw FPSError.server(message)
    }
    return json
  }

  static func targets(session: FPSSession) async throws -> FPSTargets {
    let request = try makeRequest("targets", session: session, timeout: 15)
    let data: Data
    let response: URLResponse
    do {
      (data, response) = try await URLSession.shared.data(for: request)
    } catch {
      throw FPSError.offline
    }
    let json = try check(data, response)
    var targets: [FPSTarget] = []
    var inboxId = ""
    if let inbox = json["inbox"] as? [String: Any], let id = inbox["id"] as? String {
      inboxId = id
      let name: String = (inbox["name"] as? String) ?? ""
      targets.append(FPSTarget(id: id, name: name, kind: "database", place: "", inbox: true))
    }
    for entry in (json["targets"] as? [[String: Any]]) ?? [] {
      guard let id = entry["id"] as? String, id != inboxId else { continue }
      let name: String = (entry["name"] as? String) ?? ""
      // Encrypted and PIN-locked pages take nothing from here.
      let encrypted: Bool = (entry["encrypted"] as? Bool) ?? false
      let locked: Bool = (entry["locked"] as? Bool) ?? false
      if name.isEmpty || encrypted || locked { continue }
      let space: String = (entry["space"] as? String) ?? ""
      let workspace: String = (entry["workspace"] as? String) ?? ""
      let place: String = [space, workspace].filter { !$0.isEmpty }.joined(separator: " · ")
      let kind: String = (entry["kind"] as? String) ?? "document"
      targets.append(FPSTarget(id: id, name: name, kind: kind, place: place, inbox: false))
    }
    // Spaces (Flowplan #569): only instances that list them take files as
    // pages of their own ("place" "pages"); older ones send none.
    for entry in (json["spaces"] as? [[String: Any]]) ?? [] {
      guard let id = entry["id"] as? String, let name = entry["name"] as? String, !name.isEmpty else { continue }
      let workspace: String = (entry["workspace"] as? String) ?? ""
      targets.append(FPSTarget(id: id, name: name, kind: "space", place: workspace, inbox: false))
    }
    let maxFiles: Int = (json["maxFiles"] as? NSNumber)?.intValue ?? 10
    let maxUploadMb: Double = (json["maxUploadMb"] as? NSNumber)?.doubleValue ?? 25
    return FPSTargets(targets: targets, maxFiles: maxFiles, maxUploadMb: maxUploadMb)
  }

  /// The chat conversations to share into (flowplan#955): those the person may write in, the
  /// most recent first – kind "chat". None without a share token (an older instance).
  static func conversations(session: FPSSession) async -> [FPSTarget] {
    guard session.shareToken != nil, let request = try? makeRequest("conversations", session: session, timeout: 15, chat: true) else { return [] }
    guard let (data, response) = try? await URLSession.shared.data(for: request), let json = try? check(data, response) else { return [] }
    var out: [FPSTarget] = []
    for entry in (json["conversations"] as? [[String: Any]]) ?? [] {
      guard let id = entry["id"] as? String, let title = entry["title"] as? String, !title.isEmpty else { continue }
      let workspace: String = (entry["workspace"] as? String) ?? ""
      out.append(FPSTarget(id: id, name: String(title.prefix(120)), kind: "chat", place: workspace, inbox: false))
    }
    return out
  }

  /// The upload; without an answer once more (same body, same
  /// Idempotency-Key), then offline.
  private static func uploadTwice(_ request: URLRequest, fromFile file: URL, progress: FPSUploadProgress?) async throws -> (Data, URLResponse) {
    do {
      return try await URLSession.shared.upload(for: request, fromFile: file, delegate: progress)
    } catch {
      do {
        return try await URLSession.shared.upload(for: request, fromFile: file, delegate: progress)
      } catch {
        throw FPSError.offline
      }
    }
  }

  /// A file's content in pieces, never all of it in memory.
  private static func append(_ file: URL, to body: FileHandle) throws {
    let input = try FileHandle(forReadingFrom: file)
    defer { try? input.close() }
    var more = true
    while more {
      more = try autoreleasepool { () throws -> Bool in
        guard let piece = try input.read(upToCount: 1_048_576), !piece.isEmpty else { return false }
        try body.write(contentsOf: piece)
        return true
      }
    }
  }

  /// Saves; the multipart body goes through a file (photos and PDFs can be
  /// large, the extension has little memory). `key` is the share's
  /// Idempotency-Key: the same on every attempt to save the same content,
  /// so the instance saves it once.
  static func save(session: FPSSession, target: FPSTarget, title: String, text: String, link: String, files: [FPSFile], key: String = UUID().uuidString, progress: FPSUploadProgress? = nil) async throws {
    var request = try makeRequest("save", session: session, timeout: 120)
    let boundary = "FlowplanShare-" + UUID().uuidString
    request.httpMethod = "POST"
    request.setValue("multipart/form-data; boundary=" + boundary, forHTTPHeaderField: "Content-Type")
    request.setValue(key, forHTTPHeaderField: "Idempotency-Key")
    var body = Data()
    func field(_ name: String, _ value: String) {
      body.append(Data(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + name + "\"\r\n\r\n").utf8))
      body.append(Data(value.utf8))
      body.append(Data("\r\n".utf8))
    }
    if target.kind == "chat" {
      // One message in the conversation (POST /api/mobile/share/send); the
      // share's key is its message id, so a repeat sends it once.
      request = try makeRequest("send", session: session, timeout: 120, chat: true)
      request.httpMethod = "POST"
      request.setValue("multipart/form-data; boundary=" + boundary, forHTTPHeaderField: "Content-Type")
      field("channelId", target.id)
      field("messageId", key.lowercased())
      if !title.isEmpty { field("title", title) }
      if !text.isEmpty { field("text", text) }
      if !link.isEmpty { field("url", link) }
    } else if target.kind == "space" {
      // Every file a page of its own in the space; title, text and link stay out.
      field("place", "pages")
      field("spaceId", target.id)
    } else {
      field("targetId", target.inbox ? "inbox" : target.id)
      field("place", "subpage")
      if !title.isEmpty { field("title", title) }
      if !text.isEmpty { field("text", text) }
      if !link.isEmpty { field("url", link) }
    }
    let upload = FileManager.default.temporaryDirectory.appendingPathComponent(boundary)
    try Data().write(to: upload)
    defer { try? FileManager.default.removeItem(at: upload) }
    let out = try FileHandle(forWritingTo: upload)
    for file in files {
      let safeName: String = file.name.replacingOccurrences(of: "\"", with: "'").replacingOccurrences(of: "\r", with: "").replacingOccurrences(of: "\n", with: "")
      body.append(Data(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"" + safeName + "\"\r\n").utf8))
      body.append(Data(("Content-Type: " + file.type + "\r\n\r\n").utf8))
      try out.write(contentsOf: body)
      try append(file.url, to: out)
      body = Data("\r\n".utf8)
    }
    body.append(Data(("--" + boundary + "--\r\n").utf8))
    try out.write(contentsOf: body)
    try out.close()
    let (data, response) = try await uploadTwice(request, fromFile: upload, progress: progress)
    _ = try check(data, response)
    FPSShared.defaults?.set(target.inbox ? "inbox" : target.id, forKey: "flowplan.share.lastTarget." + session.profile)
  }
}
