import FlowplanCore
import SwiftUI

// The live notes of the running booking (displays.md §9): agenda, tasks,
// decisions and the summary, as the server writes them. What is new stands
// out for a few seconds. Two forms of the same rows:
//   LiveNotesView: the room display's own view while a booking runs.
//   NotesColumn:   a narrow column, to stand next to a call (block TV 4):
//                  `NotesColumn(model: model, local: Date())` in the call's HStack
//                  when `model.notes.notes != nil`.
// The newest tasks and decisions come first: what was said a minute ago
// matters most, and what does not fit ends in "+3 more".

/// One line of the notes.
enum NoteRow {
    case heading(String, icon: String)
    case block(Block, key: String)
    case task(NoteTask)
    case decision(Decision)

    var key: String? {
        switch self {
        case .heading: nil
        case .block(_, let key): key
        case .task(let task): NotesChanges.key(task)
        case .decision(let decision): NotesChanges.key(decision)
        }
    }

    @MainActor static func agenda(_ notes: Notes) -> [NoteRow] {
        notes.agenda.enumerated().filter { $0.element.isShown }.map { .block($0.element, key: NotesChanges.key(agenda: $0.offset)) }
    }

    /// Open tasks first, each part newest first.
    static func tasks(_ notes: Notes) -> [NoteRow] {
        let open = notes.tasks.filter { !$0.done && !$0.text.isEmpty }.reversed()
        let done = notes.tasks.filter { $0.done && !$0.text.isEmpty }.reversed()
        return (Array(open) + Array(done)).map(NoteRow.task)
    }

    static func decisions(_ notes: Notes) -> [NoteRow] {
        notes.decisions.filter { !$0.text.isEmpty }.reversed().map(NoteRow.decision)
    }

    @MainActor static func summary(_ notes: Notes) -> [NoteRow] {
        notes.summary.enumerated().filter { $0.element.isShown }.map { .block($0.element, key: NotesChanges.key(summary: $0.offset)) }
    }
}

@MainActor
enum NoteSection {
    static var agenda: NoteRow { .heading(L("Agenda"), icon: "list.number") }
    static var tasks: NoteRow { .heading(L("Tasks"), icon: "checklist") }
    static var decisions: NoteRow { .heading(L("Decisions"), icon: "checkmark.seal") }
    static var summary: NoteRow { .heading(L("Summary"), icon: "text.alignleft") }
}

/// A row, standing out while it is new.
struct NoteRowView: View {
    let row: NoteRow
    let isNew: Bool

    @Environment(\.blockStyle) private var style
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        content
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background {
                RoundedRectangle(cornerRadius: 14)
                    .fill(Color.accentColor.opacity(isNew ? (scheme == .dark ? 0.35 : 0.2) : 0))
            }
            .overlay {
                if isNew, contrast == .increased { RoundedRectangle(cornerRadius: 14).strokeBorder(Color.accentColor, lineWidth: 3) }
            }
            .animation(.easeOut(duration: 1.2), value: isNew)
            .accessibilityElement(children: .combine)
            .accessibilityValue(isNew ? L("New") : "")
    }

    @ViewBuilder private var content: some View {
        switch row {
        case .heading(let title, let icon):
            Label(title, systemImage: icon)
                .font(style.paragraph.weight(.bold))
                .padding(.top, style.body * 0.3)
                .accessibilityAddTraits(.isHeader)
        case .block(let block, _):
            BlockView(block: block)
        case .task(let task):
            HStack(alignment: .firstTextBaseline, spacing: style.body * 0.45) {
                Image(systemName: task.done ? "checkmark.square.fill" : "square")
                    .secondary()
                    .accessibilityLabel(task.done ? L("Done") : L("Not done"))
                VStack(alignment: .leading, spacing: 4) {
                    // At most three lines: a TV does not scroll, and one
                    // long entry must not push all others away.
                    Text(task.text)
                        .font(style.paragraph)
                        .strikethrough(task.done)
                        .opacity(task.done ? 0.7 : 1)
                        .lineLimit(3)
                        .fixedSize(horizontal: false, vertical: true)
                    let meta = [task.person, task.due.map(DayFormat.short)].compactMap { $0 }.filter { !$0.isEmpty }
                    if !meta.isEmpty {
                        Text(meta.joined(separator: " · "))
                            .font(style.small)
                            .lineLimit(1)
                            .secondary()
                            .accessibilityLabel([task.person, task.due.map { L("Due %@", DayFormat.short($0)) }].compactMap { $0 }.joined(separator: ", "))
                    }
                }
            }
            .font(style.paragraph)
        case .decision(let decision):
            HStack(alignment: .firstTextBaseline, spacing: style.body * 0.45) {
                Image(systemName: "checkmark.seal.fill")
                    .foregroundStyle(Color.palette(ColorName(.green), scheme: scheme) ?? .green)
                    .accessibilityHidden(true)
                Text(decision.text)
                    .font(style.paragraph)
                    .lineLimit(3)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .font(style.paragraph)
        }
    }
}

