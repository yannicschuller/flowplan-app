import FlowplanCore
import SwiftUI

/// What the display shows, decided by `Screen.decide` (Core) every second.
/// Black screen, messages, the display's name, the room (RoomView), the
/// playlist (PlaylistView), presenting (PresentView), the live notes
/// (NotesView), calls (CallScreen) and a laptop's screen (ShareView).
struct DisplayView: View {
    let model: DisplayModel
    @State private var images: ImageStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(CallMedia.self) private var media

    init(model: DisplayModel) {
        self.model = model
        _images = State(initialValue: ImageStore(model: model))
    }

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { context in
            let now = model.serverNow(context.date)
            ZStack {
                if model.displaysOff {
                    // Nothing of the old content (§2); the token stays.
                    Placeholder(icon: "tv.slash", title: L("Displays are switched off"), detail: L("The administration of this Flowplan server has switched displays off. This Apple TV tries again by itself."))
                        .accessibilityIdentifier("display.off")
                } else if let state = model.state, let screen = model.screen(at: context.date) {
                    ScreenView(model: model, state: state, screen: screen, now: now)
                        // Room for the transcription notice below everything;
                        // an urgent message keeps its red to the edge and
                        // leaves the strip free inside (MessageView).
                        .padding(.bottom, model.notes.transcribing && !screen.isUrgentMessage ? TranscribingBadge.room : 0)
                        .id(key(screen))
                        .transition(.opacity)
                    if case .playlist = screen, let room = state.room, RoomShortcut.shown(state) {
                        RoomShortcut(model: model, room: room)
                            .playlistRemote(model.content)
                    }
                    // The call's lobby, question and the call itself cover
                    // everything but an urgent message (§3, §8).
                    if model.call.isActive, !screen.isUrgentMessage {
                        CallScreen(model: model, state: state, media: media, local: context.date)
                            // The transcription notice keeps its strip below.
                            .padding(.bottom, model.notes.transcribing ? TranscribingBadge.room : 0)
                            .background(Backdrop())
                            .transition(.opacity)
                    }
                    if let banner = Screen.banner(state, screen: screen, now: now) {
                        InfoBanner(message: banner)
                    }
                    // On every screen while it holds (§9), the black one too.
                    if model.notes.transcribing {
                        TranscribingBadge(onRed: screen.isUrgentMessage)
                            .transition(.opacity)
                    }
                    if screen != .black, model.showsMark(at: context.date) {
                        OfflineMark(since: model.health.lastContact, clock: Clock(state: state))
                    }
                } else if model.needsUpdate {
                    Placeholder(icon: "arrow.down.app", title: L("Please update Flowplan"), detail: L("This Flowplan server needs a newer version of the app on this Apple TV."))
                } else {
                    ProgressView()
                        .accessibilityLabel(L("Loading …"))
                }
                if model.needsUpdate, model.state != nil, !model.displaysOff {
                    // The last view stays (§3); a line says why it does not change.
                    UpdateNotice()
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
            // A presentation or a laptop's screen covers a room whose call
            // can be joined: "Join" in the corner for 20 seconds (§3).
            .onChange(of: model.joinOfferBooking(at: context.date)?.id, initial: true) { _, id in
                if id != nil { model.showJoinOffer() }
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
            MessageView(message: message, brand: state.brand, reserve: model.notes.transcribing ? TranscribingBadge.room : 0)
        case .room(let room):
            RoomView(model: model, state: state, room: room, now: now, local: Date())
        case .playlist(let item):
            PlaylistView(model: model, state: state, item: item, now: now, takesFocus: !RoomShortcut.shown(state))
        case .present(let present):
            PresentView(model: model, presentation: present, local: Date(), offer: model.joinOffer(), offerPossible: model.joinOfferBooking() != nil)
        case .notes(let room):
            LiveNotesView(model: model, state: state, room: room, now: now, local: Date())
        case .share(let share):
            ShareView(model: model, share: share, local: Date(), offer: model.joinOffer(), offerPossible: model.joinOfferBooking() != nil)
        case .call:
            // Drawn by CallScreen above, as long as the room is in the call.
            Color.clear
        case .welcome:
            WelcomePlaceholder(state: state)
        }
    }
}

/// A state of a newer version than the app knows: the last view stays,
/// and this line says that the app needs an update (§3).
struct UpdateNotice: View {
    var body: some View {
        // Bottom left, clear of the room's QR codes on the right.
        Label(L("This Flowplan server needs a newer version of the app on this Apple TV."), systemImage: "arrow.down.app")
            .font(TV.small.weight(.semibold))
            .foregroundStyle(.white)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 24)
            .padding(.vertical, 12)
            .background(Color(white: 0.15), in: RoundedRectangle(cornerRadius: 18))
            .frame(maxWidth: 1000, alignment: .leading)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
            .padding(.leading, TV.margin)
            .padding(.bottom, TV.margin / 2)
            .accessibilityIdentifier("display.update")
    }
}

/// "Join" in a corner of a presentation or a laptop's screen (§3).
struct JoinCorner: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Label(L("Join the meeting"), systemImage: "video.fill")
                .font(TV.body)
                .lineLimit(1)
                .fixedSize()
                .padding(.horizontal, 12)
                .padding(.vertical, 4)
        }
        .buttonStyle(.borderedProminent)
        .accessibilityLabel(L("Join the meeting now"))
        .accessibilityIdentifier("offer.join")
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

/// An urgent message of the administration, above everything. Its red
/// fills the whole screen; `reserve` keeps the transcription strip at the
/// bottom free of its text.
struct MessageView: View {
    let message: AdminMessage
    let brand: Brand?
    var reserve: CGFloat = 0
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        ZStack {
            (contrast == .increased ? Color(red: 0.55, green: 0, blue: 0) : Color(red: 0.75, green: 0.1, blue: 0.12))
                // Beyond the overscan margins to the screen's edges, also
                // while the burn-in shift moves it (as PlaylistView's
                // background): `ignoresSafeArea` alone does not reach every
                // edge in this hierarchy.
                .padding(-200)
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
            .padding(.bottom, reserve)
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
