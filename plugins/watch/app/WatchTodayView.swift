import SwiftUI

// Today: overdue, due today and later of "My tasks". Swipe right to tick
// off, left to postpone (tomorrow, next week); Double Tap ticks off the
// next one. Tasks of end-to-end encrypted spaces show their title only
// when the iPhone decrypted it, else "Open on iPhone".

struct FWTodayView: View {
  @EnvironmentObject private var model: FWModel

  var body: some View {
    let items = model.snapshot?.taskItems ?? []
    let next = model.snapshot?.nextTask
    List {
      if items.isEmpty {
        Text(L("Nothing due. Enjoy your day."))
          .foregroundStyle(.secondary)
      }
      section(L("Overdue"), items.filter { $0.group == "overdue" }, next: next)
      section(L("Today"), items.filter { $0.group == "today" }, next: next)
      section(L("Later"), items.filter { $0.group != "overdue" && $0.group != "today" }, next: next)
      if let open = model.snapshot?.tasks?.open, open > items.count {
        Text(String(format: L("%d open tasks in all"), open))
          .font(.footnote)
          .foregroundStyle(.secondary)
          .listRowBackground(Color.clear)
      }
    }
    .navigationTitle(L("Today"))
    .refreshable { await model.refresh() }
  }

  @ViewBuilder
  private func section(_ title: String, _ tasks: [FWTask], next: FWTask?) -> some View {
    if !tasks.isEmpty {
      Section(title) {
        ForEach(tasks) { task in
          FWTaskRow(task: task, primary: task.id == next?.id)
        }
      }
    }
  }
}

struct FWTaskRow: View {
  @EnvironmentObject private var model: FWModel
  let task: FWTask
  let primary: Bool

  var body: some View {
    let editable = !task.closed && task.canEdit != false
    NavigationLink {
      FWTaskDetail(task: task)
    } label: {
      HStack(spacing: 8) {
        if editable {
          Button {
            model.done(task)
          } label: {
            Image(systemName: "circle")
              .font(.title3)
          }
          .buttonStyle(.plain)
          .accessibilityLabel(L("Done"))
          .fwPrimaryAction(primary)
        } else {
          Image(systemName: task.closed ? "lock" : "circle.dashed")
            .foregroundStyle(.secondary)
        }
        VStack(alignment: .leading, spacing: 2) {
          Text(task.closed ? L("Encrypted task") : (task.title ?? ""))
            .lineLimit(3)
          let line = [FWFormat.due(task.due), task.closed ? "" : (task.page ?? "")].filter { !$0.isEmpty }.joined(separator: " · ")
          if !line.isEmpty {
            Text(line)
              .font(.footnote)
              .foregroundStyle(task.overdue ? Color.red : Color.secondary)
              .lineLimit(1)
          }
        }
      }
    }
    .swipeActions(edge: .leading) {
      if editable {
        Button { model.done(task) } label: { Label(L("Done"), systemImage: "checkmark") }
          .tint(.green)
      }
    }
    .swipeActions(edge: .trailing) {
      if editable {
        Button { model.postpone(task, until: "tomorrow") } label: { Label(L("Tomorrow"), systemImage: "sunrise") }
          .tint(.orange)
        Button { model.postpone(task, until: "nextWeek") } label: { Label(L("Next week"), systemImage: "calendar") }
          .tint(.blue)
      }
    }
  }
}

struct FWTaskDetail: View {
  @EnvironmentObject private var model: FWModel
  @Environment(\.dismiss) private var dismiss
  let task: FWTask

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 10) {
        if task.closed {
          Label(L("End-to-end encrypted"), systemImage: "lock")
            .font(.footnote)
            .foregroundStyle(.secondary)
        } else {
          Text(task.title ?? "")
            .font(.headline)
          if let page = task.page, !page.isEmpty {
            Text(page).font(.footnote).foregroundStyle(.secondary)
          }
        }
        if !FWFormat.due(task.due).isEmpty {
          Text(FWFormat.due(task.due))
            .foregroundStyle(task.overdue ? Color.red : Color.secondary)
        }
        if !task.closed && task.canEdit != false {
          Button {
            model.done(task)
            dismiss()
          } label: {
            Label(L("Done"), systemImage: "checkmark")
          }
          .tint(.green)
          .fwPrimaryAction()
          Button {
            model.postpone(task, until: "tomorrow")
            dismiss()
          } label: {
            Label(L("Tomorrow"), systemImage: "sunrise")
          }
          Button {
            model.postpone(task, until: "nextWeek")
            dismiss()
          } label: {
            Label(L("Next week"), systemImage: "calendar")
          }
        }
        FWOpenOnPhone(path: task.url)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}
