import FlowplanCore
import SwiftUI

/// Presenting (displays.md §7): slides and whiteboards full screen, always
/// whole on the screen. The neighbours are drawn as well, unseen, so their
/// pictures and layout are ready and a change is there in the same frame.
/// Pointer and zoom follow the events; left and right on the remote move
/// (PresentModel decides, this only draws).
struct PresentView: View {
    let model: DisplayModel
    let presentation: Present
    /// The device's own time (the model's `changedAt` is in it).
    let local: Date
    /// "Join" in the corner while the call of the running booking can be
    /// joined (§3), for 20 seconds; nil while it is not shown.
    var offer: Booking?
    /// A call could be joined: every press brings the corner back.
    var offerPossible = false

    @FocusState private var focused: Bool
    @FocusState private var joinFocused: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.images) private var images
    @Environment(\.displayScale) private var scale

    private var player: PresentModel { model.present }

    var body: some View {
        GeometryReader { geometry in
            let aspect = SlideCanvas.aspect(player.slide)
            let size = SlideCanvas.fit(geometry.size, aspect: aspect)
            ZStack {
                ForEach(drawn, id: \.self) { index in
                    if let slide = player.slides[index] {
                        let shown = index == player.shownIndex
                        SlideCanvas(slide: slide, size: SlideCanvas.fit(geometry.size, aspect: SlideCanvas.aspect(slide)), zoom: shown ? SlideZoom(player.zoom) : .none, animate: !reduceMotion)
                            .opacity(shown ? 1 : 0)
                            .accessibilityHidden(!shown)
                            .allowsHitTesting(false)
                    }
                }
                if player.shownIndex != nil {
                    PointerLayer(pointer: player.pointer, zoom: SlideZoom(player.zoom), animate: !reduceMotion)
                        .frame(width: size.width, height: size.height)
                        .clipped()
                } else {
                    Waiting(presentation: presentation, failed: player.failed.contains(player.index))
                }
            }
            .frame(width: geometry.size.width, height: geometry.size.height)
            .onAppear { player.prepare = { await prepare($0, space: geometry.size) } }
            .onDisappear { player.prepare = nil }
            .overlay(alignment: .bottomTrailing) {
                SlidePosition(index: player.index, count: player.count, title: presentation.title, by: presentation.by, waiting: player.isWaiting, shown: local.timeIntervalSince(player.changedAt) < 5 || player.isWaiting)
                    .padding(.trailing, max(0, (geometry.size.width - size.width) / 2) + 24)
                    .padding(.bottom, max(0, (geometry.size.height - size.height) / 2) + 24)
                    .animation(reduceMotion ? nil : .easeInOut(duration: 0.3), value: local.timeIntervalSince(player.changedAt) < 5 || player.isWaiting)
            }
        }
        .overlay(alignment: .topLeading) {
            if offer != nil {
                // The only focusable thing while shown: left and right
                // still move the slides.
                JoinCorner { model.joinFromOffer() }
                    .focused($joinFocused)
                    .onMoveCommand(perform: move)
                    .onPlayPauseCommand { press { player.step(by: 1) } }
                    .padding(TV.margin)
                    .transition(.opacity)
            }
        }
        .background {
            (scheme == .dark ? Color.black : Color(white: 0.86))
                .padding(-200)
                .ignoresSafeArea()
        }
        .focusable(offer == nil)
        .focusEffectDisabled()
        .focused($focused)
        .onAppear {
            if offer == nil { focused = true } else { joinFocused = true }
        }
        .onChange(of: offer == nil) { _, hidden in
            if hidden { focused = true } else { joinFocused = true }
        }
        .onMoveCommand(perform: move)
        .onPlayPauseCommand { press { player.step(by: 1) } }
        .onTapGesture { press {} }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(accessibilityTitle)
        .accessibilityValue(player.count > 0 ? L("Slide %1$d of %2$d", player.index + 1, player.count) : "")
        .accessibilityHint(L("Left and right show the previous or next slide."))
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: player.step(by: 1)
            case .decrement: player.step(by: -1)
            @unknown default: break
            }
        }
        .accessibilityIdentifier("present")
    }

    private func move(_ direction: MoveCommandDirection) {
        press {
            switch direction {
            case .left: player.step(by: -1)
            case .right: player.step(by: 1)
            default: break
            }
        }
    }

    /// Any press of the remote; the corner's "Join" comes back with it.
    private func press(_ action: () -> Void) {
        action()
        if offerPossible { model.showJoinOffer() }
    }

    /// The pictures of a slide that changed while it is shown: loaded before
    /// it takes the old one's place, so nothing flickers.
    private func prepare(_ slide: Slide, space: CGSize) async -> Bool {
        guard let images else { return true }
        switch slide.kind {
        case .picture(let picture):
            let width = SlideCanvas.fit(space, aspect: SlideCanvas.aspect(slide)).width * max(1, scale)
            return await images.image(picture.imageUrl, width: Int(width.rounded(.up))) != nil
        case .slide(let blocks):
            let width = SlideCanvas.fit(space, aspect: 16 / 9).width / 2 * max(1, scale)
            for path in ContentPictures.blocks(blocks).prefix(8) where images.cached(path) == nil {
                _ = await images.image(path, width: Int(width))
            }
            return true
        case .unknown:
            return true
        }
    }

    /// The slide on screen and the ones loaded around it.
    private var drawn: [Int] {
        let shown = player.shownIndex ?? player.index
        return Array(Set([shown - 1, shown, shown + 1, player.index, player.index + 1, player.index - 1])).sorted()
    }

    private var accessibilityTitle: String {
        let title = presentation.title ?? ""
        guard let by = presentation.by, !by.isEmpty else { return title }
        return title.isEmpty ? L("%@ presents", by) : "\(title), \(L("%@ presents", by))"
    }
}

