import FlowplanCore
import SwiftUI
import UIKit

/// The room (displays.md §4): free or busy at a glance (colour and word,
/// never colour alone), until when, the running booking, the rest of the
/// day, the time, equipment and QR codes for guests, and the buttons. What
/// it shows is decided by `RoomNow` (Core) every second with the server's
/// time. A door display shows the same, calmer and larger.
struct RoomView: View {
    let model: DisplayModel
    let state: DisplayState
    let room: Room
    /// The server's time.
    let now: Date
    /// The device's time, for what the model counts locally.
    let local: Date

    @State private var confirmEndUntil: Date?
    @FocusState private var focus: Focus?

    private enum Focus: Hashable { case keep }

    private var door: Bool { state.display?.kind.known == .door }
    private var clock: Clock { Clock(state: state) }
    private var info: RoomNow { RoomNow.evaluate(room, now: now, features: state.features, stale: model.isStale(at: local)) }

    var body: some View {
        let info = info
        VStack(alignment: .leading, spacing: door ? 28 : 36) {
            header(info)
            if door {
                VStack(alignment: .leading, spacing: 28) {
                    StatusPanel(info: info, clock: clock, now: now, door: true)
                    actions(info)
                    Upcoming(bookings: Array(info.upcoming.prefix(1)), clock: clock, door: true, stale: info.status == .unknown)
                }
            } else {
                HStack(alignment: .top, spacing: 56) {
                    VStack(alignment: .leading, spacing: 36) {
                        StatusPanel(info: info, clock: clock, now: now, door: false)
                        actions(info)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    VStack(alignment: .leading, spacing: 40) {
                        Upcoming(bookings: Array(info.upcoming.prefix(guestQr.isEmpty && shareCode == nil ? 6 : 3)), clock: clock, door: false, stale: info.status == .unknown)
                        Spacer(minLength: 0)
                        if let share = shareCode { ShareCode(share: share) }
                        ForEach(guestQr.prefix(shareCode == nil ? 2 : 1)) { item in GuestQR(item: item) }
                    }
                    .frame(width: 600, alignment: .leading)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(TV.margin)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .onExitCommand(perform: exitAction)
        .onChange(of: info.current?.id) { _, _ in confirmEndUntil = nil }
    }

    private var guestQr: [QRItem] { Array(room.guestQr.filter { !$0.qr.isEmpty }.prefix(2)) }

    /// A laptop shares its screen with the code and the address (§8).
    private var shareCode: Share? {
        guard state.features?.screenShare == true, let share = state.share, share.code?.isEmpty == false, share.active == nil else { return nil }
        if let expiresAt = share.expiresAt, expiresAt > 0, expiresAt.date <= now { return nil }
        return share
    }

    /// "Back" never leads nowhere: it closes the question, then leaves the
    /// room view that a press on the playlist brought; otherwise tvOS's own.
    private var exitAction: (() -> Void)? {
        if confirming { return { confirmEndUntil = nil } }
        if model.roomAsked(at: local) { return { model.leaveRoom() } }
        return nil
    }

    private var confirming: Bool { (confirmEndUntil ?? .distantPast) > local }

    // MARK: Header

    private func header(_ info: RoomNow) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 36) {
                Text(room.name.isEmpty ? (state.display?.name ?? "") : room.name)
                    .font(TV.title)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 20)
                Text(clock.time(now))
                    .font(door ? TV.title : TV.headline)
                    .monospacedDigit()
                    .secondary()
            }
            if !door, room.capacity ?? 0 > 0 || !info.equipment.isEmpty {
                HStack(spacing: 40) {
                    if let capacity = room.capacity, capacity > 0 {
                        Label(L("%d seats", capacity), systemImage: "person.2.fill")
                    }
                    ForEach(info.equipment, id: \.self) { item in
                        Label(item.label, systemImage: item.icon)
                    }
                }
                .font(TV.small)
                .secondary()
                .accessibilityElement(children: .combine)
            }
        }
    }

