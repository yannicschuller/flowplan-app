import AVKit
import FlowplanCore
import LiveKit
import SwiftUI

/// Everything of a call on the screen (displays.md §8): the lobby, joining,
/// the question before a recorded call, the call itself and the sentence
/// after it. Decided by CallModel (Core); nothing here waits for a button
/// for long: questions close by themselves, the TV hangs on a wall.
struct CallScreen: View {
    let model: DisplayModel
    let state: DisplayState
    let media: CallMedia
    let local: Date

    private var call: CallModel { model.call }

    var body: some View {
        ZStack {
            Backdrop()
            phaseView
        }
    }

    @ViewBuilder private var phaseView: some View {
        let title = call.title ?? L("Meeting")
        let cancel: () -> Void = { call.cancel() }
        switch call.phase {
        case .idle:
            EmptyView()
        case .lobby:
            LobbyView(call: call, media: media)
        case .joining:
            if let sent = call.sent {
                CallStatus(icon: "phone.arrow.down.left", title: title, text: sent.coming, detail: call.retrying ? L("It has not worked yet. This display tries again by itself.") : nil, cancelText: L("End it here"), cancel: cancel)
            } else {
                CallStatus(icon: "phone.arrow.up.right", title: title, text: L("Joining …"), cancel: cancel)
            }
        case .connecting:
            if let sent = call.sent {
                CallStatus(icon: "phone.arrow.down.left", title: title, text: sent.coming, cancelText: L("End it here"), cancel: cancel)
            } else {
                CallStatus(icon: "phone.arrow.up.right", title: title, text: L("Joining …"), cancel: nil)
            }
        case .waiting:
            CallStatus(icon: "hourglass", title: title, text: L("The meeting has not started yet. The room joins as soon as it starts."), cancel: cancel)
        case .consent:
            ConsentView(call: call)
        case .inCall, .reconnecting:
            InCallView(model: model, engine: media.engine, monitor: media.monitor, local: local)
        case .ended(let reason):
            CallStatus(icon: reason.icon, title: title, text: call.endedSent ? reason.sentSentence : reason.sentence, cancel: nil)
        }
    }
}

extension Sent {
    /// Who sent it, on screen all the time (§8).
    @MainActor var from: String { sender.map { L("Sent by %@", $0) } ?? L("Sent to this display") }

    @MainActor var coming: String {
        sender.map { L("%@ is sending a meeting to this display …", $0) } ?? L("A meeting is being sent to this display …")
    }
}

/// "Sent by …": who brought this call here.
struct SenderBadge: View {
    let sent: Sent

    var body: some View {
        Label(sent.from, systemImage: "paperplane.fill")
            .font(TV.small.weight(.semibold))
            .lineLimit(1)
            .foregroundStyle(.white)
            .padding(.horizontal, 22)
            .padding(.vertical, 12)
            .background(Color(red: 0.12, green: 0.2, blue: 0.55), in: Capsule())
            .accessibilityIdentifier("call.sender")
    }
}

extension CallEnd {
    /// After a call that was sent here.
    @MainActor var sentSentence: String {
        switch self {
        case .ended, .left: L("The meeting on this display has ended.")
        case .notAllowed: L("This display may not join this meeting.")
        default: sentence
        }
    }

    var icon: String {
        switch self {
        case .left, .ended: "phone.down"
        default: "exclamationmark.circle"
        }
    }

    @MainActor var sentence: String {
        switch self {
        case .ended: L("The meeting has ended.")
        case .left: L("The room has left the meeting.")
        case .full: L("The meeting is full.")
        case .notAllowed: L("This room may not join this meeting.")
        case .noMediaServer: L("Calls need a media server on the Flowplan server.")
        case .failed: L("The room could not join the meeting. Please try again.")
        }
    }
}

/// A screen between two steps: a word, and "Cancel" where there is one.
private struct CallStatus: View {
    let icon: String
    let title: String
    let text: String
    var detail: String?
    var cancelText: String?
    let cancel: (() -> Void)?

    var body: some View {
        VStack(spacing: 40) {
            Image(systemName: icon)
                .font(.system(size: 110))
                .secondary()
                .accessibilityHidden(true)
            Text(title)
                .font(TV.title)
                .multilineTextAlignment(.center)
                .lineLimit(2)
            Text(text)
                .font(TV.headline)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("call.status")
            if let detail {
                Text(detail)
                    .font(TV.body)
                    .secondary()
                    .multilineTextAlignment(.center)
                    .accessibilityIdentifier("call.status.detail")
            }
            if let cancel {
                Button(action: cancel) {
                    Label(cancelText ?? L("Cancel"), systemImage: "xmark")
                        .font(TV.body)
                        .padding(.horizontal, 12)
                }
                .buttonStyle(.bordered)
                .accessibilityIdentifier("call.cancel")
            }
        }
        .padding(TV.margin * 2)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onExitCommand(perform: cancel)
    }
}

