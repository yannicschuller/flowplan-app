import FlowplanCore
import LiveKit
import SwiftUI

/// The call (displays.md §8): the gallery, the speaker large, a shared
/// screen large with a strip; names, who is muted and who speaks; captions
/// for 6 seconds; the bar of the remote, which hides after a while. The
/// microphone's state and a recording stay on screen all the time.
struct InCallView: View {
    let model: DisplayModel
    let engine: LiveKitEngine
    let monitor: CallDevicesMonitor
    let local: Date
    @State private var picking = false

    private var call: CallModel { model.call }

    @FocusState private var focus: Control?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private enum Control: Hashable { case microphone, camera, connect, view, leave, wake }

    /// A call that was sent here may appear under somebody's thumb: a press
    /// meant for something else must not switch the microphone on.
    private var firstControl: Control { call.sent == nil ? .microphone : .view }

    var body: some View {
        let controls = call.controlsVisible(at: local)
        ZStack {
            Color.black.ignoresSafeArea()
            // Marks above, pictures in the middle, the bar below: nothing
            // covers a name.
            VStack(spacing: 20) {
                topLine
                    .frame(height: 64)
                HStack(alignment: .top, spacing: 32) {
                    stage
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .overlay(alignment: .bottom) { captions.padding(.bottom, 70) }
                    // The meeting's live notes, when the organizer shows them (§9).
                    if model.notes.shown {
                        NotesColumn(model: model, local: local)
                            .frame(width: 560)
                    }
                }
                bottomLine(controls: controls)
                    .frame(height: 84)
            }
            .padding(.horizontal, TV.margin)
            .padding(.vertical, TV.margin / 2)
            // Nothing below takes the focus while the room is asked.
            .disabled(call.askingConsent)
            if !controls, !call.askingConsent {
                // Hidden bar: any press brings it back, nothing else happens.
                Button { call.touched() } label: { Color.clear }
                    .buttonStyle(CallWakeStyle())
                    .focused($focus, equals: .wake)
                    .ignoresSafeArea()
                    .accessibilityLabel(L("Show the controls"))
                    .accessibilityIdentifier("call.wake")
            }
            if call.askingConsent {
                RecordingQuestion(call: call)
                    .transition(.opacity)
            }
        }
        .environment(\.colorScheme, .dark)
        .onMoveCommand { _ in call.touched() }
        // Back never leaves the call (that is "Leave"): it shows or hides the bar.
        .onExitCommand { controls ? call.hideControls() : call.touched() }
        .onChange(of: controls) { _, shown in focus = shown ? firstControl : .wake }
        .onAppear {
            call.touched()
            focus = firstControl
        }
        // There was no lobby to connect an iPhone in.
        .continuityDevicePicker(isPresented: $picking) { device in
            monitor.connected(device)
            Task { await monitor.askAccess() }
        }
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.3), value: controls)
    }

    // MARK: The pictures

    @ViewBuilder private var stage: some View {
        switch call.layout() {
        case .alone:
            VStack(spacing: 28) {
                Image(systemName: "person.2.wave.2")
                    .font(.system(size: 110))
                Text(L("Waiting for others to join …"))
                    .font(TV.headline)
            }
            .foregroundStyle(.white.opacity(0.85))
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .accessibilityElement(children: .combine)
        case .gallery(let tiles, let more):
            let columns = tiles.count <= 1 ? 1 : tiles.count <= 4 ? 2 : 3
            // As large as fits in width and height: the lines above and below
            // stay on the screen, whoever is in the call.
            GeometryReader { space in
                let rows = max(1, (tiles.count + columns - 1) / columns)
                let across = (space.size.width - 20 * CGFloat(columns - 1)) / CGFloat(columns)
                let down = (space.size.height - 20 * CGFloat(rows - 1)) / CGFloat(rows) * 16 / 9
                let width = max(0, min(across, down))
                LazyVGrid(columns: Array(repeating: GridItem(.fixed(width), spacing: 20), count: columns), spacing: 20) {
                    ForEach(tiles) { tile in
                        CallTileView(tile: tile, engine: engine, large: columns == 1)
                            .frame(width: width, height: width * 9 / 16)
                    }
                }
                .frame(width: space.size.width, height: space.size.height)
            }
            .overlay(alignment: .bottomTrailing) { CallMoreBadge(more: more) }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .large(let main, let strip, let more):
            VStack(spacing: 20) {
                CallTileView(tile: main, engine: engine, large: true)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                if !strip.isEmpty {
                    HStack(spacing: 20) {
                        ForEach(strip) { tile in
                            CallTileView(tile: tile, engine: engine, large: false)
                                .aspectRatio(16 / 9, contentMode: .fit)
                        }
                        CallMoreBadge(more: more)
                    }
                    .frame(height: 190)
                }
            }
        }
    }

    // MARK: Around the pictures

    private var topLine: some View {
        HStack(alignment: .top, spacing: 24) {
            if let sent = call.sent {
                SenderBadge(sent: sent)
                    .layoutPriority(1)
            }
            if call.recording {
                // While recorded, always on screen (§8).
                Label(recordingWord, systemImage: "record.circle.fill")
                    .font(TV.small.weight(.semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 22)
                    .padding(.vertical, 12)
                    .background(Color(red: 0.75, green: 0.08, blue: 0.1), in: Capsule())
                    .accessibilityLabel(call.recordingState?.isStopping == true ? L("The recording is ending") : L("This meeting is being recorded"))
                    .accessibilityIdentifier("call.recording")
            } else if call.recordingState?.isAsking == true, call.consentAnswer != nil {
                // Answered; the recording has not begun yet.
                Label(L("Recording is about to start"), systemImage: "record.circle")
                    .font(TV.small.weight(.semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 22)
                    .padding(.vertical, 12)
                    .background(.black.opacity(0.6), in: Capsule())
                    .accessibilityIdentifier("call.recording.soon")
            }
            if call.phase == .reconnecting {
                Label(L("Connecting again …"), systemImage: "wifi.exclamationmark")
                    .font(TV.small)
                    .foregroundStyle(.white)
                    .padding(.horizontal, 22)
                    .padding(.vertical, 12)
                    .background(.black.opacity(0.6), in: Capsule())
                    .accessibilityIdentifier("call.reconnecting")
            }
            if call.listenOnly {
                Label(L("Webinar: the room only listens. Nobody sees or hears it."), systemImage: "ear")
                    .font(TV.small)
                    .foregroundStyle(.white)
                    .padding(.horizontal, 22)
                    .padding(.vertical, 12)
                    .background(.black.opacity(0.6), in: Capsule())
                    .accessibilityIdentifier("call.listening")
            } else if call.isViewer {
                Label(L("The room is a viewer: without an iPhone it has no camera and no microphone."), systemImage: "eye")
                    .font(TV.small)
                    .foregroundStyle(.white)
                    .padding(.horizontal, 22)
                    .padding(.vertical, 12)
                    .background(.black.opacity(0.6), in: Capsule())
                    .accessibilityIdentifier("call.viewer")
            } else if let note = speakNote {
                Label(note.text, systemImage: note.icon)
                    .font(TV.small)
                    .lineLimit(1)
                    .minimumScaleFactor(0.7)
                    .foregroundStyle(.white)
                    .padding(.horizontal, 22)
                    .padding(.vertical, 12)
                    .background(.black.opacity(0.6), in: Capsule())
                    .accessibilityIdentifier("call.note")
            }
            Spacer()
            if call.sendsCamera, let video = engine.localVideo {
                SwiftUIVideoView(video, layoutMode: .fill, mirrorMode: .mirror)
                    .frame(width: 240, height: 135)
                    .clipShape(RoundedRectangle(cornerRadius: 16))
                    .frame(height: 64, alignment: .top)
                    .accessibilityLabel(L("This room's camera"))
            }
        }
    }

    /// In a call that was sent here: why nothing is sent (yet).
    private var speakNote: (text: String, icon: String)? {
        guard call.sent != nil, call.maySpeak else { return nil }
        switch call.speakProblem {
        case .notAllowed: return (L("The server does not allow speaking from this display."), "exclamationmark.circle")
        case .failed: return (L("Microphone and camera could not be switched on. Please try again."), "exclamationmark.circle")
        case .noMicrophone: return (L("The microphone could not be switched on."), "exclamationmark.circle")
        case .noCamera: return (L("The camera could not be switched on."), "exclamationmark.circle")
        case nil: break
        }
        if call.askingToSpeak { return (L("Switching on …"), "hourglass") }
        if call.sendsMicrophone || call.sendsCamera { return nil }
        return (L("Microphone and camera stay off until somebody here switches them on."), "lock.fill")
    }

    private var recordingWord: String {
        guard let state = call.recordingState else { return L("Recording") }
        if state.isStopping { return L("Recording is ending") }
        return state.audioOnly ? L("Audio recording") : L("Recording")
    }

    private var captions: some View {
        VStack(spacing: 8) {
            ForEach(call.shownCaptions(at: local)) { line in
                (Text(line.name.isEmpty ? "" : line.name + ": ").bold() + Text(line.text))
                    .font(TV.body)
                    .foregroundStyle(.white)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 28)
                    .padding(.vertical, 12)
                    .background(.black.opacity(0.75), in: RoundedRectangle(cornerRadius: 14))
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.updatesFrequently)
        .accessibilityIdentifier("call.captions")
    }

    private func bottomLine(controls: Bool) -> some View {
        HStack(alignment: .bottom, spacing: 32) {
            if call.onlyWatches {
                Label(L("This display only watches and listens"), systemImage: "eye")
                    .font(TV.small.weight(.semibold))
                    .lineLimit(1)
                    .fixedSize()
                    .foregroundStyle(.white)
                    .padding(.horizontal, 24)
                    .padding(.vertical, 14)
                    .background(.black.opacity(0.6), in: Capsule())
                    .accessibilityIdentifier("call.watches")
            } else {
                // The microphone's state, always.
                Label(call.sendsMicrophone ? L("Microphone on") : L("Microphone off"), systemImage: call.sendsMicrophone ? "mic.fill" : "mic.slash.fill")
                    .font(TV.small.weight(.semibold))
                    .lineLimit(1)
                    .fixedSize()
                    .foregroundStyle(.white)
                    .padding(.horizontal, 24)
                    .padding(.vertical, 14)
                    .background(call.sendsMicrophone ? Color.black.opacity(0.6) : Color(red: 0.7, green: 0.1, blue: 0.1), in: Capsule())
                    .accessibilityIdentifier("call.mic.state")
            }
            Spacer(minLength: 0)
            if controls {
                HStack(spacing: 20) {
                    if call.offersMedia {
                        CallControlButton(text: call.sendsMicrophone ? L("Mute") : L("Unmute"), icon: call.sendsMicrophone ? "mic.slash.fill" : "mic.fill", enabled: call.microphoneUsable) {
                            call.toggleMicrophone()
                        }
                        .focused($focus, equals: .microphone)
                        .accessibilityIdentifier("call.mic")
                        CallControlButton(text: call.sendsCamera ? L("Camera off") : L("Camera on"), icon: call.sendsCamera ? "video.slash.fill" : "video.fill", enabled: call.cameraUsable) {
                            call.toggleCamera()
                        }
                        .focused($focus, equals: .camera)
                        .accessibilityIdentifier("call.camera")
                    }
                    if call.sent != nil, call.maySpeak, call.devices.viewerOnly, call.devices.pickerSupported {
                        CallControlButton(text: L("Connect iPhone"), icon: "iphone", enabled: true) {
                            call.touched()
                            picking = true
                        }
                        .focused($focus, equals: .connect)
                        .accessibilityIdentifier("call.connect")
                    }
                    CallControlButton(text: call.view == .gallery ? L("Speaker view") : L("Gallery view"), icon: call.view == .gallery ? "person.crop.rectangle" : "square.grid.2x2", enabled: true) {
                        call.toggleView()
                    }
                    .focused($focus, equals: .view)
                    .accessibilityIdentifier("call.view")
                    CallControlButton(text: call.sent == nil ? L("Leave") : L("End it here"), icon: "phone.down.fill", enabled: true, role: .destructive) {
                        call.leave()
                    }
                    .focused($focus, equals: .leave)
                    .accessibilityIdentifier("call.leave")
                }
                .transition(.opacity)
            }
        }
    }
}

private struct CallControlButton: View {
    let text: String
    let icon: String
    let enabled: Bool
    var role: ButtonRole?
    let action: () -> Void

    var body: some View {
        Button(role: role, action: action) {
            Label(text, systemImage: icon)
                .font(TV.small)
                .lineLimit(1)
                .minimumScaleFactor(0.75)
                .padding(.vertical, 4)
        }
        .buttonStyle(.bordered)
        .disabled(!enabled)
        .accessibilityLabel(text)
    }
}

/// A recording starts during the call (§8): the room is asked, over the
/// call, which goes on. "No" has the focus; nobody answering is a "no"
/// after a minute (CallModel), Back is "no" at once.
private struct RecordingQuestion: View {
    let call: CallModel
    @FocusState private var focus: Answer?

    private enum Answer: Hashable { case yes, no }

    var body: some View {
        ZStack {
            // Nothing of the call reads through the question.
            Color.black.ignoresSafeArea()
            VStack(spacing: 40) {
                Image(systemName: "record.circle")
                    .font(.system(size: 100))
                    .foregroundStyle(.red)
                    .accessibilityHidden(true)
                if let sent = call.sent { SenderBadge(sent: sent) }
                Text(question)
                    .font(TV.title)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                Text(call.recordingState?.audioOnly == true ? L("Everything said in this room would be recorded too. Do you agree?") : L("Everyone in this room would be recorded too, seen and heard. Do you agree?"))
                    .font(TV.headline)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 40) {
                    Button { call.answerConsent(true) } label: {
                        Label(L("Agree"), systemImage: "checkmark")
                            .font(TV.headline)
                            .padding(.horizontal, 16)
                    }
                    .focused($focus, equals: .yes)
                    .accessibilityIdentifier("recording.agree")
                    Button { call.answerConsent(false) } label: {
                        Label(L("Do not agree"), systemImage: "xmark")
                            .font(TV.headline)
                            .padding(.horizontal, 16)
                    }
                    .focused($focus, equals: .no)
                    .accessibilityIdentifier("recording.decline")
                }
                .buttonStyle(.bordered)
            }
            .foregroundStyle(.white)
            .padding(TV.margin * 2)
            .frame(maxWidth: 1400)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("recording.question")
        .onAppear { focus = .no }
        .onExitCommand { call.answerConsent(false) }
    }

    private var question: String {
        if let by = call.recordingState?.by, !by.isEmpty { return L("%@ wants to record this meeting", by) }
        return L("This meeting is about to be recorded")
    }
}

/// A button without a face, to catch the remote while the bar is hidden.
private struct CallWakeStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.contentShape(Rectangle())
    }
}

