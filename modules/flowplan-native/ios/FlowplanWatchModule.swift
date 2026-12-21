import ExpoModulesCore
import Foundation

/// The Apple Watch app as the JavaScript side sees it (src/native/watch.ts):
/// whether a watch with the app is there, handing a profile's watch token
/// over or taking it back, the profiles' names, and titles the page
/// decrypted. The work is FlowplanWatchBridge.swift's.
public class FlowplanWatchModule: Module {
  private var observer: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("FlowplanWatch")

    Events("onWatchState")

    OnCreate {
      FPWatchBridge.shared.activate()
      self.observer = NotificationCenter.default.addObserver(forName: FPWatchBridge.stateChanged, object: nil, queue: .main) { [weak self] _ in
        self?.sendEvent("onWatchState", [:])
      }
    }

    OnDestroy {
      if let observer = self.observer {
        NotificationCenter.default.removeObserver(observer)
      }
    }

    // { supported, activated, paired, installed, reachable, pending,
    //   watch?: { installation, name, model, appVersion, profiles } }
    Function("state") { () -> [String: Any] in
      FPWatchBridge.shared.state()
    }

    // { profile, server, lang, headers?, token, entry, approvalSecret? }
    Function("pair") { (entry: [String: Any]) -> Bool in
      FPWatchBridge.shared.pair(entry)
    }

    Function("unpair") { (profile: String) -> Bool in
      FPWatchBridge.shared.unpair(profile)
    }

    // [{ id, name, color, colorDark, active, server, lang, headers? }]
    Function("setProfiles") { (profiles: [[String: Any]]) -> Bool in
      FPWatchBridge.shared.setProfiles(profiles)
    }

    // [{ id, title, page }] of a profile's encrypted tasks, decrypted on the phone.
    Function("setDecrypted") { (profile: String, items: [[String: Any]]) in
      FPWatchBridge.shared.setDecrypted(profile, items)
    }
  }
}
