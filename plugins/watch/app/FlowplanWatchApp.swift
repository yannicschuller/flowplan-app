import SwiftUI
import UserNotifications
import WatchKit

// Flowplan on the Apple Watch (flowplan#1471, README → Apple Watch): today's
// tasks, capture, timer and focus, today's events, chat and mentions,
// approvals, journal and habits, pinned quick actions – for each profile
// the iPhone connected (Settings → Widgets & Watch). The data comes through the
// iPhone while it is near, otherwise straight from the instance with the
// watch's own token (WatchModel.swift).

@main
struct FlowplanWatchApp: App {
  @WKApplicationDelegateAdaptor(FWAppDelegate.self) private var delegate
  @StateObject private var model = FWModel.shared
  @Environment(\.scenePhase) private var phase

  var body: some Scene {
    WindowGroup {
      FWRootView()
        .environmentObject(model)
    }
    .onChange(of: phase) { _, now in
      if now == .active { Task { await model.refresh() } }
    }
    .backgroundTask(.appRefresh(FWBackground.task)) {
      await FWModel.shared.refresh()
    }
  }
}

final class FWAppDelegate: NSObject, WKApplicationDelegate, UNUserNotificationCenterDelegate {
  func applicationDidFinishLaunching() {
    UNUserNotificationCenter.current().delegate = self
    Task { @MainActor in FWModel.shared.start() }
    FWBackground.schedule()
  }

  // The end of a focus phase taps the wrist also while the app is open.
  func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
    [.banner, .sound]
  }
}

/// Where a screen leads from the complications and Siri.
enum FWScreen: String, Hashable {
  case today, capture, time, agenda, chat, approvals, journal, quick, settings
}

struct FWRootView: View {
  @EnvironmentObject private var model: FWModel
  @State private var path: [FWScreen] = []

  var body: some View {
    NavigationStack(path: $path) {
      Group {
        if model.profiles.isEmpty || (model.link == .notPaired && model.snapshot == nil) {
          FWPairView()
        } else {
          FWHomeView()
        }
      }
      .navigationDestination(for: FWScreen.self) { screen in
        switch screen {
        case .today: FWTodayView()
        case .capture: FWCaptureView()
        case .time: FWTimeView()
        case .agenda: FWAgendaView()
        case .chat: FWChatView()
        case .approvals: FWApprovalsView()
        case .journal: FWJournalView()
        case .quick: FWQuickView()
        case .settings: FWSettingsView()
        }
      }
    }
    // Complications open the app at their screen (flowplanwatch://today …).
    .onOpenURL { url in
      guard url.scheme == "flowplanwatch", let screen = FWScreen(rawValue: url.host ?? "") else { return }
      path = [screen]
    }
  }
}

struct FWPairView: View {
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 8) {
        Image(systemName: "applewatch.and.arrow.forward")
          .font(.title2)
          .foregroundStyle(.tint)
        Text(L("Connect your watch"))
          .font(.headline)
        Text(L("On your iPhone, open Flowplan → Settings → Widgets & Watch and tap Connect next to a profile."))
          .font(.footnote)
          .foregroundStyle(.secondary)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .navigationTitle("Flowplan")
  }
}

struct FWHomeView: View {
  @EnvironmentObject private var model: FWModel

  var body: some View {
    let snapshot = model.snapshot
    List {
      if let notice = model.notice {
        Text(notice)
          .font(.footnote)
          .foregroundStyle(.orange)
          .onTapGesture { model.notice = nil }
      }
      FWLinkRow(screen: .today, title: L("Today"), icon: "checklist", count: snapshot?.countToday ?? 0)
      FWLinkRow(screen: .capture, title: L("Capture"), icon: "plus.circle", count: 0)
      FWLinkRow(screen: .time, title: L("Timer and focus"), icon: snapshot?.timer != nil || snapshot?.focus?.active == true ? "timer.circle.fill" : "timer", count: 0)
      FWLinkRow(screen: .agenda, title: L("Calendar"), icon: "calendar", count: snapshot?.agenda?.filter { $0.day == "today" }.count ?? 0)
      FWLinkRow(screen: .chat, title: L("Chat"), icon: "bubble.left.and.bubble.right", count: (snapshot?.chat?.unread ?? 0) + (snapshot?.mentions?.unread ?? 0))
      if !(snapshot?.approvals ?? []).isEmpty {
        FWLinkRow(screen: .approvals, title: L("Approvals"), icon: "checkmark.seal", count: snapshot?.approvals?.count ?? 0)
      }
      if snapshot?.journal != nil || !(snapshot?.habits ?? []).isEmpty {
        FWLinkRow(screen: .journal, title: L("Journal and habits"), icon: "book", count: 0)
      }
      if !(snapshot?.quick ?? []).isEmpty {
        FWLinkRow(screen: .quick, title: L("Quick actions"), icon: "bolt", count: 0)
      }
      FWLinkRow(screen: .settings, title: L("Settings"), icon: "gearshape", count: 0)
      FWStatusLine()
    }
    .navigationTitle(model.profiles.count > 1 ? (model.profile?.name ?? "Flowplan") : "Flowplan")
    .refreshable { await model.refresh() }
  }
}

