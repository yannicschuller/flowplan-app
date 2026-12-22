import ExpoModulesCore
import UIKit
import WebKit
import WidgetKit

/// What the Flowplan app needs from iOS beyond Expo's modules:
/// - the address a managed installation suggests (MDM "Managed App
///   Configuration", key "server");
/// - Apple Pencil double-tap and squeeze, with the action chosen in the
///   iPad's settings (Settings → Apple Pencil), for the whiteboard and the
///   image markup of the page;
/// - the swipe from the left edge for "back" (the web view's own gesture
///   walks its history, which is not what back means in Flowplan): a chevron
///   follows the finger, and the app asks the page what back is; the Apple
///   Pencil never swipes back (it draws).
/// - the sessions of the configurable widgets (WidgetShared.swift): the
///   widget extension reads instance, device token, profile and language
///   from the App Group's keychain – the active profile's and each
///   profile's own – and asks the instances itself; WidgetKit's push token
///   for the widgets (iOS 26);
/// - links that App Shortcuts and Siri hand to the app ("Voice memo",
///   "Start focus"), and donations of those shortcuts;
/// - the certificate an HTTPS instance presents, for the dialog when iOS
///   does not trust it (FlowplanCertificates.swift).
/// - "Stop" in the timer's Live Activity, answered in Swift
///   (FlowplanTimerStop.swift), and its outcome for a running app.
/// Sharing and the timer notification are Android's (iOS has the Live
/// Activity from expo-widgets instead).
public class FlowplanNativeModule: Module {
  private var pencil: PencilObserver?
  private var edgeSwipe: EdgeSwipeObserver?
  private var linkObserver: NSObjectProtocol?
  private var timerObserver: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("FlowplanNative")

    Events("onShare", "onPencil", "onEdgeSwipe", "onAppLink", "onTimerStop")

    OnCreate {
      // App Intents that open the app (FlowplanAppIntents.swift) leave
      // their link here; a running app gets it at once.
      self.linkObserver = NotificationCenter.default.addObserver(forName: Notification.Name("FlowplanAppLink"), object: nil, queue: .main) { [weak self] _ in
        if let link = Self.takePendingLink() {
          self?.sendEvent("onAppLink", ["url": link])
        }
      }
      // "Stop" in the timer's Live Activity (normally already from the launch,
      // FlowplanNativeAppDelegate); the app follows what Swift did.
      FPTimerStop.observe()
      self.timerObserver = NotificationCenter.default.addObserver(forName: FPTimerStop.done, object: nil, queue: .main) { [weak self] note in
        let ok: Bool = (note.userInfo?["ok"] as? Bool) ?? false
        self?.sendEvent("onTimerStop", ["ok": ok])
      }
    }

    // The notification's texts when "Stop" in the timer's Live Activity did
    // not work, in the app's language: { title, body }.
    Function("setTimerStopTexts") { (texts: [String: String]) in
      FPTimerStop.setTexts(texts)
    }

    // Instance, device token (nil: signed out – the widgets ask to sign in
    // and keep their settings), profile, language and clock (hours24, the
    // person's time format; flowplan#1276) for the widgets.
    // Another profile: the previous one's answers go. Called on every start,
    // foreground and summary: compares with the keychain and writes (and
    // reloads the widgets) only when something is missing or different.
    // Answers "written", "recovered", "cleared", "unchanged" or "failed".
    Function("setWidgetSession") { (session: [String: Any]?) -> String in
      Self.handOver(session)
    }

    // Every profile with its own session, for widgets set to a profile
    // (their "Profile" setting lists the names; each instance only ever gets
    // its own token). "written", "unchanged" or "failed".
    Function("setWidgetProfiles") { (profiles: [[String: Any]]) -> String in
      FPProfiles.save(profiles)
    }

