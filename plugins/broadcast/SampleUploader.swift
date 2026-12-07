import CFNetwork
import CoreImage
import ImageIO
import CoreMedia
import Foundation
import ReplayKit

/// Sends one frame at a time to the app: an HTTP-like message (Content-Length, Buffer-Width,
/// Buffer-Height, Buffer-Orientation) with the frame as JPEG – the format the screen capturer of
/// @livekit/react-native-webrtc reads. A frame is dropped while the previous one is still on its
/// way.
final class FPBSampleUploader {
  private static let bufferSize = 10 * 1024
  private static let context = CIContext(options: [.cacheIntermediates: false])

  private let connection: FPBSocketConnection
  private let queue = DispatchQueue(label: "app.flowplan.broadcast.upload")
  private var ready = false
  private var data: Data?
  private var offset = 0
  private var busy = false

  init(connection: FPBSocketConnection) {
    self.connection = connection
    connection.didOpen = { [weak self] in self?.queue.async { self?.ready = true } }
    connection.streamHasSpaceAvailable = { [weak self] in
      self?.queue.async {
        guard let self = self else { return }
        self.ready = true
        self.busy = !self.sendChunk()
      }
    }
  }

  func send(sample buffer: CMSampleBuffer) {
    queue.async { [weak self] in
      guard let self = self, self.ready, !self.busy else { return }
      guard let message = self.message(from: buffer) else { return }
      self.busy = true
      self.data = message
      self.offset = 0
      self.busy = !self.sendChunk()
    }
  }

  /// true when the whole frame went out.
  private func sendChunk() -> Bool {
    guard let data = data, offset < data.count else {
      self.data = nil
      return true
    }
    let length = min(FPBSampleUploader.bufferSize, data.count - offset)
    let written = data.withUnsafeBytes { raw -> Int in
      guard let base = raw.bindMemory(to: UInt8.self).baseAddress else { return -1 }
      return connection.write(base.advanced(by: offset), maxLength: length)
    }
    if written > 0 { offset += written }
    if offset >= data.count {
      self.data = nil
      return true
    }
    // The rest when the stream has room again.
    ready = false
    return false
  }

  private func message(from buffer: CMSampleBuffer) -> Data? {
    guard let pixels = CMSampleBufferGetImageBuffer(buffer) else { return nil }
    let width = CVPixelBufferGetWidth(pixels)
    let height = CVPixelBufferGetHeight(pixels)
    // Half the size: plenty for a shared phone screen, and the call's video budget.
    let image = CIImage(cvPixelBuffer: pixels).transformed(by: CGAffineTransform(scaleX: 0.5, y: 0.5))
    guard let space = CGColorSpace(name: CGColorSpace.sRGB),
          let jpeg = FPBSampleUploader.context.jpegRepresentation(of: image, colorSpace: space, options: [kCGImageDestinationLossyCompressionQuality as CIImageRepresentationOption: 0.6])
    else { return nil }
    let orientation = (CMGetAttachment(buffer, key: RPVideoSampleOrientationKey as CFString, attachmentModeOut: nil) as? NSNumber)?.uint32Value ?? 1
    let response = CFHTTPMessageCreateResponse(kCFAllocatorDefault, 200, nil, kCFHTTPVersion1_1).takeRetainedValue()
    CFHTTPMessageSetHeaderFieldValue(response, "Content-Length" as CFString, String(jpeg.count) as CFString)
    CFHTTPMessageSetHeaderFieldValue(response, "Buffer-Width" as CFString, String(width / 2) as CFString)
    CFHTTPMessageSetHeaderFieldValue(response, "Buffer-Height" as CFString, String(height / 2) as CFString)
    CFHTTPMessageSetHeaderFieldValue(response, "Buffer-Orientation" as CFString, String(orientation) as CFString)
    CFHTTPMessageSetBody(response, jpeg as CFData)
    return CFHTTPMessageCopySerializedMessage(response)?.takeRetainedValue() as Data?
  }
}
