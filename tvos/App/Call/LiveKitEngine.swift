import AVFoundation
import FlowplanCore
import LiveKit
import os

private let log = Logger(subsystem: "app.flowplan.mobile", category: "call")

/// The media of a call with LiveKit (displays.md §8). It only connects,
/// publishes what CallModel says and reports what it sees; every decision
/// is CallModel's.
///
/// Camera and microphone come from an iPhone or iPad nearby (Continuity
/// Camera): LiveKit's CameraCapturer finds them with a discovery session for
/// `.continuityCamera` and `.external` on tvOS 17; the camera chosen in the
/// lobby is passed to it as `CameraCaptureOptions(device:)`. The SDK does not
/// watch for a camera that goes away; CallDevicesMonitor does, and switches
/// the camera off here.
@MainActor
final class LiveKitEngine: CallEngine {
    var onEvent: (@MainActor (CallEngineEvent) -> Void)?

    let room = LiveKit.Room()
    /// The camera the lobby chose; nil: the system's preferred one.
    var cameraDevice: AVCaptureDevice?
    /// Before connecting: the lobby's preview lets go of camera and microphone.
    var prepare: (@MainActor () async -> Void)?
    private let delegate = Delegate()
    private var leaving = false

    init() {
        delegate.engine = self
        room.add(delegate: delegate)
    }

    // MARK: CallEngine

    func connect(url: String, token: String, microphone: Bool, camera: Bool) async throws {
        leaving = false
        await prepare?()
        let connect = ConnectOptions(autoSubscribe: true)
        let options = RoomOptions(
            defaultCameraCaptureOptions: CameraCaptureOptions(device: cameraDevice, dimensions: .h720_169, fps: 30),
            adaptiveStream: true,
            dynacast: true
        )
        try await room.connect(url: url, token: token, connectOptions: connect, roomOptions: options)
        log.info("media connected")
        if microphone { try? await setMicrophone(true) }
        if camera { try? await setCamera(true) }
        report()
    }

    func disconnect() async {
        leaving = true
        await room.disconnect()
    }

    /// The lobby asks for camera and microphone; a call that was sent here
    /// has none, so the system's question comes with the first press.
    private func askAccess(for type: AVMediaType, _ on: Bool) async throws {
        guard on, !(await LiveKitSDK.ensureDeviceAccess(for: [type])) else { return }
        throw LiveKitError(.deviceAccessDenied)
    }

    var canPublish: Bool { room.connectionState == .connected && room.localParticipant.permissions.canPublish }

    func setMicrophone(_ on: Bool) async throws {
        guard room.connectionState == .connected else { return }
        try await askAccess(for: .audio, on)
        try await room.localParticipant.setMicrophone(enabled: on)
        report()
    }

    func setCamera(_ on: Bool) async throws {
        guard room.connectionState == .connected else { return }
        try await askAccess(for: .video, on)
        if on { CenterStage.prefer() }
        try await room.localParticipant.setCamera(enabled: on, captureOptions: CameraCaptureOptions(device: cameraDevice, dimensions: .h720_169, fps: 30))
        report()
    }

    // MARK: What the views draw

    /// The picture of a device in the media room: its camera or its screen.
    func video(device id: String, screen: Bool) -> VideoTrack? {
        let source: Track.Source = screen ? .screenShareVideo : .camera
        let participant: Participant? = room.localParticipant.identity?.stringValue == id ? room.localParticipant : room.remoteParticipants.values.first { $0.identity?.stringValue == id }
        return participant?.videoTracks.first { $0.source == source && !$0.isMuted }?.track as? VideoTrack
    }

    /// The room's own camera picture.
    var localVideo: VideoTrack? {
        room.localParticipant.videoTracks.first { $0.source == .camera && !$0.isMuted }?.track as? VideoTrack
    }

    // MARK: Reports

    fileprivate func report() {
        var list: [CallParticipant] = [snapshot(room.localParticipant, local: true)]
        list += room.remoteParticipants.values
            .sorted { ($0.joinedAt ?? .distantPast) < ($1.joinedAt ?? .distantPast) }
            .map { snapshot($0, local: false) }
        onEvent?(.participants(list))
    }

    private func snapshot(_ participant: Participant, local: Bool) -> CallParticipant {
        let id = participant.identity?.stringValue ?? participant.sid?.stringValue ?? ""
        let metadata = CallParticipant.Metadata.parse(participant.metadata)
        let videos = participant.videoTracks
        return CallParticipant(
            id: id,
            person: metadata?.person,
            name: participant.name.flatMap { $0.isEmpty ? nil : $0 } ?? id,
            isLocal: local,
            isRoom: metadata?.room ?? false,
            muted: !participant.isMicrophoneEnabled(),
            speaking: participant.isSpeaking,
            camera: videos.contains { $0.source == .camera && !$0.isMuted && $0.track != nil },
            screen: videos.contains { $0.source == .screenShareVideo && !$0.isMuted && $0.track != nil }
        )
    }

    fileprivate func disconnected(_ error: LiveKitError?) {
        // The end of a connection that was left on purpose may be reported
        // when the next one is already on its way.
        guard !leaving, room.connectionState == .disconnected else { return }
        // Removed, the room deleted or a server shutdown: the call is over
        // for this room; anything else is worth another try.
        let final: Bool
        switch error?.type {
        case .participantRemoved?, .roomDeleted?, .duplicateIdentity?: final = true
        default: final = false
        }
        log.info("media disconnected (final: \(final, privacy: .public))")
        onEvent?(.disconnected(final: final))
    }

