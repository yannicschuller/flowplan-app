import FlowplanCore
import SwiftUI

/// The app's media for calls: the LiveKit engine, the iPhone's devices and
/// the lobby's preview, connected to the model's CallModel once.
@MainActor
@Observable
final class CallMedia {
    let engine = LiveKitEngine()
    let monitor = CallDevicesMonitor()
    let preview = LobbyPreview()

    func attach(to call: CallModel) {
        call.engine = engine
        engine.prepare = { [weak self] in await self?.leaveLobby() }
        monitor.changed = { [weak self, weak call] lostCamera, lostMicrophone in
            guard let self, let call else { return }
            self.engine.cameraDevice = self.monitor.camera
            if lostCamera, call.isJoined { self.engine.cameraLost() }
            if lostMicrophone, call.isJoined { self.engine.microphoneLost() }
            call.update(devices: self.monitor.devices)
        }
        monitor.start()
    }

    /// Before connecting: the preview lets go of camera and microphone.
    func leaveLobby() async {
        await preview.stop()
        engine.cameraDevice = monitor.camera
    }
}