    // iOS 26: WidgetKit's push token for the app's widgets, as hex – from
    // WidgetCenter, or as the extension's push handler last got it. nil
    // before iOS 26 or before WidgetKit made one (no widget on a screen).
    AsyncFunction("widgetPushToken") { () async -> String? in
      if #available(iOS 26.0, *) {
        if let info = await WidgetCenter.shared.currentPushInfo {
          let hex: String = info.token.map { String(format: "%02x", $0) }.joined()
          return hex
        }
      }
      return FPWidgetPush.token
    }

    // The instances' accents as the widgets' answers last said (profile →
    // "#rrggbb"): the default of a profile's colour dot.
    Function("widgetAccents") { () -> [String: String] in
      var out: [String: String] = [:]
      for profile in FPProfiles.all() {
        if let accent = FPShared.defaults?.string(forKey: FPStore.accentKey(profile.id)) { out[profile.id] = accent }
      }
      return out
    }

    // After a change in the page or the app: widgets and controls ask again.
    Function("reloadWidgets") {
      Self.reloadWidgets()
    }

    // The last action of a widget's button that went wrong (the app's
    // settings show it); nil when none did.
    Function("widgetActionError") { () -> [String: Any]? in
      guard let error = FPActions.lastError() else { return nil }
      let entry: [String: Any] = ["action": error.action, "status": error.status, "message": error.message, "at": error.at.timeIntervalSince1970 * 1000]
      return entry
    }

    Function("consumePendingLink") { () -> String? in
      Self.takePendingLink()
    }

    // The offline copies' files (FlowplanOfflineFiles.swift; used by
    // src/offline/native.ts). Paths are relative to the copies' folder,
    // bodies base64; a missing file reads as nil.
    AsyncFunction("offlineRead") { (path: String, promise: Promise) in
      FlowplanOfflineFiles.run({ promise.resolve($0) }, { promise.reject("ERR_OFFLINE_FILES", $0) }) {
        guard let data = try FlowplanOfflineFiles.read(path) else { return nil }
        return data.base64EncodedString()
      }
    }

    AsyncFunction("offlineWrite") { (path: String, base64: String, promise: Promise) in
      FlowplanOfflineFiles.run({ _ in promise.resolve(nil) }, { promise.reject("ERR_OFFLINE_FILES", $0) }) {
        guard let data = Data(base64Encoded: base64) else { throw FlowplanOfflineFiles.Failure.invalidData }
        try FlowplanOfflineFiles.write(path, data)
        return nil
      }
    }

    AsyncFunction("offlineReadText") { (path: String, promise: Promise) in
      FlowplanOfflineFiles.run({ promise.resolve($0) }, { promise.reject("ERR_OFFLINE_FILES", $0) }) {
        guard let data = try FlowplanOfflineFiles.read(path) else { return nil }
        return String(data: data, encoding: .utf8)
      }
    }

    AsyncFunction("offlineWriteText") { (path: String, text: String, promise: Promise) in
      FlowplanOfflineFiles.run({ _ in promise.resolve(nil) }, { promise.reject("ERR_OFFLINE_FILES", $0) }) {
        try FlowplanOfflineFiles.write(path, Data(text.utf8))
        return nil
      }
    }

    AsyncFunction("offlineRemove") { (path: String, promise: Promise) in
      FlowplanOfflineFiles.run({ _ in promise.resolve(nil) }, { promise.reject("ERR_OFFLINE_FILES", $0) }) {
        try FlowplanOfflineFiles.remove(path)
        return nil
      }
    }

    AsyncFunction("offlineList") { (path: String, promise: Promise) in
      FlowplanOfflineFiles.run({ promise.resolve($0) }, { promise.reject("ERR_OFFLINE_FILES", $0) }) {
        return try FlowplanOfflineFiles.list(path)
      }
    }

    AsyncFunction("offlineAvailable") { (promise: Promise) in
      FlowplanOfflineFiles.run({ promise.resolve($0) }, { promise.reject("ERR_OFFLINE_FILES", $0) }) {
        return FlowplanOfflineFiles.available()
      }
    }

    // Siri suggestions: "note", "voice", "timer", "focus", "today".
    // The certificate an HTTPS instance presents – { chain, trusted } or nil
    // (FlowplanCertificates.swift; src/certs/review.ts shows it).
    AsyncFunction("inspectCertificate") { (origin: String, promise: Promise) in
      FlowplanCertificateInspector.inspect(origin) { promise.resolve($0) }
    }

    // A profile removed while another one is active (#651): the web view's
    // cookies of its instance go – WebKit's store and the shared one that
    // react-native-webview copies into it (sharedCookiesEnabled). Only
    // cookies of exactly its host: a domain cookie may be another
    // instance's. Answers true once they are gone.
    AsyncFunction("forgetWebSession") { (origin: String, promise: Promise) in
      guard let host = URL(string: origin)?.host?.lowercased(), !host.isEmpty else {
        promise.resolve(false)
        return
      }
      let ofHost: (HTTPCookie) -> Bool = { cookie in
        let domain = cookie.domain.lowercased()
        return domain == host || domain == "." + host
      }
      let shared = HTTPCookieStorage.shared
      for cookie in (shared.cookies ?? []) where ofHost(cookie) { shared.deleteCookie(cookie) }
      DispatchQueue.main.async {
        let store = WKWebsiteDataStore.default().httpCookieStore
        store.getAllCookies { cookies in
          let gone = cookies.filter(ofHost)
          let group = DispatchGroup()
          for cookie in gone {
            group.enter()
            store.delete(cookie) { group.leave() }
          }
          group.notify(queue: .main) { promise.resolve(true) }
        }
      }
    }

    Function("donateShortcut") { (name: String) in
      guard let type = NSClassFromString("FlowplanIntentDonor") as? NSObject.Type else { return }
      _ = type.init().perform(NSSelectorFromString("donate:"), with: name)
    }

    Function("getManagedServer") { () -> String? in
      let managed = UserDefaults.standard.dictionary(forKey: "com.apple.configuration.managed")
      let value = (managed?["server"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
      return value?.isEmpty == false ? value : nil
    }

    // Where this build came from (src/ios-update.ts): "appStore" (an App
    // Store receipt), "sandbox" (TestFlight, a development build) or "none".
    // Only App Store installs look for a newer store version: a tester is
    // not told to "update" to an older one.
    Function("installSource") { () -> String in
      guard let receipt = Bundle.main.appStoreReceiptURL else { return "none" }
      switch receipt.lastPathComponent {
      case "receipt": return "appStore"
      case "sandboxReceipt": return "sandbox"
      default: return "none"
      }
    }

    Function("consumeSharedText") { () -> [String: String]? in
      nil
    }

    Function("showTimer") { (_: [String: Any]) in
    }

    Function("hideTimer") {
    }

    // Listens to the Apple Pencil once the app's window is there.
    Function("startPencil") {
      Task { @MainActor [weak self] in
        guard let self = self, self.pencil == nil else { return }
        let observer = PencilObserver { [weak self] payload in
          self?.sendEvent("onPencil", payload)
        }
        if observer.attach() {
          self.pencil = observer
        }
      }
    }

    // The edge swipe is on while the window on the instance is in front
    // and the page has a step back.
    Function("setEdgeSwipe") { (enabled: Bool) in
      Task { @MainActor [weak self] in
        guard let self = self else { return }
        if self.edgeSwipe == nil {
          let observer = EdgeSwipeObserver { [weak self] in
            self?.sendEvent("onEdgeSwipe", [:])
          }
          guard observer.attach() else { return }
          self.edgeSwipe = observer
        }
        self.edgeSwipe?.enabled = enabled
      }
    }

    // A finger holds a block handle at the left edge (flowplan#1315): the
    // swipe leaves it to the page until the page says it let go.
    Function("setEdgeSwipeHold") { (held: Bool) in
      Task { @MainActor [weak self] in
        self?.edgeSwipe?.held = held
      }
    }

    // The chevron follows the app's motion (src/motion.ts).
    Function("setEdgeSwipeMotion") { (motion: String) in
      Task { @MainActor in
        EdgeSwipeObserver.motion = ["reduced", "off"].contains(motion) ? motion : "normal"
      }
    }

    OnDestroy {
      if let linkObserver = self.linkObserver {
        NotificationCenter.default.removeObserver(linkObserver)
      }
      if let timerObserver = self.timerObserver {
        NotificationCenter.default.removeObserver(timerObserver)
      }
      let observer = self.pencil
      let edge = self.edgeSwipe
      Task { @MainActor in
        observer?.detach()
        edge?.detach()
      }
    }
  }
}

