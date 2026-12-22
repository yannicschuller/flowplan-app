import Foundation
import Testing
@testable import FlowplanCore

@Suite("Server address")
struct AddressTests {
    private func parse(_ text: String, local: Bool = false) -> String? {
        try? ServerAddress.parse(text, allowLocalHTTP: local).get().url.absoluteString
    }

    @Test func normalises() {
        #expect(parse("https://app.flowplan.org") == "https://app.flowplan.org")
        #expect(parse("  app.flowplan.org/some/path?x=1#y ") == "https://app.flowplan.org")
        #expect(parse("HTTPS://App.Flowplan.ORG:443/") == "https://app.flowplan.org")
        #expect(parse("flowplan.example:8443") == "https://flowplan.example:8443")
    }

    @Test func refusesWhatIsNoAddress() {
        #expect(ServerAddress.parse("   ", allowLocalHTTP: true) == .failure(.empty))
        #expect(ServerAddress.parse("ftp://x.example", allowLocalHTTP: true) == .failure(.invalid))
        #expect(ServerAddress.parse("https://user:pw@x.example", allowLocalHTTP: true) == .failure(.invalid))
        #expect(ServerAddress.parse("https://", allowLocalHTTP: true) == .failure(.invalid))
    }

    @Test func httpOnlyLocalAndOnlyInDebug() {
        #expect(parse("http://localhost:4400", local: true) == "http://localhost:4400")
        #expect(parse("http://192.168.1.20:3000", local: true) == "http://192.168.1.20:3000")
        #expect(parse("http://nas.local", local: true) == "http://nas.local")
        #expect(parse("http://nas", local: true) == "http://nas")
        #expect(ServerAddress.parse("http://flowplan.example", allowLocalHTTP: true) == .failure(.needsHTTPS))
        #expect(ServerAddress.parse("http://8.8.8.8", allowLocalHTTP: true) == .failure(.needsHTTPS))
        #expect(ServerAddress.parse("http://localhost:4400", allowLocalHTTP: false) == .failure(.needsHTTPS))
        #expect(ServerAddress.isLocal("172.20.0.1"))
        #expect(!ServerAddress.isLocal("172.32.0.1"))
        #expect(ServerAddress.isLocal("[::1]"))
    }

    @Test func mediaOnlyFromTheSameServer() throws {
        let server = try ServerAddress.parse("https://app.flowplan.org", allowLocalHTTP: false).get()
        #expect(server.resolve("/api/display/media/logo", query: [URLQueryItem(name: "w", value: "960")])?.absoluteString == "https://app.flowplan.org/api/display/media/logo?w=960")
        #expect(server.resolve("https://evil.example/x.png") == nil)
        #expect(server.resolve("//evil.example/x.png") == nil)
        #expect(server.resolve("api/display/media/logo") == nil)
        #expect(server.resolve("/\\evil.example") == nil)
        #expect(server.label == "app.flowplan.org")
        let local = try ServerAddress.parse("http://localhost:4400", allowLocalHTTP: true).get()
        #expect(local.resolve("/api/display/state")?.absoluteString == "http://localhost:4400/api/display/state")
        #expect(local.label == "http://localhost:4400")
    }

    @Test func mediaWidths() {
        #expect(MediaWidth.pick(pixels: 100) == 480)
        #expect(MediaWidth.pick(pixels: 961) == 1920)
        #expect(MediaWidth.pick(pixels: 9000) == 3840)
    }
}

@Suite("Event stream")
struct EventStreamTests {
    @Test func parsesEventsAndComments() {
        var parser = SSEParser()
        var messages: [SSEMessage] = []
        for line in [": hello", "", "event: state", "data: {}", "", "event: content", "data: {\"id\":\"a\",", "data: \"rev\":\"r2\"}", "", "data: plain", "", "event: identify", ""] {
            if let message = parser.feed(line) { messages.append(message) }
        }
        #expect(messages.map(\.event) == ["state", "content", "message", "identify"])
        #expect(messages[1].data == "{\"id\":\"a\",\n\"rev\":\"r2\"}")
        #expect(DisplayEvent(messages[0]) == .state)
        #expect(DisplayEvent(messages[1]) == .content(id: "a", rev: "r2"))
        #expect(DisplayEvent(messages[3]) == .identify)
    }

    @Test func eventsOfTheMock() {
        #expect(DisplayEvent(SSEMessage(event: "present", data: #"{"id":"present0","index":2,"pointer":{"x":0.6,"y":0.4}}"#)) == .present(try! JSONDecoder.display.decode(PresentMove.self, from: Data(#"{"id":"present0","index":2,"pointer":{"x":0.6,"y":0.4}}"#.utf8))))
        if case .call(let call) = DisplayEvent(SSEMessage(event: "call", data: #"{"callId":"call0","type":"captions","name":"Anna","text":"Hallo"}"#)) {
            #expect(call.type.known == .captions)
            #expect(call.text == "Hallo")
        } else { Issue.record("no call event") }
        #expect(DisplayEvent(SSEMessage(event: "reload", data: "{}")) == .reload)
        #expect(DisplayEvent(SSEMessage(event: "teleport", data: "{}")) == .unknown("teleport"))
        #expect(DisplayEvent(SSEMessage(event: "state", data: "not json")) == .state)
        #expect(DisplayEvent(SSEMessage(event: "content", data: "not json")) == .content(id: "", rev: nil))
    }

    @Test func splitsLinesKeepingBlankOnes() {
        var splitter = LineSplitter()
        var lines: [String] = []
        for byte in Array("a\n\nb\r\n\r\nc\rd\n".utf8) { lines += splitter.feed(byte) }
        #expect(lines == ["a", "", "b", "", "c", "d"])
    }
}

@Suite("Network layer")
struct APITests {
    let server = try! ServerAddress.parse("http://localhost:4400", allowLocalHTTP: true).get()