/// Rows of one part, as many as fit, then "+3 more".
private struct NoteRows: View {
    let rows: [NoteRow]
    let notes: NotesModel
    let now: Date
    @Environment(\.blockStyle) private var style

    var body: some View {
        FitStack(count: rows.count, spacing: style.body * 0.2, footerFont: style.small) { index in
            NoteRowView(row: rows[index], isNew: rows[index].key.map { notes.isNew($0, at: now) } ?? false)
        }
    }
}

/// The room display's own view of the notes while a booking runs.
struct LiveNotesView: View {
    let model: DisplayModel
    let state: DisplayState
    let room: Room
    /// The server's time (for the clock) and the device's (what is new).
    let now: Date
    let local: Date

    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let clock = Clock(state: state)
        VStack(alignment: .leading, spacing: 32) {
            HStack(alignment: .center, spacing: 28) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(title)
                        .font(TV.title)
                        .lineLimit(1)
                        .accessibilityAddTraits(.isHeader)
                    Text(subtitle(clock))
                        .font(TV.small)
                        .secondary()
                        .lineLimit(1)
                }
                Spacer(minLength: 24)
                Button { model.askRoom() } label: {
                    Label(L("Show room %@", room.name), systemImage: "calendar")
                        .font(TV.small)
                        .padding(.horizontal, 8)
                }
                .buttonStyle(.bordered)
                .accessibilityIdentifier("notes.room")
                // The call of the running booking, straight from the notes (§8);
                // after "Show room", which keeps the first focus.
                if let current = room.current, current.joinable(model.state?.features) {
                    Button { model.call.openLobby(booking: current) } label: {
                        Label(L("Join now"), systemImage: "video.fill")
                            .font(TV.small)
                            .padding(.horizontal, 8)
                    }
                    .buttonStyle(.borderedProminent)
                    .accessibilityLabel(L("Join the meeting now"))
                    .accessibilityIdentifier("room.join")
                }
                Text(clock.time(now))
                    .font(TV.headline)
                    .monospacedDigit()
                    .secondary()
            }
            if let notes = model.notes.notes {
                NotesColumns(notes: notes, model: model.notes, now: local)
            }
        }
        .padding(TV.margin)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background {
            Surface.background(scheme)
                .padding(-200)
                .ignoresSafeArea()
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("notes")
    }

    private var title: String {
        if let title = model.notes.notes?.title, !title.isEmpty { return title }
        if let title = room.current?.title, !title.isEmpty { return title }
        return L("Meeting notes")
    }

    private func subtitle(_ clock: Clock) -> String {
        var parts = [L("Meeting notes"), room.name]
        if let current = room.current { parts.append("\(clock.time(current.start.date)) – \(clock.time(current.end.date))") }
        return parts.filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

/// Agenda | tasks and decisions | summary, each on a surface; a part
/// without anything in it leaves its room to the others.
private struct NotesColumns: View {
    let notes: Notes
    let model: NotesModel
    let now: Date

    var body: some View {
        let agenda = NoteRow.agenda(notes)
        let tasks = NoteRow.tasks(notes)
        let decisions = NoteRow.decisions(notes)
        let summary = NoteRow.summary(notes)
        HStack(alignment: .top, spacing: 32) {
            if !agenda.isEmpty {
                part([NoteSection.agenda] + agenda)
            }
            if !tasks.isEmpty || !decisions.isEmpty || (agenda.isEmpty && summary.isEmpty) {
                VStack(spacing: 32) {
                    if !decisions.isEmpty { part([NoteSection.decisions] + decisions) }
                    if !tasks.isEmpty || decisions.isEmpty { part([NoteSection.tasks] + (tasks.isEmpty ? [] : tasks), empty: tasks.isEmpty) }
                }
                .frame(maxWidth: .infinity)
            }
            if !summary.isEmpty {
                part([NoteSection.summary] + summary)
            }
        }
        .environment(\.blockStyle, .compact)
    }

    private func part(_ rows: [NoteRow], empty: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            if empty {
                NoteRowView(row: rows[0], isNew: false)
                EmptyNote(text: L("Nothing yet. What is decided shows up here."), icon: "text.badge.plus")
            } else {
                NoteRows(rows: rows, notes: model, now: now)
            }
        }
        .surface(radius: 28, padding: 24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// The notes as a narrow column, next to a call (block TV 4).
struct NotesColumn: View {
    let model: DisplayModel
    /// The device's own time (what is new counts in it).
    let local: Date

    var body: some View {
        if let notes = model.notes.notes {
            let rows = column(notes)
            VStack(alignment: .leading, spacing: 16) {
                Text(notes.title.flatMap { $0.isEmpty ? nil : $0 } ?? L("Meeting notes"))
                    .font(TV.headline)
                    .lineLimit(2)
                    .accessibilityAddTraits(.isHeader)
                NoteRows(rows: rows, notes: model.notes, now: local)
            }
            .environment(\.blockStyle, .compact)
            .surface(radius: 28, padding: 24)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("notes.column")
        }
    }

    /// Decisions and tasks first: they are what a call needs at hand.
    private func column(_ notes: Notes) -> [NoteRow] {
        var rows: [NoteRow] = []
        let decisions = NoteRow.decisions(notes)
        let tasks = NoteRow.tasks(notes)
        let agenda = NoteRow.agenda(notes)
        let summary = NoteRow.summary(notes)
        if !decisions.isEmpty { rows += [NoteSection.decisions] + decisions }
        if !tasks.isEmpty { rows += [NoteSection.tasks] + tasks }
        if !agenda.isEmpty { rows += [NoteSection.agenda] + agenda }
        if !summary.isEmpty { rows += [NoteSection.summary] + summary }
        return rows
    }
}

/// "This meeting is being transcribed", on every screen while it holds
/// (§9): small, in the lower left corner, in a strip the screens leave
/// free while it shows (DisplayView), so it never covers anything.
struct TranscribingBadge: View {
    /// What the screens leave free for it at the bottom.
    static let room: CGFloat = 64
    /// Over an urgent message's red: a dark capsule, so it still stands out.
    var onRed = false
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        VStack {
            Spacer()
            HStack {
                Label(L("This meeting is being transcribed"), systemImage: "waveform")
                    .font(TV.small.weight(.semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 24)
                    .padding(.vertical, 12)
                    .background(onRed ? Color.black.opacity(contrast == .increased ? 0.7 : 0.35) : Color(red: 0.75, green: 0.1, blue: 0.12).opacity(contrast == .increased ? 1 : 0.9), in: Capsule())
                    .overlay {
                        if contrast == .increased { Capsule().strokeBorder(.white, lineWidth: 3) }
                    }
                    .accessibilityAddTraits(.isStaticText)
                    .accessibilityIdentifier("transcribing")
                Spacer()
            }
        }
        .padding(.leading, TV.margin)
        .allowsHitTesting(false)
    }
}
