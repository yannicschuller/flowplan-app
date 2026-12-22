import FlowplanCore
import SwiftUI

/// What the display shows, decided by `Screen.decide` (Core) every second.
/// Black screen, messages, the display's name and the playlist are done;
/// the room, presenting, sharing and calls are placeholders for the next
/// blocks.
struct DisplayView: View {
    let model: DisplayModel
    @State private var images: ImageStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    init(model: DisplayModel) {
        self.model = model
        _images = State(initialValue: ImageStore(model: model))
    }

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let now = model.serverNow(context.date)
            ZStack {
                if let state = model.state, let screen = model.screen(at: context.date) {
                    ScreenView(model: model, state: state, screen: screen, now: now)
                        .id(key(screen))
                        .transition(.opacity)
                    if let banner = Screen.banner(state, screen: screen, now: now) {
                        InfoBanner(message: banner)
                    }
                    if screen != .black, model.showsMark(at: context.date) {
                        OfflineMark(since: model.health.lastContact, clock: Clock(state: state))
                    }
                } else {
                    ProgressView()
                        .accessibilityLabel(L("Loading …"))
                }
                if let until = model.identifyUntil, until > context.date {
                    IdentifyOverlay(name: model.displayName)
                        .transition(.opacity)
                }
            }
            // A dissolve, never a movement: also with Reduce Motion.
            .animation(.easeInOut(duration: reduceMotion ? 0.3 : 0.6), value: model.screen(at: context.date).map(key))
            .onChange(of: model.screen(at: context.date).map(isPlaylist) ?? false, initial: true) { _, playing in
                // The playlist turns (and loads) only while it is on screen.
                model.content.setActive(playing)
            }
        }
        .environment(\.images, images)
        .onChange(of: model.content.generation) { _, _ in images.removeAll() }
    }

    private func isPlaylist(_ screen: Screen) -> Bool {
        if case .playlist = screen { true } else { false }
    }

    private func key(_ screen: Screen) -> String {
        switch screen {
        case .message(let message): "message-\(message.id)"
        default: screen.showing
        }
    }
}

private struct ScreenView: View {
    let model: DisplayModel
    let state: DisplayState
    let screen: Screen
    let now: Date

    var body: some View {
        switch screen {
        case .black:
            BlackScreen()
        case .message(let message):
            MessageView(message: message, brand: state.brand)
        case .room(let room):
            RoomPlaceholder(room: room, clock: Clock(state: state), now: now, stale: model.isStale())
        case .playlist(let item):
            PlaylistView(model: model, state: state, item: item, now: now)
        case .present(let present):
            Placeholder(icon: "play.rectangle", title: present.title ?? "", detail: present.by.map { L("%@ presents", $0) } ?? "")
        case .share(let share):
            Placeholder(icon: "rectangle.on.rectangle.angled", title: L("Screen sharing"), detail: share.name ?? "")
        case .call(let call):
            Placeholder(icon: "video", title: call.title ?? "", detail: L("In a call"))
        case .welcome:
            WelcomePlaceholder(state: state)
        }
    }
}

/// `power.on == false`: nothing at all, the TV may as well be off.
struct BlackScreen: View {
    var body: some View {
        Color.black
            .ignoresSafeArea()
            .accessibilityHidden(true)
    }
}

/// An urgent message of the administration, above everything.
struct MessageView: View {
    let message: AdminMessage
    let brand: Brand?
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        ZStack {
            (contrast == .increased ? Color(red: 0.55, green: 0, blue: 0) : Color(red: 0.75, green: 0.1, blue: 0.12))
                .ignoresSafeArea()
            VStack(alignment: .leading, spacing: 40) {
                Label(L("Message from the administration"), systemImage: "exclamationmark.triangle.fill")
                    .font(TV.headline)
                    .foregroundStyle(.white.opacity(contrast == .increased ? 1 : 0.85))
                Text(message.text)
                    .font(.system(size: 88, weight: .bold))
                    .foregroundStyle(.white)
                    .minimumScaleFactor(0.4)
                    .fixedSize(horizontal: false, vertical: true)
                if let name = brand?.name {
                    Text(name)
                        .font(TV.body)
                        .foregroundStyle(.white.opacity(0.8))
                }
            }
            .padding(TV.margin * 2)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// An info message: a banner along the bottom, over whatever is shown.
struct InfoBanner: View {
    let message: AdminMessage

    var body: some View {
        VStack {
            Spacer()
            Label(message.text, systemImage: "info.circle.fill")
                .font(TV.headline)
                .foregroundStyle(.white)
                .padding(.horizontal, 48)
                .padding(.vertical, 28)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color(red: 0.12, green: 0.2, blue: 0.55), in: RoundedRectangle(cornerRadius: 20))
                .padding(TV.margin)
                .accessibilityLabel(L("Message from the administration") + ": " + message.text)
        }
    }
}

/// `identify`: the display's name, large, for 10 seconds.
struct IdentifyOverlay: View {
    let name: String