struct FWLinkRow: View {
  let screen: FWScreen
  let title: String
  let icon: String
  let count: Int

  var body: some View {
    NavigationLink(value: screen) {
      Label(title, systemImage: icon).fwBadge(count)
    }
  }
}

extension View {
  /// List badges are not available on watchOS: the count trails the row.
  func fwBadge(_ count: Int) -> some View {
    HStack {
      self
      Spacer(minLength: 4)
      if count > 0 {
        Text("\(count)")
          .font(.footnote.monospacedDigit())
          .foregroundStyle(.secondary)
      }
    }
  }
}

/// Through the phone, straight, offline – and what still waits.
struct FWStatusLine: View {
  @EnvironmentObject private var model: FWModel

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(linkText)
      if let at = model.updatedAt {
        Text(String(format: L("Updated %@"), FWFormat.time(at)))
      }
      if model.pending > 0 {
        Text(String(format: L("%d changes waiting"), model.pending))
      }
    }
    .font(.footnote)
    .foregroundStyle(.secondary)
    .listRowBackground(Color.clear)
  }

  private var linkText: String {
    switch model.link {
    case .phone: return L("Through your iPhone")
    case .direct: return L("Connected directly")
    case .offline: return L("Offline: shows the last state")
    case .signedOut: return L("Signed out. Connect again on your iPhone.")
    case .notPaired: return L("Not connected")
    }
  }
}

/// "Open on iPhone": the page or record as Handoff to the iPhone app
/// (app.flowplan.page, as the iPad and Mac hand pages over). The iPhone
/// opens it, not a tap here: the second line says how.
struct FWOpenOnPhone: View {
  @EnvironmentObject private var model: FWModel
  let path: String?

  var body: some View {
    if let url = FWHandoff.url(path, server: model.profile?.server) {
      VStack(alignment: .leading, spacing: 2) {
        Label(L("Open on iPhone"), systemImage: "iphone")
        Text(L("Open the app switcher on your iPhone to continue."))
      }
      .font(.footnote)
      .foregroundStyle(.secondary)
      .userActivity(FWHandoff.pageType) { activity in
        activity.webpageURL = url
        activity.userInfo = ["url": url.absoluteString]
      }
    }
  }
}

enum FWHandoff {
  static let pageType = "app.flowplan.page"

  /// A path of the instance ("/#page=…") as a link of that instance only.
  static func url(_ path: String?, server: String?) -> URL? {
    guard let path, path.hasPrefix("/"), let server, let base = URL(string: server) else { return nil }
    return URL(string: path, relativeTo: base)?.absoluteURL
  }
}

extension View {
  /// Double Tap (watchOS 11) does the screen's main thing: tick off the
  /// next task, stop the timer, save the capture.
  @ViewBuilder
  func fwPrimaryAction(_ on: Bool = true) -> some View {
    if #available(watchOS 11.0, *), on {
      self.handGestureShortcut(.primaryAction)
    } else {
      self
    }
  }
}

struct FWSettingsView: View {
  @EnvironmentObject private var model: FWModel
  @State private var health = FWHealth.enabled
  @State private var confirmSignOut = false

  var body: some View {
    List {
      if model.profiles.count > 1 {
        Section(L("Profile")) {
          ForEach(model.profiles) { profile in
            Button {
              model.select(profile.id)
            } label: {
              HStack {
                Circle().fill(Color(fwHex: profile.color)).frame(width: 10, height: 10)
                Text(profile.name)
                Spacer()
                if profile.id == model.profileId { Image(systemName: "checkmark").accessibilityHidden(true) }
              }
            }
            .accessibilityAddTraits(profile.id == model.profileId ? .isSelected : [])
          }
        }
      }
      if FWHealth.available {
        Section {
          Toggle(L("Focus in Apple Health"), isOn: $health)
            .onChange(of: health) { _, on in
              if on {
                Task {
                  let allowed = await FWHealth.switchOn()
                  if !allowed { health = false }
                }
              } else {
                FWHealth.switchOff()
              }
            }
        } footer: {
          Text(L("Focus sessions are saved as Mindful Minutes. Flowplan only writes them and never reads your health data."))
        }
      }
      Section {
        Button(L("Sign out of this profile"), role: .destructive) { confirmSignOut = true }
      } footer: {
        Text(L("The watch forgets this profile's token. Connect it again in Flowplan on your iPhone."))
      }
    }
    .navigationTitle(L("Settings"))
    .confirmationDialog(L("Sign out of this profile"), isPresented: $confirmSignOut) {
      Button(L("Sign out"), role: .destructive) { Task { await model.signOut() } }
    }
  }
}

extension Color {
  /// "#rrggbb" (the profile's colour dot); anything else is the accent.
  init(fwHex hex: String) {
    let clean = hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
    guard clean.count == 6, let value = UInt32(clean, radix: 16) else {
      self = .accentColor
      return
    }
    self = Color(red: Double((value >> 16) & 0xff) / 255, green: Double((value >> 8) & 0xff) / 255, blue: Double(value & 0xff) / 255)
  }
}
