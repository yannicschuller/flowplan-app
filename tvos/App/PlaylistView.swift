import FlowplanCore
import SwiftUI

/// The playlist on screen (displays.md §3, §5): a header with the title and
/// the time, the content of the current item in calm pages, left and right
/// on the remote for the previous or next item.
struct PlaylistView: View {
    let model: DisplayModel
    let state: DisplayState
    let item: PlaylistItem
    let now: Date
    /// False when another control holds the focus (the room shortcut of a
    /// room display): left and right then reach the playlist through it.
    var takesFocus = true

    @Environment(\.colorScheme) private var scheme
    @Environment(\.images) private var images
    @Environment(\.displayScale) private var displayScale
    @FocusState private var focused: Bool

    private var player: ContentModel { model.content }

    var body: some View {
        let clock = Clock(state: state)
        let slot = player.slot(item.id)
        let content: Content? = if case .ready(let content) = slot { content } else { nil }
        let pages = player.pages[item.id] ?? 1
        let page = player.current?.id == item.id ? player.page(at: now) : 0
        VStack(alignment: .leading, spacing: 32) {
            ContentHeader(title: content?.title ?? item.title ?? "", logo: state.brand?.logoUrl, clock: clock, now: now) {
                PlaylistPosition(position: position, pages: pages, page: page, hint: hintShown)
            }
            ZStack {
                if let content {
                    ContentBodyView(content: content, page: page, today: DayFormat.today(now, zone: clock.zone), clock: clock, scheme: scheme) { count in
                        player.report(pages: count, for: item.id)
                    }
                    .equatable()
                } else if slot == .failed {
                    EmptyNote(text: L("This content cannot be loaded right now."), icon: "wifi.exclamationmark")
                } else {
                    ProgressView()
                        .accessibilityLabel(L("Loading …"))
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        .padding(TV.margin)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background {
            Surface.background(scheme)
                .padding(-200)
                .ignoresSafeArea()
        }
        .modifier(PlaylistFocus(active: takesFocus, focused: $focused))
        .playlistRemote(player)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(content?.title ?? item.title ?? "")
        .accessibilityHint(player.playable.count > 1 ? L("Left and right show the previous or next content.") : "")
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: player.move(by: 1)
            case .decrement: player.move(by: -1)
            @unknown default: break
            }
        }
        .task(id: nextKey) {
            await prefetchNext()
        }
    }

    private var nextKey: String {
        guard let next = player.next else { return "" }
        if case .ready(let content) = player.slot(next.id) { return "\(next.id)|\(content.rev ?? "")" }
        return next.id
    }

    private var position: (Int, Int)? {
        let list = player.playable
        guard list.count > 1, let index = list.firstIndex(where: { $0.id == item.id }) else { return nil }
        return (index + 1, list.count)
    }

    /// The position shows for a few seconds after the remote was used.
    private var hintShown: Bool {
        guard let moved = player.movedAt else { return false }
        return Date().timeIntervalSince(moved) < 4
    }

    /// The next item's pictures, in the width they will have.
    private func prefetchNext() async {
        guard let images, let next = player.next, case .ready(let content) = player.slot(next.id) else { return }
        await images.prefetch(ContentPictures.paths(content).map { ($0.path, Int(CGFloat($0.width) * max(1, displayScale))) })
    }
}

/// The whole screen takes the focus, without a focus effect, so the remote's
/// left and right arrive.
private struct PlaylistFocus: ViewModifier {
    let active: Bool
    var focused: FocusState<Bool>.Binding

    func body(content: Self.Content) -> some View {
        if active {
            content
                .focusable()
                .focusEffectDisabled()
                .focused(focused)
                .onAppear { focused.wrappedValue = true }
        } else {
            content
        }
    }
}

extension View {
    /// Left and right on the remote: the previous or next item.
    func playlistRemote(_ player: ContentModel) -> some View {
        onMoveCommand { direction in
            switch direction {
            case .left: player.move(by: -1)
            case .right: player.move(by: 1)
            default: break
            }
        }
    }
}

/// The pictures a content shows, to load them ahead.
enum ContentPictures {
    /// With about the width (in points) they take on screen.
    static func paths(_ content: Content) -> [(path: String, width: Int)] {
        let paths: [(String, Int)] = switch content.body {
        case .picture(let picture): [(picture.imageUrl, 1840)]
        case .announcements(let body): body.items.prefix(1).flatMap { [$0.imageUrl].compactMap { $0 }.map { ($0, 720) } + blocks($0.blocks).map { ($0, 1000) } }
        case .welcome(let body): [body.imageUrl].compactMap { $0 }.map { ($0, 760) }
        case .page(let body): blocks(body.blocks).prefix(2).map { ($0, 1840) }
        default: []
        }
        return paths.filter { !$0.0.isEmpty }.map { (path: $0.0, width: $0.1) }
    }