    var body: some View {
        ZStack {
            Color.black.opacity(0.82).ignoresSafeArea()
            VStack(spacing: 24) {
                Image(systemName: "tv")
                    .font(.system(size: 96))
                Text(name)
                    .font(TV.hero)
                    .multilineTextAlignment(.center)
                    .minimumScaleFactor(0.3)
            }
            .foregroundStyle(.white)
            .padding(TV.margin)
        }
        .accessibilityElement(children: .combine)
    }
}

/// No contact for two minutes: a small mark in a corner, nothing more.
struct OfflineMark: View {
    let since: Date?
    let clock: Clock

    var body: some View {
        VStack {
            HStack {
                Spacer()
                Image(systemName: "wifi.slash")
                    .font(.system(size: 30, weight: .semibold))
                    .foregroundStyle(.white)
                    .padding(16)
                    .background(.black.opacity(0.55), in: Circle())
                    .accessibilityLabel(since.map { L("No connection since %@", clock.time($0)) } ?? L("No connection"))
            }
            Spacer()
        }
        .padding(TV.margin / 2)
    }
}

struct Placeholder: View {
    let icon: String
    let title: String
    let detail: String

    var body: some View {
        VStack(spacing: 32) {
            Image(systemName: icon)
                .font(.system(size: 120))
                .secondary()
            Text(title)
                .font(TV.title)
                .multilineTextAlignment(.center)
            if !detail.isEmpty {
                Text(detail)
                    .font(TV.body)
                    .secondary()
            }
        }
        .padding(TV.margin)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
    }
}

/// The room, simply: name, free or busy until when, what comes next.
struct RoomPlaceholder: View {
    let room: Room
    let clock: Clock
    let now: Date
    let stale: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 28) {
            HStack(alignment: .firstTextBaseline) {
                Text(room.name)
                    .font(TV.title)
                Spacer()
                Text(clock.time(now))
                    .font(TV.headline)
                    .monospacedDigit()
                    .secondary()
            }
            if stale {
                Label(L("No connection"), systemImage: "wifi.slash")
                    .font(TV.hero)
            } else {
                Text(status)
                    .font(TV.hero)
                    .foregroundStyle(color)
                if let line = currentLine {
                    Text(line)
                        .font(TV.headline)
                        .lineLimit(2)
                }
                if let until = untilLine {
                    Text(until)
                        .font(TV.body)
                        .secondary()
                }
                if !upcoming.isEmpty {
                    Text(L("Next"))
                        .font(TV.small)
                        .secondary()
                        .padding(.top, 20)
                    ForEach(upcoming) { booking in
                        Text("\(clock.time(booking.start.date))–\(clock.time(booking.end.date))  \(booking.private ? L("Busy") : booking.title ?? L("Busy"))")
                            .font(TV.body)
                            .lineLimit(1)
                    }
                }
            }
            Spacer(minLength: 0)
        }
        .padding(TV.margin)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .accessibilityElement(children: .combine)
    }

    private var current: Booking? { room.current.flatMap { $0.end.date > now ? $0 : nil } }
    private var upcoming: [Booking] { Array(room.next.filter { $0.start.date > now }.prefix(3)) }

    private var status: String {
        switch room.status.known {
        case .busy: L("Busy")
        case .checkin: L("Waiting for check-in")
        case .free, nil: current == nil ? L("Free") : L("Busy")
        }
    }

    private var color: Color {
        switch room.status.known {
        case .busy: .red
        case .checkin: .orange
        case .free, nil: current == nil ? .green : .red
        }
    }

    private var currentLine: String? {
        guard let current else { return nil }
        if current.private { return nil }
        return [current.title, current.organizer].compactMap { $0 }.joined(separator: " · ")
    }

    private var untilLine: String? {
        guard let until = room.statusUntil else { return room.status.known == .free ? L("Free all day") : nil }
        return L("until %@", clock.time(until.date))
    }
}

struct WelcomePlaceholder: View {
    let state: DisplayState

    var body: some View {
        VStack(spacing: 32) {
            Text(L("Welcome"))
                .font(TV.hero)
            if let name = state.brand?.name {
                Text(name)
                    .font(TV.headline)
                    .secondary()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
    }
}
