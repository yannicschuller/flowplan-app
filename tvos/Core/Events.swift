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
    /// `recording` events: what is recorded now; nil (`null`) means no
    /// recording any more. An event without the field (an older server)
    /// counts as a running recording.
    public var recording: Recording?

    private enum CodingKeys: String, CodingKey { case callId, type, name, text, recording }

    public init(callId: String = "", type: Kind, name: String? = nil, text: String? = nil, recording: Recording? = nil) {
        self.callId = callId
        self.type = Open(type)
        self.name = name
        self.text = text
        self.recording = recording
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        _callId = try container.decode(Default<Blank>.self, forKey: .callId)
        type = try container.decode(Open<Kind>.self, forKey: .type)
        _name = (try? container.decodeIfPresent(Safe<String>.self, forKey: .name)) ?? Safe(wrappedValue: nil)
        _text = (try? container.decodeIfPresent(Safe<String>.self, forKey: .text)) ?? Safe(wrappedValue: nil)
        if !container.contains(.recording) {
            recording = type.known == .recording ? Recording(status: .recording) : nil
        } else if (try? container.decodeNil(forKey: .recording)) == true {
            recording = nil
        } else {
            // Something that cannot be read: rather shown than hidden.
            recording = (try? container.decode(Recording.self, forKey: .recording)) ?? Recording(status: .recording)
        }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        try container.encode(callId, forKey: .callId)
        try container.encode(type, forKey: .type)
        try container.encodeIfPresent(name, forKey: .name)
        try container.encodeIfPresent(text, forKey: .text)
        try container.encode(recording, forKey: .recording)
    }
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
