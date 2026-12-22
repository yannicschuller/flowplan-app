import Foundation

/// A small cache with a limit on what it holds (bytes of pictures, for
/// instance): the least recently used entries go first. A display runs for
/// weeks, so nothing it keeps may grow without a bound.
public struct LRUCache<Key: Hashable, Value> {
    public let limit: Int
    public private(set) var cost = 0
    private var entries: [Key: (value: Value, cost: Int, used: UInt64)] = [:]
    private var clock: UInt64 = 0

    public init(limit: Int) { self.limit = max(0, limit) }

    public var count: Int { entries.count }

    public mutating func value(_ key: Key) -> Value? {
        guard var entry = entries[key] else { return nil }
        clock += 1
        entry.used = clock
        entries[key] = entry
        return entry.value
    }

    public func peek(_ key: Key) -> Value? { entries[key]?.value }

    /// An entry larger than the whole limit is not kept.
    public mutating func insert(_ value: Value, for key: Key, cost: Int) {
        remove(key)
        guard cost <= limit else { return }
        clock += 1
        entries[key] = (value, cost, clock)
        self.cost += cost
        while self.cost > limit, let oldest = entries.min(by: { $0.value.used < $1.value.used })?.key {
            remove(oldest)
        }
    }

    public mutating func remove(_ key: Key) {
        if let old = entries.removeValue(forKey: key) { cost -= old.cost }
    }

    public mutating func removeAll(where drop: (Key) -> Bool) {
        for key in entries.keys where drop(key) { remove(key) }
    }

    public mutating func removeAll() {
        entries = [:]
        cost = 0
    }
}
