import SwiftUI
import UIKit
import WidgetKit

// Draws every widget of the suite (plugins/widget-suite/ios) with the sample
// content of Fixtures.swift into PNGs: each family at its point size on an
// iPhone 15 Pro (the iPad's for systemExtraLarge), at scale 3, light and dark,
// and the medium size once more in a second instance's colour. The widget
// views are the shipped ones (compiled in by build.sh); only what WidgetKit
// does around them – the rounded container, its background and margins, the
// lock screen's wallpaper and its monochrome look – is drawn here. Runs as a
// tiny app in the iOS simulator (.github/workflows/widget-screenshots.yml,
// run.sh): each widget is hosted in the app's window and drawn with
// drawHierarchy (ImageRenderer cannot draw UIKit-backed views such as
// ProgressView). Writes <case>--<family>-<light|dark|lock>[-instance].png and
// shots.json (last) into Documents/shots.

struct FPShotFamily {
  let family: WidgetFamily
  let name: String
  let size: CGSize
  // WidgetKit's default content margins on the home screen; the lock
  // screen's widgets have none.
  let margin: CGFloat
  let radius: CGFloat
}

enum FPShotSizes {
  static func of(_ family: WidgetFamily) -> FPShotFamily {
    switch family {
    case .systemSmall: return FPShotFamily(family: family, name: "small", size: CGSize(width: 158, height: 158), margin: 16, radius: 22)
    case .systemMedium: return FPShotFamily(family: family, name: "medium", size: CGSize(width: 338, height: 158), margin: 16, radius: 22)
    case .systemLarge: return FPShotFamily(family: family, name: "large", size: CGSize(width: 338, height: 354), margin: 16, radius: 22)
    // iPad Pro 12.9" (the only devices with the widest size).
    case .systemExtraLarge: return FPShotFamily(family: family, name: "xl", size: CGSize(width: 795, height: 378.5), margin: 16, radius: 22)
    case .accessoryCircular: return FPShotFamily(family: family, name: "circular", size: CGSize(width: 76, height: 76), margin: 0, radius: 38)
    case .accessoryRectangular: return FPShotFamily(family: family, name: "rectangular", size: CGSize(width: 172, height: 76), margin: 0, radius: 0)
    case .accessoryInline: return FPShotFamily(family: family, name: "inline", size: CGSize(width: 257, height: 26), margin: 0, radius: 0)
    default: return FPShotFamily(family: family, name: "other", size: CGSize(width: 158, height: 158), margin: 16, radius: 22)
    }
  }
}

/// The widget as the home or lock screen shows it, on a quiet backdrop so its
/// corners are visible.
struct FPShotFrame: View {
  let entry: FPEntry
  let spec: FPShotFamily
  let dark: Bool

  private var lock: Bool { spec.family.isAccessory }
  private var backdrop: some View {
    Group {
      if lock {
        LinearGradient(colors: [Color(red: 0.13, green: 0.16, blue: 0.30), Color(red: 0.32, green: 0.18, blue: 0.36)], startPoint: .topLeading, endPoint: .bottomTrailing)
      } else if dark {
        Color(red: 0.05, green: 0.05, blue: 0.07)
      } else {
        Color(red: 0.88, green: 0.89, blue: 0.92)
      }
    }
  }

  var body: some View {
    let widget = FPSuiteView(entry: entry)
      .padding(spec.margin)
      .frame(width: spec.size.width, height: spec.size.height)
      .background(lock ? AnyShapeStyle(Color.clear) : AnyShapeStyle(FPStyle.background))
      // AccessoryWidgetBackground draws nothing outside WidgetKit: the
      // circle the lock screen puts behind circular widgets.
      .background(spec.family == .accessoryCircular ? Color.white.opacity(0.16) : Color.clear)
      .clipShape(RoundedRectangle(cornerRadius: spec.radius, style: .continuous))
    return widget
      // The lock screen draws its widgets monochrome (vibrant).
      .saturation(lock ? 0 : 1)
      .padding(lock ? 10 : 14)
      .background(backdrop)
      // In a widget, links draw their content as it is (not in the tint).
      .tint(Color.primary)
      .environment(\.fpWidgetFamilyOverride, spec.family)
      // The lock screen is drawn light on the wallpaper (vibrant), like dark.
      .environment(\.colorScheme, lock || dark ? .dark : .light)
      .environment(\.locale, Locale(identifier: "de_DE"))
  }
}