    // MARK: Buttons

    @ViewBuilder private func actions(_ info: RoomNow) -> some View {
        VStack(alignment: .leading, spacing: 24) {
            if confirming, let current = info.current, info.canEnd {
                Text(L("End this booking now?"))
                    .font(TV.headline)
                HStack(spacing: 32) {
                    Button(role: .destructive) {
                        confirmEndUntil = nil
                        model.end(current)
                    } label: {
                        ActionLabel(text: L("End now"), icon: "stop.circle", door: door)
                    }
                    .accessibilityLabel(L("End now"))
                    .accessibilityIdentifier("room.end.confirm")
                    Button {
                        confirmEndUntil = nil
                        model.touchRoom()
                    } label: {
                        ActionLabel(text: L("Keep it"), icon: "arrow.uturn.backward", door: door)
                    }
                    .focused($focus, equals: .keep)
                    .accessibilityLabel(L("Keep it"))
                    .accessibilityIdentifier("room.end.keep")
                }
                .onAppear { focus = .keep }
            } else {
                if !door, let current = info.current, current.joinable(state.features) {
                    Button { model.call.openLobby(booking: current) } label: {
                        ActionLabel(text: L("Join now"), icon: "video.fill", door: false)
                    }
                    .buttonStyle(.borderedProminent)
                    .accessibilityLabel(L("Join the meeting now"))
                    .accessibilityIdentifier("room.join")
                    if current.join?.reason == "listeners_only" {
                        Label(L("A webinar: the room joins and only listens."), systemImage: "ear")
                            .font(TV.small)
                            .secondary()
                            .accessibilityIdentifier("room.join.listen")
                    }
                } else if !door, let reason = info.current?.join?.reason, info.current?.join?.kind.known == .flowplan, state.features?.calls == true {
                    Label(reason == "no_media_server" ? L("Calls need a media server on the Flowplan server.") : L("This room cannot join the meeting."), systemImage: "video.slash")
                        .font(TV.small)
                        .secondary()
                }
                if !info.bookMinutes.isEmpty {
                    Text(L("Book now"))
                        .font(door ? TV.headline : TV.small)
                        .secondary()
                        .accessibilityHidden(true)
                }
                HStack(spacing: 32) {
                    ForEach(info.bookMinutes, id: \.self) { minutes in
                        Button { model.book(minutes: minutes) } label: {
                            ActionLabel(text: L("%d min", minutes), icon: "plus.circle", door: door)
                        }
                        .accessibilityLabel(L("Book for %d minutes", minutes))
                        .accessibilityIdentifier("room.book.\(minutes)")
                    }
                    if info.canCheckin, let current = info.current {
                        Button { model.checkIn(current) } label: {
                            ActionLabel(text: L("Check in"), icon: "checkmark.circle", door: door)
                        }
                        .accessibilityLabel(L("Check in"))
                        .accessibilityIdentifier("room.checkin")
                    }
                    if let current = info.current {
                        ForEach(info.extendMinutes, id: \.self) { minutes in
                            Button { model.extend(current, minutes: minutes) } label: {
                                ActionLabel(text: L("+%d min", minutes), icon: "clock.arrow.circlepath", door: door)
                            }
                            .accessibilityLabel(L("Extend by %d minutes", minutes))
                            .accessibilityIdentifier("room.extend.\(minutes)")
                        }
                    }
                    if info.canEnd {
                        Button {
                            confirmEndUntil = local.addingTimeInterval(10)
                            model.touchRoom()
                        } label: {
                            ActionLabel(text: L("End"), icon: "stop.circle", door: door)
                        }
                        .accessibilityLabel(L("End this booking now?"))
                        .accessibilityIdentifier("room.end")
                    }
                }
            }
            if let line = feedback {
                Label(line.text, systemImage: line.icon)
                    .font(door ? TV.headline : TV.body)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.updatesFrequently)
                    .accessibilityIdentifier(model.isPressing ? "room.pending" : "room.notice")
            }
        }
        .buttonStyle(.bordered)
        // The focus stays on the button: the answer is said, not only shown.
        .onChange(of: feedback?.text) { _, text in
            guard let text else { return }
            UIAccessibility.post(notification: .announcement, argument: NSAttributedString(string: text, attributes: [.accessibilitySpeechQueueAnnouncement: true]))
        }
    }

    /// The press on its way, or the sentence after it.
    private var feedback: (text: String, icon: String)? {
        if let press = model.roomPress {
            switch press.action {
            case .book: return (L("Booking …"), "hourglass")
            case .checkin: return (L("Checking in …"), "hourglass")
            case .extend: return (L("Extending …"), "hourglass")
            case .end: return (L("Ending …"), "hourglass")
            }
        }
        guard let notice = model.notice(at: local) else { return nil }
        switch notice {
        case .conflict: return (L("Someone else was faster. This is the room as it is now."), "person.2.fill")
        case .notNow: return (L("That is not possible right now."), "exclamationmark.circle")
        case .notAllowed: return (L("This display may not do that."), "lock")
        case .calendarUnreachable: return (L("The room's calendar does not answer. Please try again in a moment."), "calendar.badge.exclamationmark")
        case .readOnly: return (L("Flowplan is being moved right now. Please try again later."), "shippingbox")
        case .unreachable: return (L("No connection to the server. Please try again."), "wifi.slash")
        case .failed: return (L("That did not work. Please try again."), "exclamationmark.circle")
        }
    }
}