private struct CallMoreBadge: View {
    let more: Int

    var body: some View {
        if more > 0 {
            Text(L("+%d more", more))
                .font(TV.small.weight(.semibold))
                .foregroundStyle(.white)
                .padding(.horizontal, 20)
                .padding(.vertical, 10)
                .background(.black.opacity(0.7), in: Capsule())
                .padding(12)
        }
    }
}

/// A person or a shared screen: the picture, or the initials without one;
/// the name, muted, and a frame while speaking (never colour alone: the
/// microphone's symbol says muted, the frame is thick).
private struct CallTileView: View {
    let tile: CallTile
    let engine: LiveKitEngine
    let large: Bool
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        ZStack(alignment: .bottomLeading) {
            Color(white: 0.16)
            if tile.video, let track = engine.video(device: tile.device, screen: tile.kind == .screen) {
                SwiftUIVideoView(track, layoutMode: tile.kind == .screen ? .fit : .fill)
            } else {
                Text(initials)
                    .font(.system(size: large ? 120 : 56, weight: .semibold, design: .rounded))
                    .foregroundStyle(.white.opacity(0.9))
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            HStack(spacing: 10) {
                if tile.kind == .screen {
                    Image(systemName: "rectangle.on.rectangle")
                } else if tile.muted {
                    Image(systemName: "mic.slash.fill")
                        .foregroundStyle(Color(red: 1, green: 0.45, blue: 0.42))
                }
                Text(tile.kind == .screen ? L("Screen of %@", tile.name) : tile.name)
                    .lineLimit(1)
            }
            .font((large ? TV.body : TV.small).weight(.semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .background(.black.opacity(contrast == .increased ? 0.9 : 0.6), in: RoundedRectangle(cornerRadius: 10))
            .padding(12)
        }
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .strokeBorder(tile.speaking ? Color.green : .clear, lineWidth: large ? 8 : 6)
        )
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
    }

    private var initials: String {
        let words = tile.name.split(separator: " ").prefix(2)
        return words.compactMap(\.first).map(String.init).joined().uppercased()
    }

    private var label: String {
        if tile.kind == .screen { return L("Screen of %@", tile.name) }
        var parts = [tile.name]
        if tile.muted { parts.append(L("muted")) }
        if tile.speaking { parts.append(L("speaking")) }
        return parts.joined(separator: ", ")
    }
}
