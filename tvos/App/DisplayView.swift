import FlowplanCore
import SwiftUI

/// What the display shows, decided by `Screen.decide` (Core) every second.
/// Black screen, messages, the display's name, the room (RoomView), the
/// playlist (PlaylistView), presenting (PresentView) and the live notes
/// (NotesView) are done; sharing and calls are placeholders for the next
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
                        // Room for the transcription notice below everything.
                        .padding(.bottom, model.notes.transcribing ? TranscribingBadge.room : 0)
                        .id(key(screen))
                        .transition(.opacity)
                    if case .playlist = screen, let room = state.room, RoomShortcut.shown(state) {
                        RoomShortcut(model: model, room: room)
                            .playlistRemote(model.content)
                    }
                    if let banner = Screen.banner(state, screen: screen, now: now) {
                        InfoBanner(message: banner)
                    }
                    // On every screen while it holds (§9), the black one too.
                    if model.notes.transcribing {
                        TranscribingBadge()
                            .transition(.opacity)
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
        case .notes: "notes"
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
            RoomView(model: model, state: state, room: room, now: now, local: Date())
        case .playlist(let item):
            PlaylistView(model: model, state: state, item: item, now: now, takesFocus: !RoomShortcut.shown(state))
        case .present(let present):
            PresentView(model: model, presentation: present, local: Date())
        case .notes(let room):
            LiveNotesView(model: model, state: state, room: room, now: now, local: Date())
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