extension FlowplanNativeModule {
  static func handOver(_ session: [String: Any]?) -> String {
    let previous: FPSession? = FPKeychain.load()
    guard let session = session,
          let server = session["server"] as? String,
          let profile = session["profile"] as? String else {
      guard let previous = previous else { return "unchanged" }
      FPStore.clear(profile: previous.profile)
      let removed: Bool = FPKeychain.save(nil)
      reloadWidgets()
      return removed ? "cleared" : "failed"
    }
    let token: String? = session["token"] as? String
    let lang: String = (session["lang"] as? String) ?? "en"
    let next = FPSession(server: server, token: token, profile: profile, lang: lang, headers: FPHeaders.clean(session["headers"]), hours24: session["hours24"] as? Bool)
    // The app hands over the token it uses: a refusal the extension noted
    // for it (a 401 that raced a renewal) no longer counts.
    let refused: Bool = token != nil && FPStore.signedOut(next)
    if previous == next {
      if !refused { return "unchanged" }
      FPStore.signedIn(next)
      reloadWidgets()
      return "recovered"
    }
    // Signed out: that profile's answers go. Another profile became active:
    // the previous one's stay – widgets set to it go on showing it with its
    // own session (FPProfiles).
    if let previous = previous {
      let sameProfile: Bool = previous.profile == next.profile && previous.server == next.server
      if sameProfile && next.token == nil {
        FPStore.clear(profile: previous.profile)
      }
      if previous.server != next.server && previous.profile == next.profile {
        FPStore.clear(profile: previous.profile)
      }
    }
    guard FPKeychain.save(next) else { return "failed" }
    if token != nil { FPStore.signedIn(next) }
    reloadWidgets()
    return "written"
  }

