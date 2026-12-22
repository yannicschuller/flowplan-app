import SwiftUI

// The App Store screenshots of the watch app: the shipped screens
// (plugins/watch/app) with the sample content from content.mjs, handed over
// in the environment. build.sh puts this view in FWRootView's place.
struct ShotRootView: View {
  @EnvironmentObject private var model: FWModel
  @State private var ready = false
  private let env = ProcessInfo.processInfo.environment

  var body: some View {
    NavigationStack {
      if ready { screen } else { Color.clear }
    }
    .task {
      let profile = FWProfile(id: "store", name: "Flowplan", color: "#4146e6", colorDark: "#8b8ff5", active: true, server: "https://app.flowplan.org", lang: "en")
      FWCache.saveProfiles([profile])
      if let data = env["SHOT_SNAPSHOT"]?.data(using: .utf8), FWSnapshot.decode(data) != nil {
        FWCache.save(data, etag: nil, profile: profile.id)
      } else {
        print("SHOT: no readable snapshot")
      }
      model.reload()
      ready = true
    }
  }

  @ViewBuilder private var screen: some View {
    switch env["SHOT_SCREEN"] {
    case "today": FWTodayView()
    case "time": FWTimeView()
    case "agenda": FWAgendaView()
    case "chat": FWChatView()
    default: FWHomeView()
    }
  }
}
