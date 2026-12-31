import FlowplanCore
import ImageIO
import SwiftUI
import UIKit

/// Pictures of the server (§5 `/api/display/media/{id}?w=`): only paths of
/// the paired server (`ServerAddress.resolve` refuses any other host), in
/// the width the place needs, decoded no larger than that, and kept in a
/// cache with a limit, so a display running for weeks does not grow.
@MainActor
final class ImageStore {
    /// Decoded pictures take width × height × 4 bytes: about ten 1080p
    /// pictures, or two and a half in 4K.
    static let limit = 96 * 1024 * 1024
    /// Seconds until a picture that failed is asked for again.
    nonisolated static let retryAfter: TimeInterval = 60

    private var cache = LRUCache<String, UIImage>(limit: ImageStore.limit)
    private var loading: [String: Task<UIImage?, Never>] = [:]
    private var failedAt: [String: Date] = [:]
    private let model: DisplayModel

    init(model: DisplayModel) { self.model = model }

    private func key(_ path: String, _ width: Int) -> String { "\(MediaWidth.pick(pixels: Double(width)))|\(path)" }

    func cached(_ path: String, width: Int) -> UIImage? { cache.value(key(path, width)) }

    /// In whatever width it is there, until the right one is loaded.
    func cached(_ path: String) -> UIImage? {
        MediaWidth.steps.reversed().lazy.compactMap { self.cache.value(self.key(path, $0)) }.first
    }

    func image(_ path: String, width: Int) async -> UIImage? {
        let key = key(path, width)
        if let image = cache.value(key) { return image }
        // A picture that failed is not asked for again every second.
        if let failed = failedAt[key], Date().timeIntervalSince(failed) < ImageStore.retryAfter { return nil }
        if let task = loading[key] { return await task.value }
        let pixels = MediaWidth.pick(pixels: Double(width))
        let task = Task<UIImage?, Never> { [model] in
            guard let data = try? await model.loadMedia(path: path, width: pixels) else { return nil }
            return await Task.detached(priority: .utility) { ImageStore.decode(data, maxPixels: pixels) }.value
        }
        loading[key] = task
        let image = await task.value
        loading[key] = nil
        if let image {
            cache.insert(image, for: key, cost: ImageStore.cost(image))
            failedAt[key] = nil
        } else {
            failedAt[key] = Date()
            if failedAt.count > 200 { failedAt = [:] }
        }
        return image
    }

    /// Loads ahead, for the next item of the playlist.
    func prefetch(_ pictures: [(path: String, width: Int)]) async {
        for (path, width) in pictures.prefix(8) where cached(path, width: width) == nil {
            _ = await image(path, width: width)
        }
    }

    func removeAll() {
        for task in loading.values { task.cancel() }
        loading = [:]
        failedAt = [:]
        cache.removeAll()
    }

    var bytes: Int { cache.cost }

    nonisolated static func cost(_ image: UIImage) -> Int {
        guard let cg = image.cgImage else { return 1 }
        return cg.bytesPerRow * cg.height
    }

    /// Decoded at most `maxPixels` wide (ImageIO's thumbnail, without the
    /// full picture in memory first).
    nonisolated static func decode(_ data: Data, maxPixels: Int) -> UIImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixels,
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        return UIImage(cgImage: image)
    }
}

private struct ImageStoreKey: EnvironmentKey {
    static let defaultValue: ImageStore? = nil
}

extension EnvironmentValues {
    var images: ImageStore? {
        get { self[ImageStoreKey.self] }
        set { self[ImageStoreKey.self] = newValue }
    }
}

/// A picture of the server at the width it is shown. Takes its place at
/// once (from `aspect`), so nothing jumps when it arrives.
struct RemoteImage: View {
    let path: String
    var aspect: CGFloat?
    var fill = false
    var label: String?

    @Environment(\.images) private var images
    @Environment(\.displayScale) private var scale
    @State private var image: UIImage?

    var body: some View {
        GeometryReader { geometry in
            let pixels = Int((geometry.size.width * max(1, scale)).rounded(.up))
            // A picture loaded ahead is there in the first frame already, also
            // in place of the one before.
            let shown = images?.cached(path, width: pixels) ?? images?.cached(path) ?? image
            ZStack {
                if let image = shown {
                    Image(uiImage: image)
                        .resizable()
                        .aspectRatio(contentMode: fill ? .fill : .fit)
                        .frame(width: geometry.size.width, height: geometry.size.height)
                        .clipped()
                        .transition(.opacity)
                } else {
                    RoundedRectangle(cornerRadius: 16)
                        .fill(.quaternary)
                }
            }
            .task(id: "\(path)|\(MediaWidth.pick(pixels: Double(pixels)))") {
                guard let images, pixels > 0 else { return }
                // One that is not there is asked for again as long as it is shown:
                // after a power cut the Apple TV is up before the router or the
                // server, and a screen that stays would keep the grey box.
                while !Task.isCancelled {
                    let loaded = await images.image(path, width: pixels)
                    if Task.isCancelled { return }
                    image = loaded
                    if loaded != nil { return }
                    try? await Task.sleep(for: .seconds(ImageStore.retryAfter))
                }
            }
        }
        .aspectRatio(aspect, contentMode: .fit)
        .accessibilityElement()
        .accessibilityLabel(label ?? "")
        .accessibilityHidden(label?.isEmpty ?? true)
        .accessibilityAddTraits(.isImage)
    }
}

/// QR codes of a content (§5 `qr`), drawn on the device. Kept only in
/// memory: they may hold a Wi-Fi password.
@MainActor
enum QRCodes {
    private static var cache = LRUCache<String, UIImage>(limit: 24)

    static func image(_ text: String) -> UIImage? {
        if let image = cache.value(text) { return image }
        guard let image = QRCode.image(text) else { return nil }
        cache.insert(image, for: text, cost: 1)
        return image
    }
}

struct QRImage: View {
    let text: String

    var body: some View {
        if let image = QRCodes.image(text) {
            Image(uiImage: image)
                .interpolation(.none)
                .resizable()
                .aspectRatio(1, contentMode: .fit)
                .padding(24)
                .background(.white, in: RoundedRectangle(cornerRadius: 20))
        } else {
            RoundedRectangle(cornerRadius: 20).fill(.quaternary).aspectRatio(1, contentMode: .fit)
        }
    }
}