  static func reloadWidgets() {
    FPWidgets.reloadAll()
    if #available(iOS 18.0, *) {
      ControlCenter.shared.reloadAllControls()
    }
  }

  static func takePendingLink() -> String? {
    guard let defaults = FPShared.defaults, let link = defaults.string(forKey: "flowplan.pendingLink") else { return nil }
    defaults.removeObject(forKey: "flowplan.pendingLink")
    // Only the app's own links, fresh ones.
    let at = defaults.double(forKey: "flowplan.pendingLinkAt")
    guard link.hasPrefix("flowplan://"), Date().timeIntervalSince1970 - at < 120 else { return nil }
    return link
  }
}

/// Double-tap (Apple Pencil 2nd generation, Pro) and squeeze (Pro) on the
/// app's window.
@MainActor
final class PencilObserver: NSObject, UIPencilInteractionDelegate {
  private let send: ([String: Any?]) -> Void
  private var interaction: UIPencilInteraction?
  private weak var host: UIView?

  init(send: @escaping ([String: Any?]) -> Void) {
    self.send = send
  }

  func attach() -> Bool {
    guard UIDevice.current.userInterfaceIdiom == .pad else { return false }
    let windows = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap { $0.windows }
    guard let window = windows.first(where: { $0.isKeyWindow }) ?? windows.first else { return false }
    let interaction = UIPencilInteraction()
    interaction.delegate = self
    window.addInteraction(interaction)
    self.interaction = interaction
    host = window
    return true
  }

  func detach() {
    if let interaction = interaction {
      host?.removeInteraction(interaction)
    }
    interaction = nil
  }

  @available(iOS 17.5, *)
  func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveTap tap: UIPencilInteraction.Tap) {
    send(["gesture": "tap", "preferred": Self.name(UIPencilInteraction.preferredTapAction)])
  }

  @available(iOS 17.5, *)
  func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveSqueeze squeeze: UIPencilInteraction.Squeeze) {
    // Once per squeeze, when it ends.
    guard squeeze.phase == .ended else { return }
    send(["gesture": "squeeze", "preferred": Self.name(UIPencilInteraction.preferredSqueezeAction)])
  }

  // Before iOS 17.5 only the double-tap exists.
  func pencilInteractionDidTap(_ interaction: UIPencilInteraction) {
    if #available(iOS 17.5, *) { return }
    send(["gesture": "tap", "preferred": Self.name(UIPencilInteraction.preferredTapAction)])
  }

  private static func name(_ action: UIPencilPreferredAction) -> String {
    if action == .switchEraser { return "switchEraser" }
    if action == .switchPrevious { return "switchPrevious" }
    if action == .showColorPalette { return "showColorPalette" }
    if action == .showInkAttributes { return "showInkAttributes" }
    if #available(iOS 17.5, *), action == .showContextualPalette { return "showContextualPalette" }
    // "Ignore" and system shortcuts: nothing for the page to do.
    return "ignore"
  }
}

/// Swipe from the left edge of the window: a round chevron comes in with the
/// finger; past the threshold (or with a quick flick) it fires "back".
/// The web view's own gestures wait until this one has failed, which an
/// edge swipe does at once when the touch does not begin at the edge.
@MainActor
final class EdgeSwipeObserver: NSObject, UIGestureRecognizerDelegate {
  private let fire: () -> Void
  private var recognizer: UIScreenEdgePanGestureRecognizer?
  private weak var host: UIWindow?
  private var indicator: UIView?
  private var armed = false
  private let threshold: CGFloat = 72
  private let size: CGFloat = 40
  // "normal", "reduced" (fades only) or "off" (nothing animates).
  static var motion = "normal"

  var enabled = false {
    didSet { recognizer?.isEnabled = enabled }
  }

  // The page holds the finger (flowplan#1315: a block handle at the left
  // edge, held to drag its block): the swipe does not begin meanwhile. The
  // page lets go on the finger's release; should that never arrive (the
  // page reloaded mid-drag), the hold ends by itself after a while.
  private static let holdLimit: TimeInterval = 20
  private var heldSince: Date?
  var held: Bool {
    get {
      guard let since = heldSince else { return false }
      return Date().timeIntervalSince(since) < Self.holdLimit
    }
    set { heldSince = newValue ? Date() : nil }
  }