    fileprivate func localMuted(_ publication: TrackPublication, muted: Bool) {
        guard muted else { return }
        // A moderator muted the room (§8): never on again by itself.
        if publication.source == .microphone { onEvent?(.microphoneOff) }
        if publication.source == .camera { onEvent?(.cameraOff) }
    }

    /// The camera went away (the iPhone was taken away).
    func cameraLost() {
        cameraDevice = nil
        Task { try? await setCamera(false) }
        onEvent?(.cameraOff)
    }

    func microphoneLost() {
        Task { try? await setMicrophone(false) }
        onEvent?(.microphoneOff)
    }

    /// LiveKit calls its delegates on its own queues; everything goes over
    /// to the main actor.
    private final class Delegate: RoomDelegate, @unchecked Sendable {
        weak var engine: LiveKitEngine?

        private func main(_ work: @escaping @MainActor (LiveKitEngine) -> Void) {
            Task { @MainActor [weak self] in
                guard let engine = self?.engine else { return }
                work(engine)
            }
        }

        func roomIsReconnecting(_: LiveKit.Room) { main { $0.onEvent?(.reconnecting) } }
        func roomDidReconnect(_: LiveKit.Room) { main { $0.onEvent?(.reconnected); $0.report() } }
        func room(_: LiveKit.Room, didDisconnectWithError error: LiveKitError?) { main { $0.disconnected(error) } }
        func room(_: LiveKit.Room, participantDidConnect _: RemoteParticipant) { main { $0.report() } }
        func room(_: LiveKit.Room, participantDidDisconnect _: RemoteParticipant) { main { $0.report() } }
        func room(_: LiveKit.Room, didUpdateSpeakingParticipants _: [Participant]) { main { $0.report() } }
        func room(_: LiveKit.Room, participant _: Participant, didUpdateName _: String) { main { $0.report() } }
        func room(_: LiveKit.Room, participant _: Participant, didUpdateMetadata _: String?) { main { $0.report() } }
        func room(_: LiveKit.Room, participant _: RemoteParticipant, didSubscribeTrack _: RemoteTrackPublication) { main { $0.report() } }
        func room(_: LiveKit.Room, participant _: RemoteParticipant, didUnsubscribeTrack _: RemoteTrackPublication) { main { $0.report() } }
        func room(_: LiveKit.Room, participant _: RemoteParticipant, didUnpublishTrack _: RemoteTrackPublication) { main { $0.report() } }
        func room(_: LiveKit.Room, participant _: LocalParticipant, didPublishTrack _: LocalTrackPublication) { main { $0.report() } }
        func room(_: LiveKit.Room, participant _: LocalParticipant, didUnpublishTrack _: LocalTrackPublication) { main { $0.report() } }
        func room(_: LiveKit.Room, participant: Participant, trackPublication: TrackPublication, didUpdateIsMuted isMuted: Bool) {
            let local = participant is LocalParticipant
            main { engine in
                if local { engine.localMuted(trackPublication, muted: isMuted) }
                engine.report()
            }
        }
    }
}

/// Center Stage, where the iPhone has it: cooperative, so a person may
/// still switch it off in Control Center; on by default.
enum CenterStage {
    static func prefer() {
        guard AVCaptureDevice.centerStageControlMode != .user else { return }
        AVCaptureDevice.centerStageControlMode = .cooperative
        AVCaptureDevice.isCenterStageEnabled = true
    }
}

// MARK: - Screen sharing without a call

/// Watches a laptop's shared screen (`state.share.active`, view only).
@MainActor
@Observable
final class ShareViewer: ShareEngine {
    let room = LiveKit.Room()
    private(set) var track: VideoTrack?
    private(set) var connected = false
    @ObservationIgnored private let delegate = Delegate()
    @ObservationIgnored private var link: ShareLink?

    init() {
        delegate.viewer = self
        room.add(delegate: delegate)
    }

    var isConnected: Bool {
        switch room.connectionState {
        case .connected, .connecting, .reconnecting: true
        default: false
        }
    }

    /// The laptop of the state, as long as the view is there (ShareLink).
    func follow(_ model: DisplayModel) async {
        let link = self.link ?? ShareLink(
            engine: self,
            active: { model.state?.share?.active },
            refresh: { await model.refreshState(full: true) },
            now: { model.serverNow() }
        )
        self.link = link
        await link.run()
    }

    func connect(url: String, token: String) async throws {
        try await room.connect(url: url, token: token, connectOptions: ConnectOptions(autoSubscribe: true))
        refresh()
    }

    func disconnect() async {
        track = nil
        await room.disconnect()
        track = nil
    }

    fileprivate func refresh() {
        connected = room.connectionState == .connected
        let videos = room.remoteParticipants.values.flatMap(\.videoTracks)
        // The laptop's screen; a camera only when nothing else is there.
        let screen = videos.first { $0.source == .screenShareVideo && $0.track != nil } ?? videos.first { $0.track != nil }
        track = screen?.track as? VideoTrack
    }

    private final class Delegate: RoomDelegate, @unchecked Sendable {
        weak var viewer: ShareViewer?
        private func main() { Task { @MainActor [weak self] in self?.viewer?.refresh() } }
        func roomDidConnect(_: LiveKit.Room) { main() }
        func room(_: LiveKit.Room, didDisconnectWithError _: LiveKitError?) { main() }
        func room(_: LiveKit.Room, participant _: RemoteParticipant, didSubscribeTrack _: RemoteTrackPublication) { main() }
        func room(_: LiveKit.Room, participant _: RemoteParticipant, didUnsubscribeTrack _: RemoteTrackPublication) { main() }
        func room(_: LiveKit.Room, participantDidDisconnect _: RemoteParticipant) { main() }
    }
}