// MARK: - Before joining

/// Camera, its picture and the microphone's level, then "Join". Camera and
/// microphone come from an iPhone nearby; without one the room joins as a
/// viewer, and the lobby says so before anyone presses "Join".
private struct LobbyView: View {
    let call: CallModel
    let media: CallMedia
    @State private var picking = false
    @FocusState private var focus: Focus?

    private enum Focus: Hashable { case join }

    private var monitor: CallDevicesMonitor { media.monitor }
    private var devices: CallDevices { call.devices }

    var body: some View {
        HStack(alignment: .top, spacing: 64) {
            preview
                .frame(width: 800, height: 450)
                .clipShape(RoundedRectangle(cornerRadius: 28, style: .continuous))
            VStack(alignment: .leading, spacing: 32) {
                Text(call.title ?? L("Meeting"))
                    .font(TV.title)
                    .lineLimit(2)
                    .minimumScaleFactor(0.6)
                    .accessibilityAddTraits(.isHeader)
                deviceLine
                if !devices.viewerOnly, !call.listenOnly {
                    VStack(alignment: .leading, spacing: 20) {
                        Toggle(isOn: Binding(get: { call.microphone }, set: { _ in call.toggleMicrophone() })) {
                            Label(L("Microphone"), systemImage: call.microphone ? "mic.fill" : "mic.slash.fill")
                        }
                        .disabled(!devices.microphone)
                        .accessibilityIdentifier("lobby.microphone")
                        Toggle(isOn: Binding(get: { call.camera }, set: { _ in call.toggleCamera() })) {
                            Label(L("Camera"), systemImage: call.camera ? "video.fill" : "video.slash.fill")
                        }
                        .disabled(!devices.camera)
                        .accessibilityIdentifier("lobby.camera")
                    }
                    .font(TV.body)
                    .frame(maxWidth: 560)
                    if devices.microphone {
                        MicrophoneLevel(level: call.microphone ? media.preview.level : 0)
                    }
                }
                if monitor.cameras.count > 1 {
                    HStack(spacing: 20) {
                        ForEach(monitor.cameras, id: \.uniqueID) { camera in
                            Button { monitor.chosen = camera } label: {
                                Label(camera.localizedName, systemImage: camera == monitor.camera ? "checkmark.circle.fill" : "camera")
                                    .font(TV.small)
                            }
                            .accessibilityLabel(L("Use camera %@", camera.localizedName))
                            .accessibilityAddTraits(camera == monitor.camera ? .isSelected : [])
                        }
                    }
                }
                HStack(spacing: 32) {
                    Button { call.join() } label: {
                        Label(call.listenOnly ? L("Join and listen") : devices.viewerOnly ? L("Join as viewer") : L("Join"), systemImage: call.listenOnly ? "ear" : "phone.fill")
                            .font(TV.headline)
                            .lineLimit(1)
                            .fixedSize()
                            .padding(.horizontal, 16)
                            .padding(.vertical, 6)
                    }
                    .focused($focus, equals: .join)
                    .accessibilityIdentifier("lobby.join")
                    if devices.pickerSupported {
                        Button { picking = true } label: {
                            Label(L("Connect iPhone"), systemImage: "iphone")
                                .font(TV.body)
                                .lineLimit(1)
                                .fixedSize()
                                .padding(.horizontal, 8)
                        }
                        .accessibilityIdentifier("lobby.connect")
                    }
                    Button(action: call.cancel) {
                        Label(L("Cancel"), systemImage: "xmark")
                            .font(TV.body)
                            .lineLimit(1)
                            .fixedSize()
                            .padding(.horizontal, 8)
                    }
                    .accessibilityIdentifier("lobby.cancel")
                }
                .buttonStyle(.bordered)
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(TV.margin)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .onAppear { focus = .join }
        .onExitCommand(perform: call.cancel)
        .continuityDevicePicker(isPresented: $picking) { device in
            monitor.connected(device)
        }
        .task(id: monitor.camera?.uniqueID) {
            await monitor.askAccess()
            await media.preview.show(camera: call.camera ? monitor.camera : nil)
        }
        .task(id: call.microphone && devices.microphone) {
            await media.preview.listen(call.microphone && devices.microphone)
        }
        .onChange(of: call.camera) { _, on in
            Task { await media.preview.show(camera: on ? monitor.camera : nil) }
        }
        .onDisappear {
            Task { await media.preview.stop() }
        }
    }

    @ViewBuilder private var preview: some View {
        ZStack {
            Color(white: 0.12)
            if let video = media.preview.video, call.camera {
                SwiftUIVideoView(video, layoutMode: .fill, mirrorMode: .mirror)
                    .accessibilityLabel(L("Camera picture"))
            } else {
                VStack(spacing: 24) {
                    Image(systemName: devices.camera ? "video.slash.fill" : "iphone.slash")
                        .font(.system(size: 90))
                    Text(devices.camera ? L("Camera is off") : L("No camera"))
                        .font(TV.headline)
                }
                .foregroundStyle(.white.opacity(0.8))
                .accessibilityElement(children: .combine)
            }
        }
    }

    /// Where camera and microphone come from, or why there are none.
    @ViewBuilder private var deviceLine: some View {
        if call.listenOnly {
            Label(L("This meeting is a webinar: the room joins and only listens. Camera and microphone stay off."), systemImage: "ear")
                .font(TV.body)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("lobby.devices")
        } else if devices.denied {
            Label(L("Camera and microphone are not allowed. Allow them in the Apple TV's Settings → Apps → Flowplan. Until then the room joins as a viewer."), systemImage: "lock.fill")
                .font(TV.body)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("lobby.devices")
        } else if devices.viewerOnly {
            Label(L("No iPhone connected: the room joins as a viewer, without camera and microphone. Connect an iPhone or iPad with Continuity Camera to be seen and heard."), systemImage: "eye")
                .font(TV.body)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("lobby.devices")
        } else {
            Label(monitor.camera?.localizedName ?? L("No camera"), systemImage: monitor.camera == nil ? "video.slash" : "iphone")
                .font(TV.body)
                .secondary()
                .accessibilityIdentifier("lobby.devices")
        }
    }
}

/// The microphone's level, so that the room can check it before joining.
private struct MicrophoneLevel: View {
    let level: Float

    var body: some View {
        HStack(spacing: 6) {
            ForEach(0..<20, id: \.self) { index in
                RoundedRectangle(cornerRadius: 4)
                    .fill(Float(index) / 20 < level ? Color.green : Color.gray.opacity(0.35))
                    .frame(width: 22, height: 34)
            }
        }
        .accessibilityElement()
        .accessibilityLabel(L("Microphone level"))
        .accessibilityValue("\(Int(level * 100)) %")
    }
}

// MARK: - A recorded call

/// 428 `consent`: the call is recorded. The question closes by itself
/// after a minute and with Back; the room then stays out of the call. A
/// call that was sent here names who sent it; its question stays until the
/// server takes the display out (3 minutes, §8), and "no" ends the sending.
private struct ConsentView: View {
    let call: CallModel
    @FocusState private var focus: Bool

    var body: some View {
        VStack(spacing: 44) {
            Image(systemName: "record.circle")
                .font(.system(size: 110))
                .foregroundStyle(.red)
                .accessibilityHidden(true)
            if let sent = call.sent { SenderBadge(sent: sent) }
            Text(L("This meeting is being recorded"))
                .font(TV.title)
                .multilineTextAlignment(.center)
            Text(L("Everyone in this room is recorded too. Join anyway?"))
                .font(TV.headline)
                .multilineTextAlignment(.center)
            HStack(spacing: 40) {
                Button { call.join() } label: {
                    Label(L("Join and agree"), systemImage: "checkmark")
                        .font(TV.headline)
                        .padding(.horizontal, 16)
                }
                .accessibilityIdentifier("consent.join")
                Button(action: call.cancel) {
                    Label(call.sent == nil ? L("Not now") : L("Do not agree"), systemImage: "xmark")
                        .font(TV.headline)
                        .padding(.horizontal, 16)
                }
                .focused($focus)
                .accessibilityIdentifier("consent.decline")
            }
            .buttonStyle(.bordered)
        }
        .padding(TV.margin * 2)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onAppear { focus = true }
        .onExitCommand(perform: call.cancel)
        .task {
            guard call.sent == nil else { return }
            try? await Task.sleep(for: .seconds(60))
            if call.sent == nil, call.phase == .consent { call.cancel() }
        }
    }
}
