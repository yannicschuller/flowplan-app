import SwiftUI

// The time-tracking timer (start one of the last ones again, stop) and
// focus sessions (25, 50 or 15 minutes, with a break; the wrist taps at the
// end of each phase). Double Tap stops what runs.

struct FWTimeView: View {
  @EnvironmentObject private var model: FWModel

  var body: some View {
    let timer = model.snapshot?.timer
    let focus = model.snapshot?.focus.flatMap { $0.active ? $0 : nil }
    List {
      Section(L("Timer")) {
        if let timer, let start = timer.startDate {
          VStack(alignment: .leading, spacing: 2) {
            Text(start, style: .timer)
              .font(.title2.monospacedDigit())
            Text([timer.title ?? "", timer.database ?? ""].filter { !$0.isEmpty }.joined(separator: " · "))
              .font(.footnote)
              .foregroundStyle(.secondary)
              .lineLimit(2)
          }
          Button(role: .destructive) {
            model.stopTimer()
          } label: {
            Label(L("Stop timer"), systemImage: "stop.circle.fill")
          }
          .fwPrimaryAction(focus == nil)
        } else {
          let recent = model.snapshot?.recentTimers ?? []
          if recent.isEmpty {
            Text(L("Start a timer in Flowplan once; it shows up here."))
              .font(.footnote)
              .foregroundStyle(.secondary)
          }
          ForEach(recent) { item in
            Button {
              model.startTimer(item)
            } label: {
              VStack(alignment: .leading) {
                Label(item.title ?? L("Timer"), systemImage: "play.circle")
                if let database = item.database, !database.isEmpty {
                  Text(database).font(.footnote).foregroundStyle(.secondary)
                }
              }
            }
          }
        }
      }
      Section(L("Focus")) {
        if let focus, let ends = focus.endsAt, ends > Date() {
          VStack(alignment: .leading, spacing: 2) {
            Text(focus.isBreak ? L("Break") : L("Focus"))
              .font(.footnote)
              .foregroundStyle(.secondary)
            Text(timerInterval: Date()...ends, countsDown: true)
              .font(.title2.monospacedDigit())
            if let title = focus.title, !title.isEmpty {
              Text(title).font(.footnote).lineLimit(2)
            }
          }
          Button(role: .destructive) {
            model.stopFocus()
          } label: {
            Label(L("End focus"), systemImage: "stop.circle")
          }
          .fwPrimaryAction()
        } else {
          ForEach([25, 50, 15], id: \.self) { minutes in
            Button {
              model.startFocus(minutes: minutes)
            } label: {
              Label(String(format: L("%d minutes"), minutes), systemImage: "brain.head.profile")
            }
          }
        }
      }
    }
    .navigationTitle(L("Timer and focus"))
  }
}
