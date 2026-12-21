import SwiftUI

// Today's and tomorrow's events; a video call's link goes to the iPhone
// (Handoff in the iPhone's app switcher), the event's page too.

struct FWAgendaView: View {
  @EnvironmentObject private var model: FWModel

  var body: some View {
    let events = model.snapshot?.agenda ?? []
    List {
      if events.isEmpty {
        Text(L("No events today or tomorrow."))
          .foregroundStyle(.secondary)
      }
      day(L("Today"), events.filter { $0.day == "today" })
      day(L("Tomorrow"), events.filter { $0.day == "tomorrow" })
    }
    .navigationTitle(L("Calendar"))
  }

  @ViewBuilder
  private func day(_ title: String, _ events: [FWEvent]) -> some View {
    if !events.isEmpty {
      Section(title) {
        ForEach(events) { event in
          NavigationLink {
            FWEventDetail(event: event)
          } label: {
            FWEventRow(event: event)
          }
        }
      }
    }
  }
}

struct FWEventRow: View {
  let event: FWEvent

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(event.title ?? "")
        .lineLimit(2)
      Text(FWEventRow.when(event))
        .font(.footnote)
        .foregroundStyle(.secondary)
      if event.joinUrl != nil {
        Label(L("Video call"), systemImage: "video")
          .font(.footnote)
          .foregroundStyle(.tint)
      }
    }
  }

  static func when(_ event: FWEvent) -> String {
    if event.allDay == true { return L("All day") }
    guard let start = event.startDate else { return "" }
    guard let end = event.endDate else { return FWFormat.time(start) }
    return FWFormat.time(start) + "–" + FWFormat.time(end)
  }
}

struct FWEventDetail: View {
  let event: FWEvent

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 8) {
        Text(event.title ?? "").font(.headline)
        Text(FWEventRow.when(event)).foregroundStyle(.secondary)
        if let location = event.location, !location.isEmpty {
          Label(location, systemImage: "mappin").font(.footnote)
        }
        if let calendar = event.calendar, !calendar.isEmpty {
          Text(calendar).font(.footnote).foregroundStyle(.secondary)
        }
        if let join = event.joinUrl.flatMap({ URL(string: $0) }), join.scheme == "https" {
          // The call opens on the iPhone (or Mac): Handoff of the link.
          Label(L("Join on iPhone"), systemImage: "video")
            .foregroundStyle(.tint)
            .userActivity(NSUserActivityTypeBrowsingWeb) { activity in
              activity.webpageURL = join
            }
          Text(L("Open the app switcher on your iPhone to join."))
            .font(.footnote)
            .foregroundStyle(.secondary)
        } else {
          FWOpenOnPhone(path: event.url)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}