/// Behind everything: black in the dark, a light grey in the light
/// appearance (`state.appearance`).
struct Backdrop: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        (scheme == .dark ? Color.black : Color(white: 0.94)).ignoresSafeArea()
    }
}

/// A button's face: large enough to read and hit from the sofa.
private struct ActionLabel: View {
    let text: String
    let icon: String
    let door: Bool

    var body: some View {
        Label(text, systemImage: icon)
            .font(door ? TV.headline : TV.body)
            .lineLimit(1)
            .fixedSize()
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
    }
}

// MARK: - Status

/// Free, busy or waiting for check-in: a coloured panel with the word, until
/// when, and the running booking (title and organizer only when not private).
private struct StatusPanel: View {
    let info: RoomNow
    let clock: Clock
    let now: Date
    let door: Bool
    @Environment(\.colorSchemeContrast) private var contrast
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            Label(word, systemImage: icon)
                .font(door ? .system(size: 150, weight: .bold, design: .rounded) : TV.hero)
                .foregroundStyle(strong ? .white : tone)
                .lineLimit(1)
                .minimumScaleFactor(0.5)
            if let line = untilLine {
                Text(line)
                    .font(big)
                    .monospacedDigit()
            }
            if let current = info.current {
                VStack(alignment: .leading, spacing: 8) {
                    // The door is calmer: the title, without time and organizer.
                    if !door {
                        Text("\(clock.time(current.start.date))–\(clock.time(current.end.date))")
                            .font(TV.body)
                            .monospacedDigit()
                    }
                    if let title = current.shownTitle {
                        Text(title)
                            .font(big)
                            .lineLimit(door ? 1 : 2)
                    }
                    if !door, let organizer = current.shownOrganizer {
                        Text(organizer)
                            .font(TV.body)
                            .lineLimit(1)
                    }
                    if info.meetsElsewhere {
                        Label(L("This meeting takes place in another app."), systemImage: "arrow.up.forward.app")
                            .font(TV.small)
                    }
                }
            }
            if let by = info.checkinBy {
                Label(L("Check in within %@", RoomNow.countdown(to: by, now: now)), systemImage: "timer")
                    .font(big)
                    .monospacedDigit()
                    .foregroundStyle(strong ? .white : tone)
            }
            if info.status == .unknown {
                Text(L("Bookings appear again as soon as the connection is back."))
                    .font(door ? TV.headline : TV.body)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .foregroundStyle(strong ? AnyShapeStyle(.white) : AnyShapeStyle(.primary))
        .padding(door ? 44 : 48)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(fill, in: RoundedRectangle(cornerRadius: 36, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 36, style: .continuous).strokeBorder(strong ? .clear : tone.opacity(0.7), lineWidth: 4))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("room.status")
    }

