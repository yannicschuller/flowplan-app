import FlowplanCore
import SwiftUI

/// Plain dates (`YYYY-MM-DD`) and times in the display's language.
@MainActor
enum DayFormat {
    private static var formatters: [String: DateFormatter] = [:]

    private static func formatter(_ template: String, zone: TimeZone) -> DateFormatter {
        let key = "\(template)|\(zone.identifier)|\(Strings.locale.identifier)"
        if let formatter = formatters[key] { return formatter }
        let formatter = DateFormatter()
        formatter.locale = Strings.locale
        formatter.timeZone = zone
        formatter.setLocalizedDateFormatFromTemplate(template)
        if formatters.count > 40 { formatters = [:] }
        formatters[key] = formatter
        return formatter
    }

    private static let utc = TimeZone(identifier: "UTC")!

    /// "Mon 21" for a day of a calendar.
    static func weekday(_ day: String) -> String {
        guard let date = CalendarDays.parse(day) else { return day }
        return formatter("EEEd", zone: utc).string(from: date)
    }

    /// "Monday, 21 December", for VoiceOver.
    static func long(_ day: String) -> String {
        guard let date = CalendarDays.parse(day) else { return day }
        return formatter("EEEEdMMMM", zone: utc).string(from: date)
    }

    /// "24 Dec" for a due date.
    static func short(_ day: String) -> String {
        guard let date = CalendarDays.parse(day) else { return day }
        return formatter("dMMM", zone: utc).string(from: date)
    }

    /// "21 Dec, 14:05" for when something was posted.
    static func moment(_ date: Date, clock: Clock) -> String {
        formatter("dMMM", zone: clock.zone).string(from: date) + ", " + clock.time(date)
    }

    /// Today in the server's zone, as `YYYY-MM-DD`.
    static func today(_ now: Date, zone: TimeZone) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let parts = calendar.dateComponents([.year, .month, .day], from: now)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }
}

// MARK: - Board (§5)

/// Columns side by side, at most five on a page; each column as many cards
/// as fit, then "+14 more" (counting what the server did not send).
struct BoardView: View {
    let board: BoardBody
    let page: Int
    var compact = false
    var report: (Int) -> Void = { _ in }

    var body: some View {
        let perPage = compact ? 3 : 5
        let pages = Fit.chunks(count: board.columns.count, size: perPage)
        if pages.isEmpty {
            EmptyNote(text: L("Nothing to show yet"), icon: "rectangle.split.3x1")
                .onAppear { report(1) }
        } else {
            let range = pages[page % pages.count]
            HStack(alignment: .top, spacing: compact ? 20 : 28) {
                ForEach(board.columns[range]) { column in
                    BoardColumnView(column: column, compact: compact)
                }
                // A last page with fewer columns keeps their width.
                ForEach(0..<(pages.count > 1 ? perPage - range.count : 0), id: \.self) { _ in
                    Color.clear.frame(maxWidth: .infinity)
                }
            }
            .id(page % pages.count)
            .transition(.opacity)
            .onChange(of: pages.count, initial: true) { _, count in report(count) }
        }
    }
}

