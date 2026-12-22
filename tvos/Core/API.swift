import Foundation

// The network layer: one call per endpoint of the contract, nothing else.
// It knows no state and no screens; DisplayModel decides what an answer
// means.

/// How requests leave the app. URLSession in the app, a stand-in in tests.
public protocol HTTPTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
    /// The lines of a streaming answer, blank lines included.
    func lines(_ request: URLRequest) async throws -> (AsyncThrowingStream<String, Error>, HTTPURLResponse)
}

public enum APIError: Error, Sendable, Equatable {
    /// 401: the token is gone. Delete it and pair again.
    case unauthorized
    /// Any other answer than the expected one.
    case status(Int, code: String?, retryAfter: Double?)
    /// No answer: offline, timeout, the server does not exist.
    case unreachable(URLError.Code)
    /// An answer that is not JSON of the expected shape at all.
    case undecodable
    /// A URL of another host, or not a path.
    case refused
    /// 409 of a room action with the fresh state (`conflict`, someone was
    /// faster): show that state.
    case conflict(code: String?, state: DisplayState)

    /// The code for the heartbeat's `error` (§3).
    public var code: String {
        switch self {
        case .unauthorized: "unauthorized"
        case .status(let status, let code, _): code ?? "http_\(status)"
        case .unreachable: "unreachable"
        case .undecodable: "undecodable"
        case .refused: "refused"
        case .conflict(let code, _): code ?? "conflict"
        }
    }
}

/// An answer that may be unchanged (ETag).
public enum Fetched<Value: Sendable>: Sendable {
    case fresh(Value, etag: String?)
    case notModified
}

public struct DisplayAPI: Sendable {
    public let server: ServerAddress
    public let transport: HTTPTransport
    public let token: DisplayToken?
    /// The language of error texts (`?lang=`).
    public let lang: String

    public init(server: ServerAddress, transport: HTTPTransport, token: DisplayToken? = nil, lang: String) {
        self.server = server
        self.transport = transport
        self.token = token
        self.lang = lang
    }

    public func with(token: DisplayToken?) -> DisplayAPI {
        DisplayAPI(server: server, transport: transport, token: token, lang: lang)
    }

    // MARK: Pairing (§2)

    public func pair(_ request: PairRequest) async throws -> PairStart {
        try await json(post("/api/display/pair", request, authorized: false), expect: [201, 200])
    }

    public func poll(pairId: String, secret: String) async throws -> PairPoll {
        struct Body: Encodable { let pairId: String; let secret: String }
        return try await json(post("/api/display/pair/poll", Body(pairId: pairId, secret: secret), authorized: false))
    }

    public func signOut() async throws {
        var request = try make("/api/display/token")
        request.httpMethod = "DELETE"
        let _: OK = try await json(request)
    }

    // MARK: State (§3)

    public func state(etag: String?) async throws -> Fetched<DisplayState> {
        try await tagged(make("/api/display/state"), etag: etag)
    }

    /// `GET /api/display/events`. The request has no timeout of its own;
    /// the caller watches for the sign of life.
    public func eventsRequest() throws -> URLRequest {
        var request = try make("/api/display/events")
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        request.timeoutInterval = 24 * 3600
        return request
    }

    public func events() async throws -> AsyncThrowingStream<String, Error> {
        let (lines, response) = try await transport.lines(eventsRequest())
        try check(response.statusCode, data: Data(), headers: response, expect: [200])
        return lines
    }

    public func heartbeat(_ beat: Heartbeat) async throws {
        let _: OK = try await json(post("/api/display/heartbeat", beat))
    }

    // MARK: Room (§4)

    /// A room action. `key` is new for every press of a button; 409
    /// `conflict` throws `APIError.conflict` with the fresh state.
    public func room(_ action: RoomAction, _ body: RoomActionBody, key: UUID) async throws -> RoomActionAnswer {
        var request = try post("/api/display/room/\(action.rawValue)", body)
        request.setValue(key.uuidString.lowercased(), forHTTPHeaderField: "Idempotency-Key")
        return try await json(request)
    }

    // MARK: Content (§5)

    public func content(id: String, etag: String?) async throws -> Fetched<Content> {
        try await tagged(make("/api/display/content/\(escape(id))"), etag: etag)
    }

    /// A picture the server named, at one of its widths.
    public func media(path: String, width: Int) async throws -> Data {
        guard let url = server.resolve(path, query: [URLQueryItem(name: "w", value: String(MediaWidth.pick(pixels: Double(width))))]) else { throw APIError.refused }
        let (data, response) = try await send(authorize(URLRequest(url: url)))
        try check(response.statusCode, data: data, headers: response, expect: [200])
        return data
    }

    // MARK: Presenting (§7)

    public func slide(present id: String, index: Int, etag: String?) async throws -> Fetched<Slide> {
        try await tagged(make("/api/display/present/\(escape(id))/slides/\(index)"), etag: etag)
    }

    public func move(present id: String, index: Int) async throws {
        struct Body: Encodable { let index: Int }
        let _: OK = try await json(post("/api/display/present/\(escape(id))", Body(index: index)))
    }

    // MARK: Calls and sharing (§8)

    public func join(_ body: CallJoinBody) async throws -> CallJoin {
        try await json(post("/api/display/call/join", body))
    }

