import Foundation

/// The address of the Flowplan server: scheme, host and port, nothing else.
/// Plain http is allowed only in a debug build and only for an address in
/// the local network (the mock in the simulator: http://localhost:4400).
public struct ServerAddress: Sendable, Equatable, Codable, CustomStringConvertible {
    public static let hosted = "https://app.flowplan.org"

    public let url: URL

    public enum Problem: Error, Sendable, Equatable {
        case empty
        case invalid
        /// http to an address outside the local network, or in a release build.
        case needsHTTPS
    }

    public var description: String { url.absoluteString }

    /// What the person reads: the host, with the port when there is one, and
    /// the scheme when it is not https.
    public var label: String {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false), let host = components.host else { return url.absoluteString }
        let port = components.port.map { ":\($0)" } ?? ""
        return components.scheme == "https" ? "\(host)\(port)" : "\(components.scheme ?? "http")://\(host)\(port)"
    }

    public init(url: URL) { self.url = url }

    public static func parse(_ input: String, allowLocalHTTP: Bool) -> Result<ServerAddress, Problem> {
        var text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return .failure(.empty) }
        if !text.contains("://") { text = "https://" + text }
        guard var components = URLComponents(string: text),
              let scheme = components.scheme?.lowercased(),
              let host = components.host?.lowercased(), !host.isEmpty,
              !host.contains(" "),
              components.user == nil, components.password == nil
        else { return .failure(.invalid) }
        guard scheme == "https" || scheme == "http" else { return .failure(.invalid) }
        if scheme == "http", !(allowLocalHTTP && isLocal(host)) { return .failure(.needsHTTPS) }
        components.scheme = scheme
        components.host = host
        components.path = ""
        components.query = nil
        components.fragment = nil
        if components.port == (scheme == "https" ? 443 : 80) { components.port = nil }
        guard let url = components.url else { return .failure(.invalid) }
        return .success(ServerAddress(url: url))
    }

    /// localhost, names without a dot, .local names and private, loopback
    /// and link-local addresses.
    public static func isLocal(_ host: String) -> Bool {
        let host = host.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
        if host == "localhost" || host.hasSuffix(".localhost") || host.hasSuffix(".local") { return true }
        if host.contains(":") {
            return host == "::1" || host.hasPrefix("fe80:") || host.hasPrefix("fc") || host.hasPrefix("fd")
        }
        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        let octets = parts.compactMap { UInt8($0) }
        if parts.count == 4, octets.count == 4 {
            switch (octets[0], octets[1]) {
            case (10, _), (127, _), (192, 168), (169, 254): return true
            case (172, let second): return (16...31).contains(second)
            default: return false
            }
        }
        return !host.contains(".")
    }

    /// The URL of a path the server named (`/api/display/media/logo`). Only
    /// paths of this server: anything with another host or a scheme is nil
    /// (displays.md §5: never load a URL from another host).
    public func resolve(_ path: String, query: [URLQueryItem] = []) -> URL? {
        guard path.hasPrefix("/"), !path.hasPrefix("//"), !path.contains("\\") else { return nil }
        guard var components = URLComponents(string: path), components.scheme == nil, components.host == nil else { return nil }
        let base = URLComponents(url: url, resolvingAgainstBaseURL: false)
        components.scheme = base?.scheme
        components.host = base?.host
        components.port = base?.port
        let items = (components.queryItems ?? []) + query
        components.queryItems = items.isEmpty ? nil : items
        return components.url
    }
}

/// The widths the server offers for pictures (§5).
public enum MediaWidth {
    public static let steps = [480, 960, 1920, 3840]

    /// The smallest step at least as wide as the place it fills, in pixels.
    public static func pick(pixels: Double) -> Int {
        steps.first { Double($0) >= pixels } ?? steps[steps.count - 1]
    }
}