    @Test func stateWithETag() async throws {
        let transport = FakeTransport()
        try transport.on("/api/display/state", fixture: "state-busy", headers: ["ETag": "\"d1-abc\""])
        transport.on("/api/display/state", 304, json: "")
        let api = DisplayAPI(server: server, transport: transport, token: DisplayToken("fpt_x"), lang: "de")
        guard case .fresh(let state, let etag) = try await api.state(etag: nil) else { Issue.record("not fresh"); return }
        #expect(state.room?.name == "Alster")
        #expect(etag == "\"d1-abc\"")
        guard case .notModified = try await api.state(etag: etag) else { Issue.record("not 304"); return }
        let second = transport.requests[1]
        #expect(second.value(forHTTPHeaderField: "If-None-Match") == "\"d1-abc\"")
        #expect(second.value(forHTTPHeaderField: "Authorization") == "Bearer fpt_x")
        #expect(second.url?.query == "lang=de")
    }

    @Test func errors() async throws {
        let transport = FakeTransport()
        try transport.on("/api/display/state", 401, fixture: "unpaired")
        try transport.on("/api/display/content/nope", 403, fixture: "content-not-assigned")
        transport.on("/api/display/heartbeat", 503, json: #"{"error":"x","code":"mock"}"#)
        transport.on("/api/display/pair", 429, json: "{}", headers: ["Retry-After": "120"])
        try transport.on("/api/display/room/book", 409, fixture: "room-conflict")
        let api = DisplayAPI(server: server, transport: transport, token: DisplayToken("fpt_x"), lang: "de")
        await #expect(throws: APIError.unauthorized) { _ = try await api.state(etag: nil) }
        await #expect(throws: APIError.status(403, code: "not_assigned", retryAfter: nil)) { _ = try await api.content(id: "nope", etag: nil) }
        await #expect(throws: APIError.status(503, code: "mock", retryAfter: nil)) { try await api.heartbeat(Heartbeat(appVersion: "1", osVersion: "17", showing: "room", uptime: 1, error: nil)) }
        await #expect(throws: APIError.status(429, code: nil, retryAfter: 120)) { _ = try await api.pair(PairRequest(deviceId: "d", model: "m", appVersion: "1", osVersion: "17", lang: "de")) }
        await #expect(throws: APIError.unreachable(.cannotConnectToHost)) { _ = try await api.notes(etag: nil) }
        do {
            _ = try await api.room(.book, RoomActionBody(minutes: 30), key: UUID())
            Issue.record("no conflict")
        } catch APIError.conflict(let code, let state) {
            #expect(code == "conflict")
            #expect(state.room?.name == "Alster")
        }
        let book = try #require(transport.requests.last)
        #expect(book.value(forHTTPHeaderField: "Idempotency-Key") != nil)
        #expect(String(decoding: book.httpBody ?? Data(), as: UTF8.self) == #"{"minutes":30}"#)
    }

    @Test func pairingRequestsHaveNoToken() async throws {
        let transport = FakeTransport()
        try transport.on("/api/display/pair", 201, fixture: "pair")
        try transport.on("/api/display/pair/poll", fixture: "pair-paired")
        let api = DisplayAPI(server: server, transport: transport, token: DisplayToken("fpt_old"), lang: "de")
        let start = try await api.pair(PairRequest(deviceId: "d", model: "Apple TV", appVersion: "1.4.1", osVersion: "17.0", lang: "de"))
        let poll = try await api.poll(pairId: start.pairId, secret: start.secret)
        #expect(poll.token == "fpt_test")
        #expect(transport.requests.allSatisfy { $0.value(forHTTPHeaderField: "Authorization") == nil })
        let body = try JSONSerialization.jsonObject(with: transport.requests[0].httpBody ?? Data()) as? [String: String]
        #expect(body?["platform"] == "tvos")
        #expect(body?["deviceId"] == "d")
    }

    @Test func mediaRefusesOtherHosts() async throws {
        let api = DisplayAPI(server: server, transport: FakeTransport(), token: DisplayToken("fpt_x"), lang: "de")
        await #expect(throws: APIError.refused) { _ = try await api.media(path: "https://evil.example/a.png", width: 960) }
    }

    @Test func heartbeatSendsNullError() throws {
        let data = try JSONEncoder.display.encode(Heartbeat(appVersion: "1.4.1", osVersion: "17.0", showing: "room", uptime: 60, error: nil))
        #expect(String(decoding: data, as: UTF8.self) == #"{"appVersion":"1.4.1","error":null,"osVersion":"17.0","showing":"room","uptime":60}"#)
    }
}