  init(fire: @escaping () -> Void) {
    self.fire = fire
  }

  func attach() -> Bool {
    let windows = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap { $0.windows }
    guard let window = windows.first(where: { $0.isKeyWindow }) ?? windows.first else { return false }
    let recognizer = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(pan(_:)))
    recognizer.edges = .left
    recognizer.delegate = self
    recognizer.isEnabled = enabled
    window.addGestureRecognizer(recognizer)
    self.recognizer = recognizer
    host = window
    return true
  }

  func detach() {
    if let recognizer = recognizer {
      host?.removeGestureRecognizer(recognizer)
    }
    recognizer = nil
    indicator?.removeFromSuperview()
    indicator = nil
  }

  // Fingers only (flowplan#548): the Apple Pencil draws. A pencil stroke
  // that starts at the left edge would otherwise go "back" and, as the
  // recognizer cancels the touches it takes, cut the stroke in the page.
  // A touch it never receives also leaves the web view's gestures nothing
  // to wait for.
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    touch.type != .pencil
  }

  // Only over the web view: the app's own screens (settings, setup) keep
  // their gestures. Not while the page holds the finger (held).
  func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
    // A block handle held at the edge drags its block, it does not go back.
    if held { return false }
    guard let window = host else { return false }
    let point = gestureRecognizer.location(in: window)
    var view = window.hitTest(point, with: nil)
    while let current = view {
      if current is WKWebView { return true }
      view = current.superview
    }
    return false
  }

  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
    var view = other.view
    while let current = view {
      if current is WKWebView { return true }
      view = current.superview
    }
    return false
  }

  @objc private func pan(_ recognizer: UIScreenEdgePanGestureRecognizer) {
    guard let window = host else { return }
    let distance = max(0, recognizer.translation(in: window).x)
    let y = recognizer.location(in: window).y
    switch recognizer.state {
    case .began:
      armed = false
      show(in: window, y: y)
      move(distance: distance, y: y)
    case .changed:
      move(distance: distance, y: y)
      let past = distance >= threshold
      if past != armed {
        armed = past
        if past { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
        let motion = EdgeSwipeObserver.motion
        let change = {
          if motion == "normal" { self.indicator?.transform = past ? CGAffineTransform(scaleX: 1.12, y: 1.12) : .identity }
          self.indicator?.alpha = past ? 1 : 0.85
        }
        if motion == "off" { change() } else { UIView.animate(withDuration: 0.12, animations: change) }
      }
    case .ended:
      let flick = recognizer.velocity(in: window).x > 700 && distance > 24
      hide()
      if armed || flick { fire() }
      armed = false
    default:
      hide()
      armed = false
    }
  }

  private func show(in window: UIWindow, y: CGFloat) {
    indicator?.removeFromSuperview()
    let view = UIView(frame: CGRect(x: -size, y: y - size / 2, width: size, height: size))
    view.backgroundColor = UIColor.secondarySystemBackground.withAlphaComponent(0.96)
    view.layer.cornerRadius = size / 2
    view.layer.shadowColor = UIColor.black.cgColor
    view.layer.shadowOpacity = 0.18
    view.layer.shadowRadius = 6
    view.layer.shadowOffset = CGSize(width: 0, height: 2)
    view.isUserInteractionEnabled = false
    view.alpha = 0.85
    let chevron = UIImageView(image: UIImage(systemName: "chevron.left", withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold)))
    chevron.tintColor = UIColor.label
    chevron.contentMode = .center
    chevron.frame = view.bounds
    view.addSubview(chevron)
    window.addSubview(view)
    indicator = view
  }

  private func move(distance: CGFloat, y: CGFloat) {
    // Follows the finger, slower past the threshold (rubber band).
    let travel = distance < threshold ? distance : threshold + (distance - threshold) * 0.25
    indicator?.center = CGPoint(x: -size / 2 + min(travel, threshold + 24) * 0.9 + 8, y: y)
  }

  private func hide() {
    guard let view = indicator else { return }
    indicator = nil
    let motion = EdgeSwipeObserver.motion
    if motion == "off" {
      view.removeFromSuperview()
      return
    }
    UIView.animate(withDuration: motion == "normal" ? 0.18 : 0.12, animations: {
      view.alpha = 0
      if motion == "normal" { view.center.x = -self.size / 2 }
    }, completion: { _ in view.removeFromSuperview() })
  }
}
