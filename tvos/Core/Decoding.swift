import Foundation

// Tolerant decoding for everything the server sends. The server may be newer
// than the app (displays.md §1): unknown fields, unknown `type` values,
// unknown colours and kinds, a missing field or one of another type never
// make a whole answer fail. What cannot be read becomes nil, a default or
// an empty list, and an element of a list that cannot be read is left out.

/// Epoch milliseconds, as every time in the contract.
public typealias Millis = Double

extension Millis {
    public var date: Date { Date(timeIntervalSince1970: self / 1000) }
    public init(date: Date) { self = (date.timeIntervalSince1970 * 1000).rounded() }
}

/// A value of an open set (a kind, a status, a colour): the raw string is
/// kept, `known` is nil for a value this app does not know yet.
public struct Open<Known: RawRepresentable & Sendable>: Codable, Sendable, Hashable, CustomStringConvertible where Known.RawValue == String {
    public var raw: String
    public init(_ known: Known) { raw = known.rawValue }
    public init(raw: String) { self.raw = raw }
    public var known: Known? { Known(rawValue: raw) }
    public var description: String { raw }

    public init(from decoder: Decoder) throws {
        raw = (try? decoder.singleValueContainer().decode(String.self)) ?? ""
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(raw)
    }

    public static func == (lhs: Open, rhs: Open) -> Bool { lhs.raw == rhs.raw }
    public func hash(into hasher: inout Hasher) { hasher.combine(raw) }
    public static func == (lhs: Open, rhs: Known) -> Bool { lhs.raw == rhs.rawValue }
}

/// An optional field: missing, null or of another type is nil.
@propertyWrapper
public struct Safe<Value: Codable & Sendable & Equatable>: Codable, Sendable, Equatable {
    public var wrappedValue: Value?
    public init(wrappedValue: Value?) { self.wrappedValue = wrappedValue }

    public init(from decoder: Decoder) throws {
        wrappedValue = try? decoder.singleValueContainer().decode(Value.self)
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        if let wrappedValue { try container.encode(wrappedValue) } else { try container.encodeNil() }
    }
}

/// A list: missing or not a list is empty, elements that cannot be read are
/// left out.
@propertyWrapper
public struct Lossy<Element: Codable & Sendable & Equatable>: Codable, Sendable, Equatable {
    public var wrappedValue: [Element]
    public init(wrappedValue: [Element]) { self.wrappedValue = wrappedValue }

    private struct Skip: Decodable { init(from decoder: Decoder) throws {} }

    public init(from decoder: Decoder) throws {
        var result: [Element] = []
        if var container = try? decoder.unkeyedContainer() {
            while !container.isAtEnd {
                if let element = try? container.decode(Element.self) {
                    result.append(element)
                } else if (try? container.decode(Skip.self)) == nil {
                    break
                }
            }
        }
        wrappedValue = result
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(wrappedValue)
    }
}

/// The value a field has when the server leaves it out.
public protocol FieldDefault {
    associatedtype Value: Codable & Sendable & Equatable
    static var value: Value { get }
}

public enum False: FieldDefault { public static var value: Bool { false } }
public enum True: FieldDefault { public static var value: Bool { true } }
public enum Zero: FieldDefault { public static var value: Double { 0 } }
public enum ZeroInt: FieldDefault { public static var value: Int { 0 } }
public enum Blank: FieldDefault { public static var value: String { "" } }

/// A field with a default: missing, null or of another type is the default.
@propertyWrapper
public struct Default<D: FieldDefault>: Codable, Sendable, Equatable {
    public var wrappedValue: D.Value
    public init(wrappedValue: D.Value) { self.wrappedValue = wrappedValue }
    public init() { wrappedValue = D.value }

    public init(from decoder: Decoder) throws {
        wrappedValue = (try? decoder.singleValueContainer().decode(D.Value.self)) ?? D.value
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(wrappedValue)
    }
}

// Synthesized decoding asks for these with `decode(_:forKey:)`; a missing key
// must not throw.
extension KeyedDecodingContainer {
    public func decode<V>(_ type: Safe<V>.Type, forKey key: Key) throws -> Safe<V> {
        (try? decodeIfPresent(type, forKey: key)) ?? Safe(wrappedValue: nil)
    }

    public func decode<E>(_ type: Lossy<E>.Type, forKey key: Key) throws -> Lossy<E> {
        (try? decodeIfPresent(type, forKey: key)) ?? Lossy(wrappedValue: [])
    }

    public func decode<D>(_ type: Default<D>.Type, forKey key: Key) throws -> Default<D> {
        (try? decodeIfPresent(type, forKey: key)) ?? Default()
    }

    public func decode<Known>(_ type: Open<Known>.Type, forKey key: Key) throws -> Open<Known> {
        (try? decodeIfPresent(type, forKey: key)) ?? Open(raw: "")
    }
}

/// Reads the `type` of a polymorphic element (a tile, a block, content).
struct TypeKey: Decodable {
    let type: String
    init(from decoder: Decoder) throws {
        let container = try? decoder.container(keyedBy: Keys.self)
        type = (try? container?.decodeIfPresent(String.self, forKey: .type)) ?? ""
    }
    enum Keys: String, CodingKey { case type }
}

struct TypeOnly: Encodable {
    let type: String
}

extension Encoder {
    func encodeType(_ type: String) throws {
        try TypeOnly(type: type).encode(to: self)
    }
}

extension JSONDecoder {
    public static let display = JSONDecoder()
}

extension JSONEncoder {
    public static let display: JSONEncoder = {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return encoder
    }()
}