    private var big: Font { door ? .system(size: 64, weight: .semibold) : TV.headline }

    /// With "Increase Contrast" a solid panel with white text.
    private var strong: Bool { contrast == .increased }

    private var word: String {
        switch info.status {
        case .free: L("Free")
        case .busy: L("Busy")
        case .checkin: L("Waiting for check-in")
        case .unknown: L("No connection")
        }
    }

    private var icon: String {
        switch info.status {
        case .free: "checkmark.circle.fill"
        case .busy: "xmark.circle.fill"
        case .checkin: "clock.badge.exclamationmark.fill"
        case .unknown: "wifi.slash"
        }
    }

    private var untilLine: String? {
        switch info.status {
        case .unknown: nil
        case .free: info.until.map { L("until %@", clock.time($0)) } ?? L("Free all day")
        case .busy, .checkin: info.until.map { L("until %@", clock.time($0)) }
        }
    }

    private var tone: Color {
        let dark = scheme == .dark
        switch info.status {
        case .free: return dark ? Color(red: 0.32, green: 0.86, blue: 0.47) : Color(red: 0.04, green: 0.48, blue: 0.2)
        case .busy: return dark ? Color(red: 1, green: 0.4, blue: 0.37) : Color(red: 0.76, green: 0.1, blue: 0.1)
        case .checkin: return dark ? Color(red: 1, green: 0.67, blue: 0.22) : Color(red: 0.68, green: 0.36, blue: 0)
        case .unknown: return dark ? Color(white: 0.7) : Color(white: 0.38)
        }
    }

    private var fill: Color {
        guard strong else { return tone.opacity(scheme == .dark ? 0.16 : 0.12) }
        switch info.status {
        case .free: return Color(red: 0, green: 0.4, blue: 0.16)
        case .busy: return Color(red: 0.66, green: 0.04, blue: 0.04)
        case .checkin: return Color(red: 0.56, green: 0.27, blue: 0)
        case .unknown: return Color(white: 0.28)
        }
    }
}

// MARK: - The rest of the day

private struct Upcoming: View {
    let bookings: [Booking]
    let clock: Clock
    let door: Bool
    let stale: Bool

