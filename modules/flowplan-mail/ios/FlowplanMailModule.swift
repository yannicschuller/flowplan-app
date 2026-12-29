import ExpoModulesCore
import Foundation
import Network

// A TLS socket for the background mail check (src/native/mail-watch.ts):
// implicit TLS only (IMAP on 993), the system's certificate check for the
// host name, TLS 1.2 at least. The IMAP conversation itself is TypeScript
// (src/mail-imap.ts); this module only moves bytes (base64 both ways).
// Before a byte is written the connected address must be known and public –
// no loopback, private, link-local or other special ranges (as the
// instance's mail relay, lib/mail-relay-filter.ts in Flowplan).
public class FlowplanMailModule: Module {
  // Everything about the sockets happens on this serial queue.
  private let queue = DispatchQueue(label: "app.flowplan.mail")
  private var sockets: [String: MailSocket] = [:]

  public func definition() -> ModuleDefinition {
    Name("FlowplanMail")

    AsyncFunction("open") { (host: String, port: Int, timeoutMs: Int, promise: Promise) in
      guard port > 0, port < 65536, let nwPort = NWEndpoint.Port(rawValue: UInt16(port)) else {
        promise.reject("ERR_MAIL_BAD_REQUEST", "port")
        return
      }
      let id = UUID().uuidString
      let socket = MailSocket(host: host, port: nwPort, queue: self.queue)
      self.queue.async {
        self.sockets[id] = socket
        socket.open(timeoutMs: timeoutMs) { error in
          if let error = error {
            self.sockets[id] = nil
            promise.reject(error.code, error.text)
          } else {
            promise.resolve(id)
          }
        }
      }
    }

    AsyncFunction("write") { (id: String, base64: String, promise: Promise) in
      self.queue.async {
        guard let socket = self.sockets[id], let data = Data(base64Encoded: base64) else {
          promise.reject("ERR_MAIL_CLOSED", "closed")
          return
        }
        socket.write(data) { error in
          if let error = error {
            promise.reject(error.code, error.text)
          } else {
            promise.resolve(nil)
          }
        }
      }
    }

    // A chunk of what the server sent (base64), or null once it closed.
    AsyncFunction("read") { (id: String, timeoutMs: Int, promise: Promise) in
      self.queue.async {
        guard let socket = self.sockets[id] else {
          promise.resolve(nil)
          return
        }
        socket.read(timeoutMs: timeoutMs) { data, error in
          if let error = error {
            promise.reject(error.code, error.text)
          } else if let data = data {
            promise.resolve(data.base64EncodedString())
          } else {
            promise.resolve(nil)
          }
        }
      }
    }

    Function("close") { (id: String) in
      self.queue.async {
        self.sockets.removeValue(forKey: id)?.close()
      }
    }

    // The app reloads or ends: no connection stays behind.
    OnDestroy {
      self.queue.async {
        for socket in self.sockets.values {
          socket.close()
        }
        self.sockets.removeAll()
      }
    }
  }
}

struct MailError: Sendable {
  let code: String
  let text: String

  init(_ code: String, _ text: String) {
    self.code = code
    self.text = text
  }

  /// A failure of the connection: the server's certificate (or TLS at all)
  /// apart from the network.
  init(connecting error: NWError) {
    if case .tls = error {
      self.init("ERR_MAIL_CERTIFICATE", String(describing: error))
    } else {
      self.init("ERR_MAIL_CONNECT", String(describing: error))
    }
  }
}

/// Lets an answer through once: the first of result, error and timeout.
/// Used on the module's queue only.
private final class Once: @unchecked Sendable {
  private var done = false

  func first() -> Bool {
    if done { return false }
    done = true
    return true
  }
}

final class MailSocket: @unchecked Sendable {
  private let connection: NWConnection
  private let queue: DispatchQueue

  init(host: String, port: NWEndpoint.Port, queue: DispatchQueue) {
    let tls = NWProtocolTLS.Options()
    sec_protocol_options_set_min_tls_protocol_version(tls.securityProtocolOptions, .TLSv12)
    let tcp = NWProtocolTCP.Options()
    tcp.connectionTimeout = 15
    let parameters = NWParameters(tls: tls, tcp: tcp)
    // Straight to the mail server: the address checked below is its own.
    parameters.preferNoProxies = true
    connection = NWConnection(host: NWEndpoint.Host(host), port: port, using: parameters)
    self.queue = queue
  }