    /// The pictures among blocks.
    static func blocks(_ list: [Block]) -> [String] {
        list.flatMap { block -> [String] in
            switch block {
            case .image(let image): [image.imageUrl]
            case .quote(let inner), .callout(_, _, let inner): blocks(inner)
            default: []
            }
        }
    }
}

/// Title (with the organisation's logo) and the time.
private struct ContentHeader<Position: View>: View {
    let title: String
    let logo: String?
    let clock: Clock
    let now: Date
    @ViewBuilder let position: () -> Position

    var body: some View {
        HStack(alignment: .center, spacing: 28) {
            if let logo, !logo.isEmpty {
                RemoteImage(path: logo, aspect: nil)
                    .frame(width: 160, height: 64)
                    .accessibilityHidden(true)
            }
            Text(title)
                .font(TV.title)
                .lineLimit(1)
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: 24)
            position()
            Text(clock.time(now))
                .font(TV.headline)
                .monospacedDigit()
                .secondary()
        }
    }
}

/// Where in the playlist and in the pages: quiet dots, the position for a
/// moment after the remote.
private struct PlaylistPosition: View {
    let position: (Int, Int)?
    let pages: Int
    let page: Int
    let hint: Bool

    var body: some View {
        HStack(spacing: 24) {
            if pages > 12 {
                Text("\(page + 1) / \(pages)")
                    .font(ContentFont.meta.weight(.semibold))
                    .monospacedDigit()
                    .secondary()
                    .accessibilityLabel(L("Page %1$d of %2$d", page + 1, pages))
            } else if pages > 1 {
                HStack(spacing: 14) {
                    ForEach(0..<min(pages, 12), id: \.self) { index in
                        Circle()
                            .fill(index == page ? AnyShapeStyle(.primary) : AnyShapeStyle(.tertiary))
                            .frame(width: 14, height: 14)
                    }
                }
                .accessibilityElement()
                .accessibilityLabel(L("Page %1$d of %2$d", page + 1, pages))
            }
            if hint, let (index, count) = position {
                Label(L("%1$d of %2$d", index, count), systemImage: "arrow.left.and.right")
                    .font(ContentFont.meta.weight(.semibold))
                    .padding(.horizontal, 24)
                    .padding(.vertical, 10)
                    .background(.thinMaterial, in: Capsule())
                    .transition(.opacity)
            }
        }
    }
}

/// The content by its type. Equatable: the clock ticking every second does
/// not draw charts and tables again, only a new page or content does.
struct ContentBodyView: View, Equatable {
    let content: Content
    let page: Int
    let today: String
    let clock: Clock
    let scheme: ColorScheme
    let report: (Int) -> Void

    nonisolated static func == (a: ContentBodyView, b: ContentBodyView) -> Bool {
        a.content == b.content && a.page == b.page && a.today == b.today && a.scheme == b.scheme
    }

    var body: some View {
        switch content.body {
        case .dashboard(let dashboard):
            DashboardView(body_: dashboard, page: page, report: report, today: today, clock: clock)
        case .board(let board):
            BoardView(board: board, page: page, report: report)
        case .calendar(let calendar):
            CalendarView(calendar: calendar, today: today, clock: clock, report: report, page: page)
        case .announcements(let announcements):
            AnnouncementsView(announcements: announcements, page: page, clock: clock, report: report)
        case .roomPlan(let plan):
            RoomPlanView(plan: plan, page: page, clock: clock, report: report)
        case .welcome(let welcome):
            WelcomeContentView(welcome: welcome)
                .onAppear { report(1) }
        case .qr(let qr):
            QRContentView(qr: qr, page: page, report: report)
        case .page(let document):
            if document.blocks.contains(where: \.isShown) {
                PagedBlocks(blocks: document.blocks, page: page, report: report)
            } else {
                EmptyNote(text: L("Nothing to show yet"), icon: "doc.text")
                    .onAppear { report(1) }
            }
        case .picture(let picture):
            PictureView(picture: picture)
                .onAppear { report(1) }
        case .unavailable, .unknown:
            EmptyView()
        }
    }
}

