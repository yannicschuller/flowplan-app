import ExpoModulesCore
import Foundation

/// Calls for JavaScript (modules/flowplan-calls/src/index.ts, src/native/calls.ts): CallKit and
/// PushKit through FPCalls (rings and their ends). The call layer never reads the web view's cookies.
public class FlowplanCallsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("FlowplanCalls")

    Events("onRing", "onAnswer", "onDecline", "onEnd", "onMute", "onVoipToken", "onAudioSession", "onRingEnded")

    OnStartObserving {
      FPCalls.shared.emit = { [weak self] event, body in self?.sendEvent(event, body) }
    }

    OnStopObserving {
      FPCalls.shared.emit = nil
    }

    Function("platformInfo") { () -> [String: Any] in
      return ["sdk": 0, "fullScreenAllowed": true, "callKit": true]
    }

    Function("voipToken") { () -> String? in
      FPCalls.shared.start()
      return FPCalls.shared.voipToken
    }

    Function("takePending") { () -> [String: Any] in
      return FPCalls.shared.takePending()
    }

    Function("reportOutgoing") { (key: String, title: String, video: Bool) in
      FPCalls.shared.startOutgoing(key: key, title: title, video: video)
    }

    Function("reportConnected") { (key: String) in
      FPCalls.shared.connected(key: key)
    }

    Function("reportEnded") { (key: String, reason: String) in
      FPCalls.shared.ended(key: key, reason: reason)
    }

    Function("setMuted") { (key: String, muted: Bool) in
      FPCalls.shared.setMuted(key: key, muted: muted)
    }

    Function("setVideo") { (key: String, video: Bool) in
      FPCalls.shared.setVideo(key: key, video: video)
    }

    // Android only: the foreground service, picture in picture, full-screen intents.
    Function("startForeground") { (_: String, _: [String]) in }
    Function("stopForeground") { }
    Function("enterPictureInPicture") { (_: Int, _: Int) -> Bool in false }
    Function("setAutoPictureInPicture") { (_: Bool) in }
    Function("inPictureInPicture") { () -> Bool in false }
    Function("openFullScreenSettings") { }
    Function("setOverLockScreen") { (_: Bool) in }
    // Android shows the ring itself (the call notification); iOS rings through PushKit only.
    Function("showRing") { (_: [String: Any]) in }

  }
}

/// PushKit must be registered at every launch – a ring may be what started the app.
public class FlowplanCallsAppDelegate: ExpoAppDelegateSubscriber {
  public func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    FPCalls.shared.start()
    keepCameraInPictureInPicture()
    return true
  }

  /// One's own camera keeps running while the call is in the small window, where the system allows
  /// it (flowplan#2010): react-native-webrtc's option, set by name so that this module needs no
  /// WebRTC headers; a build without WebRTC has no such class.
  private func keepCameraInPictureInPicture() {
    let shared = NSSelectorFromString("sharedInstance")
    guard let options = NSClassFromString("LKRNWebRTCModuleOptions") as? NSObject.Type, options.responds(to: shared),
      let instance = options.perform(shared)?.takeUnretainedValue() as? NSObject,
      instance.responds(to: NSSelectorFromString("setEnableMultitaskingCameraAccess:"))
    else { return }
    instance.setValue(true, forKey: "enableMultitaskingCameraAccess")
  }
}