/// One slide at the size that fits the screen: text blocks on a surface,
/// a whiteboard (or any picture) as it is.
struct SlideCanvas: View {
    let slide: Slide
    let size: CGSize
    var zoom = SlideZoom.none
    var animate = true

    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast

    /// 16:9 for text slides, the picture's own shape for a picture.
    static func aspect(_ slide: Slide?) -> CGFloat {
        if case .picture(let picture) = slide?.kind, let width = picture.width, let height = picture.height, width > 0, height > 0 {
            return min(4, max(0.25, CGFloat(width / height)))
        }
        return 16 / 9
    }

    /// The largest size of that shape inside `space`.
    static func fit(_ space: CGSize, aspect: CGFloat) -> CGSize {
        guard space.width > 0, space.height > 0 else { return .zero }
        return space.width / space.height > aspect
            ? CGSize(width: space.height * aspect, height: space.height)
            : CGSize(width: space.width, height: space.width / aspect)
    }

    var body: some View {
        content
            .frame(width: size.width, height: size.height)
            .scaleEffect(zoom.scale)
            .offset(x: zoom.x * size.width, y: zoom.y * size.height)
            .animation(animate ? .easeInOut(duration: 0.35) : nil, value: zoom)
            .frame(width: size.width, height: size.height)
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .overlay {
                if contrast == .increased { RoundedRectangle(cornerRadius: 12).strokeBorder(.primary.opacity(0.7), lineWidth: 3) }
            }
    }

    @ViewBuilder private var content: some View {
        switch slide.kind {
        case .slide(let blocks):
            let padding = EdgeInsets(top: size.height * 0.07, leading: size.width * 0.06, bottom: size.height * 0.07, trailing: size.width * 0.06)
            SlideBlocks(blocks: blocks, centred: SlideBlocks.isTitle(blocks))
                .padding(padding)
                .frame(width: size.width, height: size.height, alignment: .topLeading)
                .background(Surface.fill(scheme))
        case .picture(let picture):
            RemoteImage(path: picture.imageUrl, aspect: SlideCanvas.aspect(slide))
                .frame(width: size.width, height: size.height)
                .background(Color.white)
        case .unknown:
            Surface.fill(scheme)
        }
    }
}

/// The blocks of a slide, always whole: in the slide's size if they fit,
/// else set smaller (reflowed, not squeezed), and as a last resort scaled.
struct SlideBlocks: View {
    let blocks: [Block]
    var centred = false

    /// Sizes of a paragraph, from the slide's own to the smallest.
    static let sizes: [CGFloat] = [48, 42, 36, 31, 27, 23, 20, 17]

