import AVFoundation
import AVKit
import FlowplanCore
import LiveKit
import os

private let log = Logger(subsystem: "app.flowplan.mobile", category: "call")

/// Cameras and microphones of an iPhone or iPad nearby (Continuity Camera,
/// tvOS 17). From Apple's "Supporting Continuity Camera in your tvOS app"
/// and WWDC23 session 10256: on tvOS the only capture devices are
/// continuity devices; the app presents the system's picker
/// (`continuityDevicePicker`) when there is none; devices may appear and
/// vanish at any time (`AVCaptureDevice.wasDisconnectedNotification`,
/// key-value observing of `systemPreferredCamera` and of the audio
/// session's `isInputAvailable`); camera and microphone need permission
/// (Info.plist texts). The simulator has no cameras at all.
@MainActor
@Observable
final class CallDevicesMonitor {
    private(set) var cameras: [AVCaptureDevice] = []
    /// The lobby's choice; nil follows the system's preferred camera.
    var chosen: AVCaptureDevice?
    private(set) var microphone = false
    private(set) var denied = false
    let pickerSupported = AVContinuityDevicePickerViewController.isSupported

    /// The camera that is used: the chosen one while it is there, else the
    /// system's preferred one, else the first.
    var camera: AVCaptureDevice? {
        if let chosen, cameras.contains(chosen) { return chosen }
        return AVCaptureDevice.systemPreferredCamera.flatMap { cameras.contains($0) ? $0 : nil } ?? cameras.first
    }

    var devices: CallDevices {
        CallDevices(camera: camera != nil && allowed(.video), microphone: microphone && allowed(.audio), pickerSupported: pickerSupported, denied: denied)
    }

    /// Not refused in Settings (not asked yet counts as allowed: the system
    /// asks when the device is first used).
    private func allowed(_ type: AVMediaType) -> Bool {
        let status = AVCaptureDevice.authorizationStatus(for: type)
        return status != .denied && status != .restricted
    }

    @ObservationIgnored var changed: (@MainActor (_ lostCamera: Bool, _ lostMicrophone: Bool) -> Void)?
    @ObservationIgnored private var discovery: AVCaptureDevice.DiscoverySession?
    @ObservationIgnored private var observations: [NSKeyValueObservation] = []
    @ObservationIgnored private var notifications: [NSObjectProtocol] = []

    func start() {
        guard discovery == nil else { return }
        let discovery = AVCaptureDevice.DiscoverySession(deviceTypes: [.continuityCamera], mediaType: .video, position: .unspecified)
        self.discovery = discovery
        observations.append(discovery.observe(\.devices, options: [.new]) { [weak self] _, _ in
            Task { @MainActor in self?.refresh() }
        })
        observations.append(AVAudioSession.sharedInstance().observe(\.isInputAvailable, options: [.new]) { [weak self] _, _ in
            Task { @MainActor in self?.refresh() }
        })
        for name in [AVCaptureDevice.wasConnectedNotification, AVCaptureDevice.wasDisconnectedNotification] {
            notifications.append(NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor in self?.refresh() }
            })
        }
        refresh()
    }

    /// Asks for camera and microphone once there is something to ask for
    /// (the system shows its own question once, the first time).
    func askAccess() async {
        guard !cameras.isEmpty || microphone else { return }
        if !cameras.isEmpty { _ = await LiveKitSDK.ensureDeviceAccess(for: [.video]) }
        if microphone { _ = await LiveKitSDK.ensureDeviceAccess(for: [.audio]) }
        refresh()
    }

    func refresh() {
        let before = (camera: camera, microphone: microphone)
        cameras = discovery?.devices.filter(\.isConnected) ?? []
        microphone = AVAudioSession.sharedInstance().isInputAvailable
        // Refused for a device that is there: the lobby says where to allow it.
        denied = (!cameras.isEmpty && !allowed(.video)) || (microphone && !allowed(.audio))
        let lostCamera = before.camera != nil && (camera == nil || camera != before.camera)
        let lostMicrophone = before.microphone && !microphone
        if lostCamera || lostMicrophone { log.info("continuity device changed (camera lost: \(lostCamera), microphone lost: \(lostMicrophone))") }
        changed?(lostCamera, lostMicrophone)
    }

    /// The picker connected a device: its first camera is the choice.
    func connected(_ device: AVContinuityDevice?) {
        guard let device else { return }
        chosen = device.videoDevices.first
        refresh()
    }
}

/// The lobby's camera picture and microphone level, before anything is
/// sent. Stopped before the call connects (LiveKit then opens its own).
@MainActor
@Observable
final class LobbyPreview {
    private(set) var video: LocalVideoTrack?
    private(set) var level: Float = 0
    @ObservationIgnored private var meter: LevelMeter?
    @ObservationIgnored private var device: AVCaptureDevice?
    @ObservationIgnored private var levelTask: Task<Void, Never>?

    func show(camera: AVCaptureDevice?) async {
        guard camera != device || video == nil else { return }
        await stopVideo()
        device = camera
        guard let camera else { return }
        CenterStage.prefer()
        let track = await LocalVideoTrack.createCameraTrack(options: CameraCaptureOptions(device: camera, dimensions: .h720_169, fps: 30))
        do {
            try await track.start()
            video = track
        } catch {
            log.error("preview camera failed")
        }
    }

    func listen(_ on: Bool) async {
        if !on {
            stopAudio()
            return
        }
        guard meter == nil else { return }
        let meter = LevelMeter()
        do {
            // The microphone without a room (LiveKit's own way for a level
            // before joining).
            try AudioManager.shared.startLocalRecording()
            AudioManager.shared.add(localAudioRenderer: meter)
            self.meter = meter
            levelTask = Task { [weak self] in
                while !Task.isCancelled {
                    try? await Task.sleep(for: .milliseconds(100))
                    self?.level = meter.level
                }
            }
        } catch {
            log.error("preview microphone failed")
        }
    }

    func stop() async {
        await stopVideo()
        stopAudio()
    }

    private func stopVideo() async {
        if let video { try? await video.stop() }
        video = nil
        device = nil
    }

    private func stopAudio() {
        levelTask?.cancel()
        levelTask = nil
        if let meter {
            AudioManager.shared.remove(localAudioRenderer: meter)
            try? AudioManager.shared.stopLocalRecording()
        }
        meter = nil
        level = 0
    }
}

/// The loudness of the microphone, 0…1, from its buffers.
final class LevelMeter: AudioRenderer, @unchecked Sendable {
    private let lock = NSLock()
    private var value: Float = 0

    var level: Float { lock.withLock { value } }

    func render(pcmBuffer: AVAudioPCMBuffer) {
        guard let channel = pcmBuffer.floatChannelData?[0], pcmBuffer.frameLength > 0 else { return }
        var sum: Float = 0
        for index in 0..<Int(pcmBuffer.frameLength) { sum += channel[index] * channel[index] }
        let rms = (sum / Float(pcmBuffer.frameLength)).squareRoot()
        // About -50 dB to 0 dB as 0…1.
        let db = 20 * log10(max(rms, 0.000_01))
        let next = min(1, max(0, (db + 50) / 50))
        lock.withLock { value = max(next, value * 0.8) }
    }
}
