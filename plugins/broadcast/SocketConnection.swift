import Foundation

/// A Unix domain socket to the app's screen capturer in the App Group's container, written as a
/// stream on its own thread.
final class FPBSocketConnection: NSObject, StreamDelegate {
  var didOpen: (() -> Void)?
  var didClose: ((Error?) -> Void)?
  var streamHasSpaceAvailable: (() -> Void)?

  private let path: String
  private var socket: Int32 = -1
  private var input: InputStream?
  private var output: OutputStream?
  private var thread: Thread?
  private var runLoop: RunLoop?
  private var closed = false

  init?(path: String) {
    guard !path.isEmpty else { return nil }
    self.path = path
    super.init()
  }

  /// true once connected (the app listens).
  func open() -> Bool {
    if socket >= 0 { Darwin.close(socket) }
    socket = Darwin.socket(AF_UNIX, SOCK_STREAM, 0)
    guard socket >= 0 else { return false }
    var address = sockaddr_un()
    address.sun_family = sa_family_t(AF_UNIX)
    let bytes = Array(path.utf8)
    let capacity = MemoryLayout.size(ofValue: address.sun_path)
    guard bytes.count < capacity else { return false }
    withUnsafeMutableBytes(of: &address.sun_path) { raw in
      for (index, byte) in bytes.enumerated() { raw[index] = byte }
      raw[bytes.count] = 0
    }
    let result = withUnsafePointer(to: &address) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.connect(socket, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
    }
    guard result == 0 else {
      Darwin.close(socket)
      socket = -1
      return false
    }
    var read: Unmanaged<CFReadStream>?
    var write: Unmanaged<CFWriteStream>?
    CFStreamCreatePairWithSocket(kCFAllocatorDefault, socket, &read, &write)
    input = read?.takeRetainedValue()
    output = write?.takeRetainedValue()
    guard let input = input, let output = output else { return false }
    input.setProperty(kCFBooleanTrue, forKey: Stream.PropertyKey(kCFStreamPropertyShouldCloseNativeSocket as String))
    output.setProperty(kCFBooleanTrue, forKey: Stream.PropertyKey(kCFStreamPropertyShouldCloseNativeSocket as String))
    input.delegate = self
    output.delegate = self
    let thread = Thread { [weak self] in
      guard let self = self else { return }
      let loop = RunLoop.current
      self.runLoop = loop
      input.schedule(in: loop, forMode: .default)
      output.schedule(in: loop, forMode: .default)
      input.open()
      output.open()
      while !self.closed && loop.run(mode: .default, before: .distantFuture) {}
    }
    thread.name = "app.flowplan.broadcast.socket"
    self.thread = thread
    thread.start()
    return true
  }

  func close() {
    guard !closed else { return }
    closed = true
    input?.delegate = nil
    output?.delegate = nil
    input?.close()
    output?.close()
    if let loop = runLoop {
      input?.remove(from: loop, forMode: .default)
      output?.remove(from: loop, forMode: .default)
    }
    thread?.cancel()
  }

  func write(_ buffer: UnsafePointer<UInt8>, maxLength length: Int) -> Int {
    return output?.write(buffer, maxLength: length) ?? -1
  }

  func stream(_ stream: Stream, handle event: Stream.Event) {
    switch event {
    case .openCompleted:
      if stream === output { didOpen?() }
    case .hasBytesAvailable:
      // The app never sends anything; reading tells when it went away.
      if stream === input, let input = input {
        var byte: UInt8 = 0
        if input.read(&byte, maxLength: 1) == 0 {
          close()
          didClose?(nil)
        }
      }
    case .hasSpaceAvailable:
      if stream === output { streamHasSpaceAvailable?() }
    case .errorOccurred:
      close()
      didClose?(stream.streamError)
    case .endEncountered:
      close()
      didClose?(nil)
    default:
      break
    }
  }
}