  // On the module's queue, like every function here; so are the answers.
  func open(timeoutMs: Int, done: @escaping (MailError?) -> Void) {
    let once = Once()
    let finish: (MailError?) -> Void = { error in
      guard once.first() else { return }
      if error != nil { self.close() }
      done(error)
    }
    connection.stateUpdateHandler = { state in
      switch state {
      case .ready:
        // The address the system connected to: known and public only.
        guard case let .hostPort(host, _)? = self.connection.currentPath?.remoteEndpoint else {
          finish(MailError("ERR_MAIL_CONNECT", "address"))
          return
        }
        finish(MailSocket.isPublic(host) ? nil : MailError("ERR_MAIL_HOST_PRIVATE", "host"))
      case let .failed(error):
        finish(MailError(connecting: error))
        // After .ready the reader hears of it; the connection goes either way.
        self.close()
      case let .waiting(error):
        // No network, refused or a certificate that does not check out: the
        // system would keep trying; the next run does instead.
        finish(MailError(connecting: error))
      case .cancelled:
        finish(MailError("ERR_MAIL_CLOSED", "closed"))
      default:
        break
      }
    }
    connection.start(queue: queue)
    queue.asyncAfter(deadline: .now() + .milliseconds(min(max(1000, timeoutMs), 60000))) {
      finish(MailError("ERR_MAIL_TIMEOUT", "timeout"))
    }
  }

  func write(_ data: Data, done: @escaping (MailError?) -> Void) {
    connection.send(content: data, completion: .contentProcessed { error in
      if let error = error {
        done(MailError("ERR_MAIL_WRITE", String(describing: error)))
      } else {
        done(nil)
      }
    })
  }

  func read(timeoutMs: Int, done: @escaping (Data?, MailError?) -> Void) {
    let once = Once()
    let finish: (Data?, MailError?) -> Void = { data, error in
      if once.first() { done(data, error) }
    }
    connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, isComplete, error in
      if let data = data, !data.isEmpty {
        finish(data, nil)
      } else if let error = error {
        finish(nil, MailError("ERR_MAIL_READ", String(describing: error)))
      } else if isComplete {
        finish(nil, nil)
      } else {
        finish(Data(), nil)
      }
    }
    queue.asyncAfter(deadline: .now() + .milliseconds(min(max(1000, timeoutMs), 120000))) {
      guard once.first() else { return }
      // A pending receive cannot be called off: the connection goes.
      self.close()
      done(nil, MailError("ERR_MAIL_TIMEOUT", "timeout"))
    }
  }

  func close() {
    // The handler holds this object, and this object the connection.
    connection.stateUpdateHandler = nil
    connection.cancel()
  }

  // IPv4 outside the special-purpose blocks, IPv6 only global unicast
  // (2000::/3) without documentation, 6to4 and Teredo ranges; IPv4-mapped
  // addresses, and those a mobile network without IPv4 makes of one (NAT64,
  // 64:ff9b::/96), as the IPv4 address they carry.
  static func isPublic(_ host: NWEndpoint.Host) -> Bool {
    switch host {
    case let .ipv4(address):
      return isPublicV4([UInt8](address.rawValue))
    case let .ipv6(address):
      let b = [UInt8](address.rawValue)
      if b.count != 16 { return false }
      let mapped: [UInt8] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff]
      let nat64: [UInt8] = [0, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0]
      let prefix = Array(b[0..<12])
      if prefix == mapped || prefix == nat64 { return isPublicV4(Array(b[12..<16])) }
      if b[0] & 0xe0 != 0x20 { return false }
      if b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x0d && b[3] == 0xb8 { return false }
      if b[0] == 0x20 && b[1] == 0x01 && b[2] < 0x02 { return false }
      if b[0] == 0x20 && b[1] == 0x02 { return false }
      if b[0] == 0x3f && b[1] == 0xff && b[2] & 0xf0 == 0 { return false }
      return true
    default:
      return false
    }
  }

  static func isPublicV4(_ b: [UInt8]) -> Bool {
    if b.count != 4 { return false }
    let x = b[0], y = b[1], z = b[2]
    if x == 0 || x == 10 || x == 127 || x >= 224 { return false }
    if x == 100 && y >= 64 && y <= 127 { return false }
    if x == 169 && y == 254 { return false }
    if x == 172 && y >= 16 && y <= 31 { return false }
    if x == 192 && y == 168 { return false }
    if x == 192 && y == 0 && (z == 0 || z == 2) { return false }
    if x == 192 && y == 88 && z == 99 { return false }
    if x == 198 && (y == 18 || y == 19) { return false }
    if x == 198 && y == 51 && z == 100 { return false }
    if x == 203 && y == 0 && z == 113 { return false }
    return true
  }
}