struct FPShotJob {
  let name: String
  let meta: [String: Any]
  let view: FPShotFrame
  let dark: Bool
  var size: CGSize {
    let pad: CGFloat = view.spec.family.isAccessory ? 10 : 14
    return CGSize(width: view.spec.size.width + 2 * pad, height: view.spec.size.height + 2 * pad)
  }
}

@MainActor
final class FPShotRunner {
  let window: UIWindow
  var jobs: [FPShotJob] = []
  var index: [[String: Any]] = []
  var failed: [String] = []
  let out: URL

  init(window: UIWindow) {
    self.window = window
    let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    out = documents.appendingPathComponent("shots", isDirectory: true)
    try? FileManager.default.removeItem(at: out)
    try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
    for shot in FPFixtures.cases {
      let base = FPFixtures.entry(shot)
      for family in shot.families {
        let spec = FPShotSizes.of(family)
        var variants: [(String, Bool, FPEntry)] = [("light", false, base), ("dark", true, base)]
        if family == .systemMedium && shot.state == .data {
          var second = base
          second.palette = FPFixtures.secondPalette
          second.badge = FPFixtures.secondBadge
          variants.append(("light-instance", false, second))
          variants.append(("dark-instance", true, second))
        }
        for (variant, dark, entry) in variants {
          // The lock screen has one look: drawn once.
          if family.isAccessory && dark { continue }
          let shown = family.isAccessory ? "lock" : variant
          let name = "\(shot.id)--\(spec.name)-\(shown).png"
          jobs.append(FPShotJob(name: name, meta: ["file": name, "case": shot.id, "kind": shot.kind, "family": spec.name, "variant": shown],
                                view: FPShotFrame(entry: entry, spec: spec, dark: dark), dark: dark || family.isAccessory))
        }
      }
    }
  }

  func next() {
    guard !jobs.isEmpty else { return finish() }
    let job = jobs.removeFirst()
    let host = UIHostingController(rootView: job.view)
    host.overrideUserInterfaceStyle = job.dark ? .dark : .light
    host.view.backgroundColor = .clear
    // Drawn at the window's corner: without the status bar's safe area.
    host.safeAreaRegions = []
    host.view.frame = CGRect(origin: .zero, size: job.size)
    window.rootViewController?.addChild(host)
    window.rootViewController?.view.addSubview(host.view)
    host.didMove(toParent: window.rootViewController)
    host.view.layoutIfNeeded()
    // One turn for SwiftUI to draw (charts, hosted UIKit views).
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
      let format = UIGraphicsImageRendererFormat()
      format.scale = 3
      format.opaque = true
      let image = UIGraphicsImageRenderer(size: job.size, format: format).image { _ in
        _ = host.view.drawHierarchy(in: host.view.bounds, afterScreenUpdates: true)
      }
      if let png = image.pngData(), (try? png.write(to: self.out.appendingPathComponent(job.name))) != nil {
        self.index.append(job.meta)
      } else {
        self.failed.append(job.name)
      }
      host.willMove(toParent: nil)
      host.view.removeFromSuperview()
      host.removeFromParent()
      self.next()
    }
  }

  func finish() {
    let meta: [String: Any] = ["files": index, "failed": failed, "language": Locale.preferredLanguages.first ?? ""]
    if let json = try? JSONSerialization.data(withJSONObject: meta, options: [.prettyPrinted, .sortedKeys]) {
      try? json.write(to: out.appendingPathComponent("shots.json"))
    }
    print("rendered \(index.count) images, \(failed.count) failed, language \(Locale.preferredLanguages.first ?? "?"), L(Tasks) = \(L("Tasks"))")
    exit(0)
  }
}

final class FPShotSceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  var runner: FPShotRunner?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene else { return }
    let window = UIWindow(windowScene: scene)
    window.rootViewController = UIViewController()
    window.makeKeyAndVisible()
    self.window = window
    MainActor.assumeIsolated {
      let runner = FPShotRunner(window: window)
      self.runner = runner
      DispatchQueue.main.async { runner.next() }
    }
  }
}

final class FPShotAppDelegate: UIResponder, UIApplicationDelegate {
  func application(_ application: UIApplication, configurationForConnecting session: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
    let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
    configuration.delegateClass = FPShotSceneDelegate.self
    return configuration
  }
}

UIApplicationMain(CommandLine.argc, CommandLine.unsafeArgv, nil, NSStringFromClass(FPShotAppDelegate.self))
