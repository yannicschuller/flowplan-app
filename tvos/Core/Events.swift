import Foundation

// The event stream (displays.md §3): Server-Sent Events that mostly say
// "read again". An unknown event is ignored.

/// One message of a Server-Sent Events stream.
public struct SSEMessage: Sendable, Equatable {
    public var event: String
    public var data: String
}

/// Reads an event stream line by line (without the line break). A blank
/// line ends a message; lines starting with `:` are comments (the server's
/// sign of life every 20 s).
public struct SSEParser: Sendable {
    private var event = ""
    private var data: [String] = []
    private var hasData = false

    public init() {}

    public mutating func feed(_ line: String) -> SSEMessage? {
        if line.isEmpty {
            defer { reset() }
            guard hasData || !event.isEmpty else { return nil }
            return SSEMessage(event: event.isEmpty ? "message" : event, data: data.joined(separator: "\n"))
        }
        if line.hasPrefix(":") { return nil }
        let field: Substring
        var value: Substring
        if let colon = line.firstIndex(of: ":") {
            field = line[..<colon]
            value = line[line.index(after: colon)...]
            if value.hasPrefix(" ") { value = value.dropFirst() }
        } else {
            field = Substring(line)
            value = ""
        }
        switch field {
        case "event": event = String(value)
        case "data":
            data.append(String(value))
            hasData = true
        default: break // id, retry and anything new
        }
        return nil
    }

    private mutating func reset() {
        event = ""
        data = []
        hasData = false
    }
}

public struct PresentMove: Codable, Sendable, Equatable {
    public struct Point: Codable, Sendable, Equatable {
        @Default<Zero> public var x: Double
        @Default<Zero> public var y: Double
    }

    public struct Zoom: Codable, Sendable, Equatable {
        @Default<Zero> public var x: Double
        @Default<Zero> public var y: Double
        @Safe public var scale: Double?
    }

    @Default<Blank> public var id: String
    @Safe public var index: Int?
    @Safe public var pointer: Point?
    @Safe public var zoom: Zoom?
}

public struct CallEvent: Codable, Sendable, Equatable {
    public enum Kind: String, Sendable { case captions, recording, ended }
    @Default<Blank> public var callId: String
    public var type: Open<Kind>
    @Safe public var name: String?
    @Safe public var text: String?
}

public enum DisplayEvent: Sendable, Equatable {
    case state
    case content(id: String, rev: String?)
    case present(PresentMove)
    case notes(rev: String?)
    case call(CallEvent)
    case identify
    case reload
    case unknown(String)

    private struct IdRev: Decodable {
        @Default<Blank> var id: String
        @Safe var rev: String?
    }

    public init(_ message: SSEMessage) {
        let data = Data((message.data.isEmpty ? "{}" : message.data).utf8)
        func read<T: Decodable>(_: T.Type) -> T? {
            (try? JSONDecoder.display.decode(T.self, from: data)) ?? (try? JSONDecoder.display.decode(T.self, from: Data("{}".utf8)))
        }
        switch message.event {
        case "state": self = .state
        case "content":
            let body = read(IdRev.self)
            self = .content(id: body?.id ?? "", rev: body?.rev)
        case "present": self = read(PresentMove.self).map(DisplayEvent.present) ?? .unknown(message.event)
        case "notes": self = .notes(rev: read(IdRev.self)?.rev)
        case "call": self = read(CallEvent.self).map(DisplayEvent.call) ?? .unknown(message.event)
        case "identify": self = .identify
        case "reload": self = .reload
        default: self = .unknown(message.event)
        }
    }
}
