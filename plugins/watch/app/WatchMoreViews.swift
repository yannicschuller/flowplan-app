import SwiftUI

// Approvals, the journal's question of the day with habits, and the quick
// actions pinned in Flowplan ("Pin to watch").

struct FWApprovalsView: View {
  @EnvironmentObject private var model: FWModel

  var body: some View {
    let approvals = model.snapshot?.approvals ?? []
    List {
      if approvals.isEmpty {
        Text(L("Nothing to approve."))
          .foregroundStyle(.secondary)
      }
      ForEach(approvals) { approval in
        NavigationLink {
          FWApprovalView(approval: approval)
        } label: {
          VStack(alignment: .leading, spacing: 2) {
            Text(approval.workflow ?? "").font(.footnote).foregroundStyle(.secondary).lineLimit(1)
            Text(approval.message ?? "").lineLimit(3)
          }
        }
      }
    }
    .navigationTitle(L("Approvals"))
  }
}

struct FWApprovalView: View {
  @EnvironmentObject private var model: FWModel
  @Environment(\.dismiss) private var dismiss
  let approval: FWApproval
  @State private var confirm = false

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 10) {
        Text(approval.workflow ?? "").font(.footnote).foregroundStyle(.secondary)
        Text(approval.message ?? "").font(.headline)
        if let expires = approval.expiresAt {
          Text(String(format: L("Open until %@"), FWFormat.time(Date(timeIntervalSince1970: expires / 1000))))
            .font(.footnote)
            .foregroundStyle(.secondary)
        }
        if model.canApprove {
          Button {
            confirm = true
          } label: {
            Label(L("Approve"), systemImage: "checkmark.seal")
          }
          .tint(.green)
        } else {
          Text(L("Approve this on your iPhone: this watch has no confirmation key for the profile."))
            .font(.footnote)
            .foregroundStyle(.secondary)
        }
        Button(role: .destructive) {
          model.answer(approval, approve: false)
          dismiss()
        } label: {
          Label(L("Decline"), systemImage: "xmark")
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .confirmationDialog(L("Approve?"), isPresented: $confirm) {
      Button(L("Approve")) {
        model.answer(approval, approve: true)
        dismiss()
      }
    } message: {
      Text(approval.message ?? "")
    }
  }
}

struct FWJournalView: View {
  @EnvironmentObject private var model: FWModel
  @State private var mood: Int?
  @State private var text = ""

  private static let moods = ["😞", "🙁", "😐", "🙂", "😄"]

  var body: some View {
    let journal = model.snapshot?.journal
    List {
      if let journal {
        Section(journal.name ?? L("Journal")) {
          if journal.encrypted == true {
            Label(L("Encrypted: write on your iPhone."), systemImage: "lock")
              .foregroundStyle(.secondary)
          } else if journal.written == true {
            Label(L("Written today"), systemImage: "checkmark.circle")
          } else if journal.canWrite != false {
            if let question = journal.question?.text {
              Text(question).font(.headline)
            }
            if journal.moodTracker != nil {
              HStack {
                ForEach(1...5, id: \.self) { value in
                  Button(Self.moods[value - 1]) { mood = value }
                    .buttonStyle(.plain)
                    .opacity(mood == nil || mood == value ? 1 : 0.4)
                    .accessibilityLabel(String(format: L("Mood %d of 5"), value))
                    .accessibilityAddTraits(mood == value ? .isSelected : [])
                }
              }
            }
            TextField(L("A few words"), text: $text, axis: .vertical)
              .lineLimit(1...5)
            Button {
              model.journal(mood: mood, text: text)
              text = ""
            } label: {
              Label(L("Save"), systemImage: "square.and.arrow.down")
            }
            .disabled(mood == nil && text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          }
          if let streak = journal.streak, streak > 1 {
            Text(String(format: L("%d-day streak"), streak))
              .font(.footnote)
              .foregroundStyle(.secondary)
          }
        }
      }
      ForEach(model.snapshot?.habits ?? []) { habits in
        Section(habits.name ?? L("Habits")) {
          ForEach(habits.items ?? []) { habit in
            Button {
              model.tick(habits: habits, habit: habit)
            } label: {
              Label(habit.name ?? "", systemImage: habit.done == true ? "checkmark.circle.fill" : "circle")
            }
            .disabled(habits.canWrite == false)
            .accessibilityLabel(habit.name ?? "")
            .accessibilityValue(habit.done == true ? L("Done") : L("Open"))
          }
          Text(String(format: L("%d of %d done"), habits.done ?? 0, habits.total ?? 0))
            .font(.footnote)
            .foregroundStyle(.secondary)
        }
      }
    }
    .navigationTitle(L("Journal and habits"))
  }
}

struct FWQuickView: View {
  @EnvironmentObject private var model: FWModel