// MARK: - Announcements (§5)

/// One announcement per page; a long one goes on over more pages.
private struct AnnouncementsView: View {
    let announcements: AnnouncementsBody
    let page: Int
    let clock: Clock
    let report: (Int) -> Void

    @State private var counts: [String: Int] = [:]

    private var items: [Announcement] { Array(announcements.items.prefix(10)) }

    var body: some View {
        if items.isEmpty {
            EmptyNote(text: L("Nothing to show yet"), icon: "megaphone")
                .onAppear { report(1) }
        } else {
            let total = items.reduce(0) { $0 + (counts[key($1)] ?? 1) }
            let (active, local) = locate(page % max(1, total))
            ZStack {
                // Every announcement counts its pages; only one is seen.
                ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                    AnnouncementView(item: item, page: index == active ? local : 0, clock: clock) { count in
                        if counts[key(item)] != count { counts[key(item)] = count }
                    }
                    .opacity(index == active ? 1 : 0)
                    .accessibilityHidden(index != active)
                }
            }
            .animation(.easeInOut(duration: 0.6), value: active)
            .onChange(of: total, initial: true) { _, total in report(total) }
        }
    }

    private func key(_ item: Announcement) -> String { item.id.isEmpty ? item.title : item.id }

    private func locate(_ page: Int) -> (Int, Int) {
        var rest = page
        for (index, item) in items.enumerated() {
            let count = counts[key(item)] ?? 1
            if rest < count { return (index, rest) }
            rest -= count
        }
        return (0, 0)
    }
}

private struct AnnouncementView: View {
    let item: Announcement
    let page: Int
    let clock: Clock
    let report: (Int) -> Void

    var body: some View {
        HStack(alignment: .top, spacing: 56) {
            VStack(alignment: .leading, spacing: 24) {
                Text(item.title)
                    .font(.system(size: 64, weight: .bold))
                    .lineLimit(3)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                let meta = [item.author, item.at.map { DayFormat.moment($0.date, clock: clock) }].compactMap { $0 }.filter { !$0.isEmpty }
                if !meta.isEmpty {
                    Text(meta.joined(separator: " · "))
                        .font(ContentFont.meta)
                        .secondary()
                }
                PagedBlocks(blocks: item.blocks, page: page, report: report)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            if let image = item.imageUrl, !image.isEmpty {
                RemoteImage(path: image, aspect: nil, fill: true)
                    .clipShape(RoundedRectangle(cornerRadius: 28))
                    .frame(maxWidth: 720, maxHeight: .infinity, alignment: .top)
            }
        }
    }
}

// MARK: - Welcome, picture (§5)

private struct WelcomeContentView: View {
    let welcome: WelcomeBody

    var body: some View {
        HStack(alignment: .center, spacing: 64) {
            VStack(alignment: .leading, spacing: 36) {
                Text(welcome.headline.flatMap { $0.isEmpty ? nil : $0 } ?? L("Welcome"))
                    .font(TV.hero)
                    .lineLimit(3)
                    .minimumScaleFactor(0.6)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
                if !welcome.guests.isEmpty {
                    FitStack(count: welcome.guests.count, spacing: 14, footerFont: TV.body) { index in
                        Text(welcome.guests[index])
                            .font(TV.headline)
                            .lineLimit(2)
                    }
                    .frame(maxHeight: 520)
                }
                if welcome.text.contains(where: \.isShown) {
                    FittedBlocks(blocks: welcome.text)
                        .frame(maxHeight: 360)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if let image = welcome.imageUrl, !image.isEmpty {
                RemoteImage(path: image, aspect: nil, fill: true)
                    .clipShape(RoundedRectangle(cornerRadius: 28))
                    .frame(maxWidth: 760)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

private struct PictureView: View {
    let picture: PictureBody

    var body: some View {
        let aspect: CGFloat? = (picture.width ?? 0) > 0 && (picture.height ?? 0) > 0 ? CGFloat(picture.width! / picture.height!) : nil
        RemoteImage(path: picture.imageUrl, aspect: aspect)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
