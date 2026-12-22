import Foundation
@testable import FlowplanCore

/// The mock's answers (tvos/Tests/Fixtures, written by `npm run tvos:fixtures`).
final class FixtureBundle {}

enum Fixture {
    static func data(_ name: String) throws -> Data {
        let bundle = Bundle(for: FixtureBundle.self)
        guard let url = bundle.url(forResource: name, withExtension: "json", subdirectory: "Fixtures") ?? bundle.url(forResource: name, withExtension: "json") else {
            throw CocoaError(.fileNoSuchFile)
        }
        return try Data(contentsOf: url)
    }

    static func decode<T: Decodable>(_ type: T.Type, _ name: String) throws -> T {
        try JSONDecoder.display.decode(T.self, from: data(name))
    }

    static let scenes = ["free", "busy", "private", "checkin", "wall", "off", "present", "board-present", "message", "share", "call", "recording"]
    static let contents = ["dashboard", "announcements", "roomPlan", "board", "calendar", "welcome", "qr", "page", "picture"]
}

/// A stand-in for the network: answers by path, records what was asked.
final class FakeTransport: HTTPTransport, @unchecked Sendable {
    struct Answer {
        var status: Int
        var body: Data
        var headers: [String: String] = [:]
    }

    private let lock = NSLock()
    private var answers: [String: [Answer]] = [:]
    private(set) var requests: [URLRequest] = []

    /// Answers for a path, used in order; the last one stays.
    func on(_ path: String, _ status: Int = 200, json: String = "{}", headers: [String: String] = [:]) {
        lock.withLock { answers[path, default: []].append(Answer(status: status, body: Data(json.utf8), headers: headers)) }
    }

    func on(_ path: String, _ status: Int = 200, fixture: String, headers: [String: String] = [:]) throws {
        let data = try Fixture.data(fixture)
        lock.withLock { answers[path, default: []].append(Answer(status: status, body: data, headers: headers)) }
    }

    /// From now on only this answer.
    func replace(_ path: String, _ status: Int = 200, json: String) {
        lock.withLock { answers[path] = [Answer(status: status, body: Data(json.utf8))] }
    }

    func clear(_ path: String) { lock.withLock { answers[path] = nil } }

    func count(_ path: String) -> Int { lock.withLock { requests.filter { $0.url?.path == path }.count } }

    private func answer(_ request: URLRequest) throws -> (Data, HTTPURLResponse) {
        try lock.withLock {
            requests.append(request)
            let path = request.url?.path ?? ""
            guard var list = answers[path], let first = list.first else { throw URLError(.cannotConnectToHost) }
            if list.count > 1 {
                list.removeFirst()
                answers[path] = list
            }
            if first.status == 0 { throw URLError(.notConnectedToInternet) }
            let response = HTTPURLResponse(url: request.url!, statusCode: first.status, httpVersion: "HTTP/1.1", headerFields: first.headers)!
            return (first.body, response)
        }
    }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        try answer(request)
    }

    func lines(_ request: URLRequest) async throws -> (AsyncThrowingStream<String, Error>, HTTPURLResponse) {
        let (data, response) = try answer(request)
        let text = String(decoding: data, as: UTF8.self)
        return (AsyncThrowingStream { continuation in
            if response.statusCode == 200 {
                for line in text.components(separatedBy: "\n") { continuation.yield(line) }
            }
            // The stream stays open, as a real one would.
        }, response)
    }
}