  var body: some View {
    let quick = model.snapshot?.quick ?? []
    List {
      if quick.isEmpty {
        Text(L("Pin records or views to the watch in Flowplan."))
          .foregroundStyle(.secondary)
      }
      ForEach(quick) { item in
        FWQuickRow(item: item)
      }
    }
    .navigationTitle(L("Quick actions"))
  }
}

struct FWQuickRow: View {
  @EnvironmentObject private var model: FWModel
  let item: FWQuick
  @State private var text = ""

  var body: some View {
    let editable = item.canEdit != false
    let name = [item.label ?? "", item.record ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
    VStack(alignment: .leading, spacing: 4) {
      Text(name)
        .font(.footnote)
        .foregroundStyle(.secondary)
        .lineLimit(2)
      switch item.kind ?? "" {
      case "checkbox":
        Toggle(item.database ?? "", isOn: Binding(get: {
          if case .bool(let on) = item.value ?? .null { return on }
          return false
        }, set: { on in model.set(item, value: .bool(on)) }))
          .disabled(!editable)
          .accessibilityLabel(name)
      case "number":
        // Plain buttons: in a list row, bordered ones would all fire on one tap.
        HStack {
          Button { model.set(item, delta: -1) } label: { Image(systemName: "minus").frame(minWidth: 36, minHeight: 32) }
            .buttonStyle(.plain)
            .disabled(!editable)
            .accessibilityLabel(name + ", −1")
            .accessibilityValue(Self.number(item.value))
          Spacer()
          Text(Self.number(item.value)).font(.title3.monospacedDigit())
          Spacer()
          Button { model.set(item, delta: 1) } label: { Image(systemName: "plus").frame(minWidth: 36, minHeight: 32) }
            .buttonStyle(.plain)
            .disabled(!editable)
            .accessibilityLabel(name + ", +1")
            .accessibilityValue(Self.number(item.value))
        }
      case "select":
        NavigationLink {
          List(item.options ?? [], id: \.self) { option in
            Button {
              model.set(item, value: .text(option))
            } label: {
              Label(option, systemImage: Self.text(item.value) == option ? "checkmark" : "circle")
            }
            .accessibilityLabel(option)
            .accessibilityAddTraits(Self.text(item.value) == option ? .isSelected : [])
          }
        } label: {
          Text(Self.text(item.value).isEmpty ? L("Choose") : Self.text(item.value))
        }
        .disabled(!editable)
      default:
        TextField(Self.text(item.value).isEmpty ? L("Text") : Self.text(item.value), text: $text)
          .onSubmit {
            model.set(item, value: .text(String(text.prefix(500))))
            text = ""
          }
          .disabled(!editable)
      }
    }
  }

  static func number(_ value: FWValue?) -> String {
    guard case .number(let number) = value ?? .null else { return "0" }
    return number.formatted(.number.precision(.fractionLength(0...2)))
  }

  static func text(_ value: FWValue?) -> String {
    guard case .text(let text) = value ?? .null else { return "" }
    return text
  }
}