    var body: some View {
        if stale {
            EmptyView()
        } else if door {
            // One line at the door: what comes next.
            HStack(alignment: .firstTextBaseline, spacing: 28) {
                Text(L("Later today"))
                    .secondary()
                if let booking = bookings.first {
                    Text("\(clock.time(booking.start.date))–\(clock.time(booking.end.date))")
                        .monospacedDigit()
                    Text(booking.shownTitle ?? L("Busy"))
                        .fontWeight(.semibold)
                        .lineLimit(1)
                } else {
                    Text(L("Nothing else today"))
                }
            }
            .font(TV.headline)
            .accessibilityElement(children: .combine)
        } else {
            VStack(alignment: .leading, spacing: 20) {
                Text(L("Later today"))
                    .font(door ? TV.headline : TV.small)
                    .secondary()
                    .accessibilityAddTraits(.isHeader)
                if bookings.isEmpty {
                    Text(L("Nothing else today"))
                        .font(door ? TV.headline : TV.body)
                }
                ForEach(bookings) { booking in
                    VStack(alignment: .leading, spacing: 4) {
                        Text("\(clock.time(booking.start.date))–\(clock.time(booking.end.date))")
                            .font(door ? TV.headline : TV.body)
                            .monospacedDigit()
                            .secondary()
                        Text(booking.shownTitle ?? L("Busy"))
                            .font(door ? TV.headline : TV.body)
                            .fontWeight(.semibold)
                            .lineLimit(1)
                        if !door, let organizer = booking.shownOrganizer {
                            Text(organizer)
                                .font(TV.small)
                                .secondary()
                                .lineLimit(1)
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
    }
}

// MARK: - Guests

/// A QR code the display draws itself (Wi-Fi, a link), with its words.
private struct GuestQR: View {
    let item: QRItem

    var body: some View {
        HStack(alignment: .center, spacing: 28) {
            if let image = QRCode.image(item.qr) {
                Image(uiImage: image)
                    .interpolation(.none)
                    .resizable()
                    .frame(width: 200, height: 200)
                    .padding(14)
                    .background(.white, in: RoundedRectangle(cornerRadius: 16))
            }
            VStack(alignment: .leading, spacing: 8) {
                if let title = item.title {
                    Text(title)
                        .font(TV.body)
                        .fontWeight(.semibold)
                }
                if let text = item.text {
                    Text(text)
                        .font(TV.small)
                        .secondary()
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(L("QR code: %@", [item.title, item.text].compactMap { $0 }.joined(separator: ", ")))
    }
}

// MARK: - On the playlist

/// On the playlist of a room display, a small button leads to the room, so
/// that it can be booked; the room view then stays a minute after the last
/// press.
struct RoomShortcut: View {
    let model: DisplayModel
    let room: Room

    /// Over the playlist of a room or door display (not on a wall).
    static func shown(_ state: DisplayState) -> Bool {
        state.room != nil && state.display?.kind.known != .wall
    }

    var body: some View {
        VStack {
            Spacer()
            HStack {
                Spacer()
                Button { model.askRoom() } label: {
                    Label(L("Show room %@", room.name), systemImage: "calendar.badge.plus")
                        .font(TV.small)
                        .padding(.horizontal, 8)
                }
                .buttonStyle(.bordered)
                .accessibilityLabel(L("Show room %@", room.name))
                .accessibilityIdentifier("room.shortcut")
            }
        }
        .padding(TV.margin)
    }
}

extension RoomNow.Equipment {
    @MainActor var label: String {
        switch self {
        case .screen: L("Screen")
        case .camera: L("Camera")
        case .whiteboard: L("Whiteboard")
        case .phone: L("Phone")
        }
    }

    var icon: String {
        switch self {
        case .screen: "tv"
        case .camera: "video.fill"
        case .whiteboard: "rectangle.and.pencil.and.ellipsis"
        case .phone: "phone.fill"
        }
    }
}

// MARK: - Sharing a laptop screen

/// The code and address a laptop opens to share its screen here (§8).
private struct ShareCode: View {
    let share: Share

    var body: some View {
        HStack(alignment: .center, spacing: 28) {
            if let url = share.url, let image = QRCode.image(url) {
                Image(uiImage: image)
                    .interpolation(.none)
                    .resizable()
                    .frame(width: 170, height: 170)
                    .padding(12)
                    .background(.white, in: RoundedRectangle(cornerRadius: 16))
            }
            VStack(alignment: .leading, spacing: 8) {
                Label(L("Share your screen"), systemImage: "laptopcomputer")
                    .font(TV.body)
                    .fontWeight(.semibold)
                if let url = share.url {
                    Text(Self.short(url))
                        .font(TV.small)
                        .secondary()
                        .lineLimit(2)
                        .minimumScaleFactor(0.6)
                }
                if let code = share.code {
                    // Eight letters and digits in two groups, as the pairing code.
                    Text(L("Code %@", PairStart.group(code)))
                        .font(TV.headline)
                        .monospacedDigit()
                        // All eight characters, smaller rather than cut.
                        .lineLimit(1)
                        .minimumScaleFactor(0.5)
                }
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(L("Share your screen") + ": " + Self.short(share.url ?? "") + ", " + L("Code %@", PairStart.group(share.code ?? "")))
        .accessibilityIdentifier("room.share")
    }

    /// The address without `https://`, as one types it.
    static func short(_ url: String) -> String {
        url.replacingOccurrences(of: "https://", with: "").replacingOccurrences(of: "http://", with: "")
    }
}