    public func callToken(callId: String) async throws -> MediaAnswer {
        try await json(post("/api/display/call/token", ["callId": callId]))
    }

    public func callMedia(_ body: CallMediaBody) async throws {
        let _: OK = try await json(post("/api/display/call/media", body))
    }

    public func callAlive(callId: String) async throws {
        let _: OK = try await json(post("/api/display/call/alive", ["callId": callId]))
    }

    public func leave(callId: String) async throws {
        let _: OK = try await json(post("/api/display/call/leave", ["callId": callId]))
    }

    /// Somebody at the display pressed "microphone" or "camera" in a call that
    /// was sent here; never called without a press (§8).
    public func callSpeak(callId: String) async throws -> SpeakAnswer {
        try await json(post("/api/display/call/speak", ["callId": callId]))
    }

    public func stopShare() async throws {
        let _: OK = try await json(post("/api/display/share/stop", [String: String]()))
    }

    // MARK: Notes (§9)

    public func notes(etag: String?) async throws -> Fetched<Notes> {
        try await tagged(make("/api/display/notes"), etag: etag)
    }

    // MARK: - Plumbing

    private func escape(_ segment: String) -> String {
        segment.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? segment
    }

    func make(_ path: String, authorized: Bool = true) throws -> URLRequest {
        guard let url = server.resolve(path, query: [URLQueryItem(name: "lang", value: lang)]) else { throw APIError.refused }
        var request = URLRequest(url: url)
        request.timeoutInterval = 20
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        return authorized ? authorize(request) : request
    }

    private func authorize(_ request: URLRequest) -> URLRequest {
        var request = request
        if let token { request.setValue("Bearer \(token.value)", forHTTPHeaderField: "Authorization") }
        request.cachePolicy = .reloadIgnoringLocalCacheData
        return request
    }

    private func post(_ path: String, _ body: some Encodable, authorized: Bool = true) throws -> URLRequest {
        var request = try make(path, authorized: authorized)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder.display.encode(body)
        return request
    }

    private func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        do {
            return try await transport.send(request)
        } catch let error as URLError {
            throw APIError.unreachable(error.code)
        } catch let error as APIError {
            throw error
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw APIError.unreachable(.unknown)
        }
    }

    private func check(_ status: Int, data: Data, headers: HTTPURLResponse, expect: Set<Int>) throws {
        if expect.contains(status) { return }
        if status == 401 { throw APIError.unauthorized }
        let body = try? JSONDecoder.display.decode(ErrorBody.self, from: data)
        if status == 409, let state = body?.state { throw APIError.conflict(code: body?.code, state: state) }
        let retryAfter = headers.value(forHTTPHeaderField: "Retry-After").flatMap(Double.init)
        throw APIError.status(status, code: body?.code, retryAfter: retryAfter)
    }

    private func json<T: Decodable>(_ request: URLRequest, expect: Set<Int> = [200]) async throws -> T {
        let (data, response) = try await send(request)
        try check(response.statusCode, data: data, headers: response, expect: expect)
        guard let value = try? JSONDecoder.display.decode(T.self, from: data) else { throw APIError.undecodable }
        return value
    }

    private func tagged<T: Decodable & Sendable>(_ request: URLRequest, etag: String?) async throws -> Fetched<T> {
        var request = request
        if let etag { request.setValue(etag, forHTTPHeaderField: "If-None-Match") }
        let (data, response) = try await send(request)
        if response.statusCode == 304 { return .notModified }
        try check(response.statusCode, data: data, headers: response, expect: [200])
        guard let value = try? JSONDecoder.display.decode(T.self, from: data) else { throw APIError.undecodable }
        return .fresh(value, etag: response.value(forHTTPHeaderField: "ETag"))
    }
}

/// URLSession as the transport. Nothing is cached on disk.
public final class URLSessionTransport: HTTPTransport {
    private let session: URLSession

    public init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.waitsForConnectivity = false
        configuration.timeoutIntervalForRequest = 90
        configuration.timeoutIntervalForResource = 365 * 24 * 3600
        session = URLSession(configuration: configuration)
    }

    public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        return (data, http)
    }

    public func lines(_ request: URLRequest) async throws -> (AsyncThrowingStream<String, Error>, HTTPURLResponse) {
        let (bytes, response) = try await session.bytes(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        // URLSession's own `lines` leaves out blank lines, which end an event.
        let stream = AsyncThrowingStream<String, Error> { continuation in
            let task = Task {
                var splitter = LineSplitter()
                do {
                    for try await byte in bytes {
                        for line in splitter.feed(byte) { continuation.yield(line) }
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
        return (stream, http)
    }
}

/// Splits bytes into lines at LF, CR LF or CR.
public struct LineSplitter: Sendable {
    private var buffer: [UInt8] = []
    private var afterCR = false

    public init() {}

    public mutating func feed(_ byte: UInt8) -> [String] {
        switch byte {
        case 0x0A:
            if afterCR {
                afterCR = false
                return []
            }
            return [flush()]
        case 0x0D:
            afterCR = true
            return [flush()]
        default:
            afterCR = false
            buffer.append(byte)
            return []
        }
    }

    private mutating func flush() -> String {
        defer { buffer.removeAll(keepingCapacity: true) }
        return String(decoding: buffer, as: UTF8.self)
    }
}