    /// A title slide (headings and at most two paragraphs) stands in the middle.
    static func isTitle(_ blocks: [Block]) -> Bool {
        let shown = blocks.filter(\.isShown)
        guard !shown.isEmpty, shown.count <= 3, case .heading = shown.first else { return false }
        return shown.allSatisfy { block in
            switch block {
            case .heading, .paragraph: true
            default: false
            }
        }
    }

    var body: some View {
        ViewThatFits(in: .vertical) {
            ForEach(Self.sizes, id: \.self) { size in
                styled(size)
            }
            ShrinkToFit { styled(Self.sizes.last!) }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: centred ? .leading : .topLeading)
    }

    private func styled(_ size: CGFloat) -> some View {
        BlocksView(blocks: blocks)
            .environment(\.blockStyle, BlockStyle(body: size, floor: 14))
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// Scales its content down until it fits the height it is given.
private struct ShrinkToFit<Inner: View>: View {
    @ViewBuilder let content: () -> Inner
    @State private var height: CGFloat = 0

    var body: some View {
        GeometryReader { geometry in
            let scale = height > geometry.size.height && height > 0 ? geometry.size.height / height : 1
            content()
                .frame(width: geometry.size.width, alignment: .topLeading)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
                .scaleEffect(scale, anchor: .topLeading)
        }
    }
}

/// The presenter's pointer, a dot that follows the events.
private struct PointerLayer: View {
    let pointer: PresentMove.Point?
    let zoom: SlideZoom
    let animate: Bool
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        GeometryReader { geometry in
            if let pointer {
                let place = zoom.place(x: pointer.x, y: pointer.y)
                if (0...1).contains(place.x), (0...1).contains(place.y) {
                    Circle()
                        .fill(Color(red: 1, green: 0.2, blue: 0.2))
                        .frame(width: 34, height: 34)
                        .overlay(Circle().strokeBorder(.white, lineWidth: contrast == .increased ? 6 : 4))
                        .shadow(color: .black.opacity(0.45), radius: 8)
                        .position(x: place.x * geometry.size.width, y: place.y * geometry.size.height)
                        .transition(.opacity)
                }
            }
        }
        .animation(animate ? .easeOut(duration: 0.15) : nil, value: pointer)
        .animation(animate ? .easeInOut(duration: 0.35) : nil, value: zoom)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// "4 / 14" for a moment after a change, with who presents.
private struct SlidePosition: View {
    let index: Int
    let count: Int
    let title: String?
    let by: String?
    let waiting: Bool
    let shown: Bool

    var body: some View {
        if shown {
            HStack(spacing: 18) {
                if waiting {
                    ProgressView()
                        .accessibilityLabel(L("Loading …"))
                }
                if let title, !title.isEmpty {
                    Text(title)
                        .lineLimit(1)
                        .secondary()
                }
                if count > 0 {
                    Text("\(index + 1) / \(count)")
                        .monospacedDigit()
                        .fontWeight(.semibold)
                        .accessibilityLabel(L("Slide %1$d of %2$d", index + 1, count))
                }
            }
            .font(TV.small)
            .padding(.horizontal, 26)
            .padding(.vertical, 14)
            .background(.regularMaterial, in: Capsule())
            .frame(maxWidth: 900, alignment: .trailing)
            .transition(.opacity)
        }
    }
}

/// Before the first slide is there.
private struct Waiting: View {
    let presentation: Present
    let failed: Bool

    var body: some View {
        VStack(spacing: 32) {
            if failed {
                Image(systemName: "wifi.exclamationmark")
                    .font(.system(size: 96))
                    .secondary()
            } else {
                ProgressView()
                    .accessibilityLabel(L("Loading …"))
            }
            Text(presentation.title ?? "")
                .font(TV.title)
                .multilineTextAlignment(.center)
            if let by = presentation.by, !by.isEmpty {
                Text(L("%@ presents", by))
                    .font(TV.body)
                    .secondary()
            }
            if failed {
                Text(L("This slide cannot be loaded right now. This Apple TV keeps trying."))
                    .font(TV.body)
                    .secondary()
                    .multilineTextAlignment(.center)
            }
        }
        .padding(TV.margin)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
    }
}
