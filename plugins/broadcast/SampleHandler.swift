import CoreMedia
import Foundation
import ReplayKit

/// Screen sharing from the iPhone and iPad (flowplan#955): the broadcast upload extension that
/// ReplayKit starts when the person picks Flowplan in the system's broadcast picker (the call
/// screen's ScreenCapturePickerView). It sends the screen's frames to the app through a Unix
/// socket in the App Group's container (`rtc_SSFD`), where @livekit/react-native-webrtc's screen
/// capturer reads them – the pattern of react-native-webrtc / LiveKit React Native (originally
/// Jitsi Meet's). The app then publishes them as the call's screen share (the WebRTC mesh or
/// LiveKit). Nothing is stored; frames go to the app only, about ten per second, as JPEG.
final class SampleHandler: RPBroadcastSampleHandler {
  private var connection: FPBSocketConnection?
  private var uploader: FPBSampleUploader?
  private var frames = 0

  private static var socketPath: String {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "FlowplanAppGroup") as? String,
          let container = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)
    else { return "" }
    return container.appendingPathComponent("rtc_SSFD").path
  }

  override init() {
    super.init()
    if let connection = FPBSocketConnection(path: SampleHandler.socketPath) {
      self.connection = connection
      uploader = FPBSampleUploader(connection: connection)
      connection.didClose = { [weak self] error in
        // The app stopped sharing (or ended the call): the broadcast ends with it.
        let stopped = NSError(domain: RPRecordingErrorDomain, code: 10001, userInfo: [NSLocalizedDescriptionKey: FPBStrings.stopped])
        self?.finishBroadcastWithError(error ?? stopped)
      }
    }
  }

  override func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {
    frames = 0
    FPBDarwinNotifications.post(FPBDarwinNotifications.started)
    openConnection()
  }

  override func broadcastFinished() {
    FPBDarwinNotifications.post(FPBDarwinNotifications.stopped)
    connection?.close()
  }

  override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType) {
    guard sampleBufferType == .video else { return }
    // About a third of the frames ReplayKit hands over (it delivers up to 30 per second).
    frames += 1
    if frames % 3 == 0 { uploader?.send(sample: sampleBuffer) }
  }

  /// The app opens its socket when it asks for the screen: tried every 100 ms until it answers.
  private func openConnection() {
    let queue = DispatchQueue(label: "app.flowplan.broadcast.connect")
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now(), repeating: .milliseconds(100), leeway: .milliseconds(500))
    timer.setEventHandler { [weak self] in
      guard self?.connection?.open() == true else { return }
      timer.cancel()
    }
    timer.resume()
  }
}

enum FPBStrings {
  static var stopped: String {
    let preferred = Locale.preferredLanguages.first?.lowercased() ?? "en"
    switch preferred.prefix(2) {
    case "de": return "Bildschirmfreigabe beendet"
    case "es": return "Se ha dejado de compartir la pantalla"
    case "fr": return "Partage d’écran arrêté"
    case "hi": return "स्क्रीन शेयर करना बंद हुआ"
    case "pl": return "Udostępnianie ekranu zakończone"
    case "pt" where preferred.hasPrefix("pt-br"): return "Compartilhamento de tela encerrado"
    case "pt": return "Partilha de ecrã terminada"
    case "ru": return "Демонстрация экрана остановлена"
    // Simplified (zh-Hans) and Traditional (zh-Hant) Chinese, as the app.
    case "zh" where preferred.hasPrefix("zh-hans"): return "屏幕共享已停止"
    case "zh" where preferred.hasPrefix("zh-hant"): return "螢幕分享已停止"
    default: return "Screen sharing stopped"
    }
  }
}