private struct BoardColumnView: View {
    let column: BoardColumn
    let compact: Bool
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        VStack(alignment: .leading, spacing: compact ? 14 : 20) {
            HStack(spacing: 14) {
                Circle()
                    .fill(Color.palette(column.color, scheme: scheme) ?? .secondary)
                    .frame(width: 22, height: 22)
                    .accessibilityHidden(true)
                Text(column.name)
                    .font(compact ? ContentFont.meta.weight(.semibold) : ContentFont.cardTitle)
                    .lineLimit(2)
                Spacer(minLength: 8)
                Text("\(max(column.count ?? column.cards.count, column.cards.count))")
                    .font(ContentFont.meta.weight(.semibold))
                    .monospacedDigit()
                    .secondary()
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            if column.cards.isEmpty, (column.count ?? 0) == 0 {
                Text(L("No cards"))
                    .font(ContentFont.meta)
                    .secondary()
                Spacer(minLength: 0)
            } else {
                FitStack(count: column.cards.count, extra: More.hidden(total: column.count, sent: column.cards.count, shown: column.cards.count), spacing: compact ? 12 : 18, footerFont: ContentFont.meta) { index in
                    CardView(card: column.cards[index], compact: compact)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}

private struct CardView: View {
    let card: Card
    let compact: Bool
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(card.title)
                .font(compact ? ContentFont.meta : ContentFont.cardTitle)
                .lineLimit(compact ? 2 : 3)
            if !compact || card.due != nil {
                meta
            }
            if !compact, !card.fields.isEmpty {
                HStack(spacing: 10) {
                    ForEach(Array(card.fields.prefix(3).enumerated()), id: \.offset) { _, field in
                        let tint = Color.palette(field.color, scheme: scheme) ?? .secondary
                        Text(field.text.isEmpty ? field.name : field.text)
                            .font(ContentFont.axis.weight(.semibold))
                            .lineLimit(1)
                            .padding(.horizontal, 14)
                            .padding(.vertical, 6)
                            .background(tint.opacity(0.22), in: Capsule())
                            .accessibilityLabel(field.name.isEmpty ? field.text : "\(field.name): \(field.text)")
                    }
                }
            }
        }
        .padding(compact ? 16 : 22)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(scheme == .dark ? Color(white: 0.2) : Color.white, in: RoundedRectangle(cornerRadius: 18))
        .overlay {
            if contrast == .increased { RoundedRectangle(cornerRadius: 18).strokeBorder(.primary.opacity(0.6), lineWidth: 2) }
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private var meta: some View {
        let parts = metaParts
        if !parts.isEmpty || card.due != nil {
            HStack(spacing: 16) {
                if let due = card.due {
                    Label(DayFormat.short(due), systemImage: card.overdue ? "exclamationmark.circle.fill" : "calendar")
                        .foregroundStyle(card.overdue ? (Color.palette(ColorName(.red), scheme: scheme) ?? .red) : .secondary)
                        .accessibilityLabel(card.overdue ? L("Overdue: %@", DayFormat.short(due)) : L("Due %@", DayFormat.short(due)))
                }
                if !parts.isEmpty {
                    Text(parts)
                        .secondary()
                        .lineLimit(1)
                }
            }
            .font(ContentFont.axis)
        }
    }

    private var metaParts: String { compact ? "" : card.people.joined(separator: ", ") }
}

// MARK: - Calendar (§5)

/// The week in day columns: all-day first, then by time.
struct CalendarView: View {
    let calendar: CalendarBody
    let today: String
    let clock: Clock
    var report: (Int) -> Void = { _ in }
    let page: Int

    var body: some View {
        let days = CalendarDays.days(calendar, today: today)
        let pages = Fit.chunks(count: days.count, size: 7)
        if days.allSatisfy(\.events.isEmpty) {
            EmptyNote(text: L("No events"), icon: "calendar")
                .onAppear { report(1) }
        } else {
            let range = pages.isEmpty ? 0..<0 : pages[page % pages.count]
            HStack(alignment: .top, spacing: 18) {
                ForEach(days[range]) { day in
                    DayColumn(day: day, isToday: day.date == today, clock: clock)
                }
            }
            .id(page % max(1, pages.count))
            .transition(.opacity)
            .onChange(of: pages.count, initial: true) { _, count in report(max(1, count)) }
        }
    }
}

private struct DayColumn: View {
    let day: CalendarDays.Day
    let isToday: Bool
    let clock: Clock

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text(isToday ? L("Today") : DayFormat.weekday(day.date))
                .font(ContentFont.cardTitle.weight(.bold))
                .foregroundStyle(isToday ? AnyShapeStyle(Color.accentColor) : AnyShapeStyle(.primary))
                .lineLimit(1)
                .accessibilityLabel(DayFormat.long(day.date))
                .accessibilityAddTraits(.isHeader)
            if day.events.isEmpty {
                Text("–").font(ContentFont.meta).secondary().accessibilityLabel(L("No events"))
                Spacer(minLength: 0)
            } else {
                FitStack(count: day.events.count, spacing: 12, footerFont: ContentFont.meta) { index in
                    EventView(event: day.events[index], clock: clock, compact: false)
                }
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .surface(radius: 22, padding: 0)
    }
}

private struct EventView: View {
    let event: CalendarEvent
    let clock: Clock
    let compact: Bool
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let tint = Color.palette(event.color, scheme: scheme) ?? .accentColor
        HStack(alignment: .top, spacing: 12) {
            RoundedRectangle(cornerRadius: 3)
                .fill(tint)
                .frame(width: 6)
            VStack(alignment: .leading, spacing: 4) {
                Text(time)
                    .font(ContentFont.axis.weight(.semibold))
                    .monospacedDigit()
                    .secondary()
                Text(event.title)
                    .font(ContentFont.meta)
                    .lineLimit(compact ? 1 : 3)
                if !compact, let location = event.location, !location.isEmpty {
                    Label(location, systemImage: "mappin")
                        .font(ContentFont.axis)
                        .secondary()
                        .lineLimit(1)
                }
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(event.start == nil ? tint.opacity(0.18) : .clear, in: RoundedRectangle(cornerRadius: 12))
        .accessibilityElement(children: .combine)
    }

    private var time: String {
        guard let start = event.start else { return L("All day") }
        guard let end = event.end else { return clock.time(start.date) }
        return "\(clock.time(start.date))–\(clock.time(end.date))"
    }
}

/// A calendar in a tile: the days with events, one under the other.
struct AgendaView: View {
    let calendar: CalendarBody
    let today: String
    let clock: Clock

    private enum Row { case day(String), event(CalendarEvent) }

    var body: some View {
        let rows: [Row] = CalendarDays.days(calendar, today: today).filter { !$0.events.isEmpty }.flatMap { day in
            [Row.day(day.date)] + day.events.map(Row.event)
        }
        if rows.isEmpty {
            Text(L("No events")).font(ContentFont.meta).secondary()
        } else {
            FitStack(count: rows.count, spacing: 10, footerFont: ContentFont.meta) { index in
                switch rows[index] {
                case .day(let date):
                    Text(date == today ? L("Today") : DayFormat.weekday(date))
                        .font(ContentFont.meta.weight(.bold))
                        .accessibilityLabel(DayFormat.long(date))
                case .event(let event):
                    EventView(event: event, clock: clock, compact: true)
                }
            }
        }
    }
}

// MARK: - Room plan (§5)

/// Rooms as cards, at most six on a page.
struct RoomPlanView: View {
    let plan: RoomPlanBody
    let page: Int
    let clock: Clock
    var report: (Int) -> Void = { _ in }

    var body: some View {
        let count = plan.rooms.count
        let columns = count <= 4 ? 2 : 3
        // Two rows at most: three would not leave room for the times.
        let rowsPerPage = count <= 2 ? 1 : 2
        let pages = Fit.chunks(count: count, size: columns * rowsPerPage)
        if pages.isEmpty {
            EmptyNote(text: L("Nothing to show yet"), icon: "door.left.hand.open")
                .onAppear { report(1) }
        } else {
            let range = pages[page % pages.count]
            let rows = Fit.chunks(count: range.count, size: columns)
            VStack(spacing: 28) {
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    HStack(spacing: 28) {
                        ForEach(row, id: \.self) { offset in
                            RoomCard(room: plan.rooms[range.lowerBound + offset], clock: clock)
                        }
                        ForEach(0..<(columns - row.count), id: \.self) { _ in Color.clear.frame(maxWidth: .infinity) }
                    }
                }
                // The last page keeps the size of the others.
                ForEach(0..<(rowsPerPage - rows.count), id: \.self) { _ in Color.clear.frame(maxHeight: .infinity) }
            }
            .id(page % pages.count)
            .transition(.opacity)
            .onChange(of: pages.count, initial: true) { _, count in report(count) }
        }
    }
}

private struct RoomCard: View {
    let room: RoomPlanRoom
    let clock: Clock
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text(room.name)
                .font(TV.headline.weight(.bold))
                .lineLimit(2)
            HStack(spacing: 16) {
                Circle().fill(color).frame(width: 28, height: 28).accessibilityHidden(true)
                Text(status)
                    .font(ContentFont.cardTitle.weight(.bold))
                    .foregroundStyle(color)
                    .lineLimit(1)
            }
            if let until = room.statusUntil {
                Text(L("until %@", clock.time(until.date)))
                    .font(ContentFont.meta)
                    .secondary()
            } else if room.status.known == .free {
                Text(L("Free all day")).font(ContentFont.meta).secondary()
            }
            Spacer(minLength: 0)
            HStack(spacing: 24) {
                if let capacity = room.capacity, capacity > 0 {
                    Label(L("%d seats", capacity), systemImage: "person.2")
                }
                if let label = room.label, !label.isEmpty {
                    Text(label).lineLimit(1)
                }
            }
            .font(ContentFont.meta)
            .secondary()
        }
        .surface()
        .accessibilityElement(children: .combine)
    }

    private var status: String {
        switch room.status.known {
        case .busy: L("Busy")
        case .checkin: L("Waiting for check-in")
        case .free: L("Free")
        case nil: "–"
        }
    }

    private var color: Color {
        let name: PaletteColor = switch room.status.known {
        case .busy: .red
        case .checkin: .orange
        case .free: .green
        case nil: .gray
        }
        return Color.palette(ColorName(name), scheme: scheme) ?? .gray
    }
}

// MARK: - QR codes (§5)

/// Up to three QR codes side by side, drawn on the device.
struct QRContentView: View {
    let qr: QRBody
    let page: Int
    var report: (Int) -> Void = { _ in }

    var body: some View {
        let items = qr.items.filter { !$0.qr.isEmpty }
        let pages = Fit.chunks(count: items.count, size: 3)
        if pages.isEmpty {
            EmptyNote(text: L("Nothing to show yet"), icon: "qrcode")
                .onAppear { report(1) }
        } else {
            let range = pages[page % pages.count]
            HStack(alignment: .top, spacing: 60) {
                ForEach(items[range]) { item in
                    VStack(spacing: 28) {
                        QRImage(text: item.qr)
                            .frame(maxWidth: 480, maxHeight: 480)
                            .accessibilityHidden(true)
                        if let title = item.title, !title.isEmpty {
                            Text(title)
                                .font(TV.headline.weight(.bold))
                                .multilineTextAlignment(.center)
                                .lineLimit(2)
                        }
                        if let text = item.text, !text.isEmpty {
                            Text(text)
                                .font(TV.body)
                                .secondary()
                                .multilineTextAlignment(.center)
                                .lineLimit(3)
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel(L("QR code: %@", [item.title, item.text].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", ")))
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .id(page % pages.count)
            .transition(.opacity)
            .onChange(of: pages.count, initial: true) { _, count in report(count) }
        }
    }
}
