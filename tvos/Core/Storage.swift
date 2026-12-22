import Foundation
import Security

// What the display keeps. tvOS has no lasting documents folder, and the
// system may empty caches at any time: the token lives only in the keychain,
// the server address and the installation's id in the user defaults (small
// and lasting), the last state in the caches folder (may vanish).

/// The pairing that must survive: which server, which token.
public struct Pairing: Codable, Sendable, Equatable, CustomStringConvertible, CustomReflectable {
    public var server: ServerAddress
    public var token: String
    public var name: String?

    public init(server: ServerAddress, token: String, name: String?) {
        self.server = server
        self.token = token
        self.name = name
    }

    public var description: String { "Pairing(server: \(server), name: \(name ?? "-"))" }
    public var customMirror: Mirror { Mirror(self, children: ["server": server, "name": name as Any]) }
}

public protocol PairingStore: Sendable {
    func load() -> Pairing?
    func save(_ pairing: Pairing) throws
    func delete()
}

/// The keychain, readable after the first unlock (an Apple TV restarts
/// without anyone at it) and never leaving this device.
public struct KeychainPairingStore: PairingStore {
    private let service: String
    private let account = "display"

    public init(service: String = "app.flowplan.mobile.display") {
        self.service = service
    }

    private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }

    public func load() -> Pairing? {
        var query = query
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return try? JSONDecoder.display.decode(Pairing.self, from: data)
    }

    public func save(_ pairing: Pairing) throws {
        let data = try JSONEncoder.display.encode(pairing)
        SecItemDelete(query as CFDictionary)
        var item = query
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw KeychainError(status: status) }
    }

    public func delete() {
        SecItemDelete(query as CFDictionary)
    }
}

public struct KeychainError: Error, Sendable, Equatable {
    public let status: OSStatus
}

/// For tests and previews.
public final class MemoryPairingStore: PairingStore, @unchecked Sendable {
    private let lock = NSLock()
    private var pairing: Pairing?

    public init(_ pairing: Pairing? = nil) { self.pairing = pairing }

    public func load() -> Pairing? { lock.withLock { pairing } }
    public func save(_ pairing: Pairing) throws { lock.withLock { self.pairing = pairing } }
    public func delete() { lock.withLock { pairing = nil } }
}

/// Small lasting settings: the server last typed (for the next pairing) and
/// the id of this installation.
public struct DisplayPreferences: @unchecked Sendable {
    private let defaults: UserDefaults

    public init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    public var lastServer: String? {
        get { defaults.string(forKey: "display.server") }
        nonmutating set { defaults.set(newValue, forKey: "display.server") }
    }

    /// Created once per installation (§2 `deviceId`).
    public var deviceId: String {
        if let id = defaults.string(forKey: "display.deviceId") { return id }
        let id = UUID().uuidString.lowercased()
        defaults.set(id, forKey: "display.deviceId")
        return id
    }
}

/// The last state, to show at once after a start and while the server cannot
/// be reached (§10). Without media tokens and QR codes; may vanish anytime.
public struct StateCache: Sendable {
    private let file: URL?

    public init(directory: URL? = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first) {
        file = directory?.appendingPathComponent("display-state.json")
    }

    public struct Entry: Codable, Sendable, Equatable {
        public var server: ServerAddress
        public var state: DisplayState
        public var receivedAt: Date
    }

    public func load(server: ServerAddress) -> Entry? {
        guard let file, let data = try? Data(contentsOf: file), let entry = try? JSONDecoder.display.decode(Entry.self, from: data), entry.server == server else { return nil }
        return entry
    }

    /// Without the ETag: the scrubbed state is not the one it names.
    public func save(_ state: DisplayState, server: ServerAddress, receivedAt: Date) {
        guard let file else { return }
        let entry = Entry(server: server, state: StateCache.scrub(state), receivedAt: receivedAt)
        guard let data = try? JSONEncoder.display.encode(entry) else { return }
        try? data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    public func clear() {
        guard let file else { return }
        try? FileManager.default.removeItem(at: file)
    }

    /// The state without what must not be stored: media tokens, the share
    /// code and the guests' QR codes.
    public static func scrub(_ state: DisplayState) -> DisplayState {
        var state = state
        state.share = nil
        state.room?.guestQr = []
        return state
    }
}
