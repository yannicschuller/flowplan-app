import Foundation

// The decisions behind the content views (displays.md §5, §6), without any
// view: how much fits, how a dashboard wraps, how long a page stays, how a
// list counts. The views measure, these functions decide.

/// How many of a list of measured items fit, and how a long list is cut into
/// pages. Nothing is ever drawn smaller to fit: what does not fit is left
/// out ("+14 more") or goes to the next page.
public enum Fit {
    /// How many items fit into `available` from the top. When not all of
    /// them fit, `footer` (the "+14 more" line) is kept free as well.
    public static func count(heights: [Double], available: Double, spacing: Double, footer: Double = 0) -> Int {
        func fitting(_ room: Double) -> Int {
            var used = 0.0
            for (index, height) in heights.enumerated() {
                used += height + (index > 0 ? spacing : 0)
                if used > room + 0.5 { return index }
            }
            return heights.count
        }
        let all = fitting(available)
        if all == heights.count { return all }
        return fitting(available - footer - spacing)
    }

    /// Consecutive items packed into pages of `available` height. An item
    /// taller than a page gets a page of its own (and is cut at its end).
    public static func pages(heights: [Double], available: Double, spacing: Double) -> [Range<Int>] {
        guard !heights.isEmpty else { return [] }
        var pages: [Range<Int>] = []
        var start = 0
        var used = 0.0
        for (index, height) in heights.enumerated() {
            let added = index == start ? height : used + spacing + height
            if index > start, added > available + 0.5 {
                pages.append(start..<index)
                start = index
                used = height
            } else {
                used = added
            }
        }
        pages.append(start..<heights.count)
        return pages
    }

    /// Equal pages of at most `size` elements (columns of a board, rooms).
    public static func chunks(count: Int, size: Int) -> [Range<Int>] {
        guard count > 0, size > 0 else { return [] }
        return stride(from: 0, to: count, by: size).map { $0..<min(count, $0 + size) }
    }
}

/// The dashboard's grid (§6): 4 columns; small 1, medium 2, large 3, full 4
/// wide; in order, wrapping. Tiles that are unavailable or of a type this
/// app does not know are left out without a word.
public enum DashboardGrid {
    public static let columns = 4

    public static func visible(_ tiles: [Tile]) -> [Tile] {
        tiles.filter {
            switch $0.kind {
            case .unavailable, .unknown: false
            default: true
            }
        }
    }

    public static func rows(_ tiles: [Tile]) -> [[Tile]] {
        var rows: [[Tile]] = []
        var row: [Tile] = []
        var used = 0
        for tile in visible(tiles) {
            let width = min(columns, max(1, tile.columns))
            if used + width > columns, !row.isEmpty {
                rows.append(row)
                row = []
                used = 0
            }
            row.append(tile)
            used += width
        }
        if !row.isEmpty { rows.append(row) }
        return rows
    }

    /// A row of numbers only is low; anything with a chart, a table or
    /// text needs room.
    public static func isLow(_ row: [Tile]) -> Bool {
        row.allSatisfy { if case .number = $0.kind { true } else { false } }
    }

    /// The least a row needs, in points: a low row `low`, the others
    /// `tall` (a title, a chart's bars and labels, a table's first rows at
    /// the fixed type sizes; nothing is drawn smaller). Small enough that two
    /// rows fit on a page of a 1080p screen inside the overscan margins, also
    /// with the transcription strip below (about 700 points).
    public static let low: Double = 300
    public static let tall: Double = 320

    /// Rows packed into pages of `available` height: as many as fit at their
    /// least height before the next page begins.
    public static func pages(_ rows: [[Tile]], available: Double, spacing: Double) -> [Range<Int>] {
        Fit.pages(heights: rows.map { isLow($0) ? low : tall }, available: available, spacing: spacing)
    }

    /// The height of each row of a page, filling it: low rows keep theirs
    /// and tall rows share the rest; a page of low rows only shares it
    /// among them. A row never gets less than its least height.
    public static func heights(_ rows: [[Tile]], available: Double, spacing: Double) -> [Double] {
        guard !rows.isEmpty else { return [] }
        let free = available - spacing * Double(rows.count - 1)
        let talls = rows.filter { !isLow($0) }.count
        guard talls > 0 else {
            let share = max(low, free / Double(rows.count))
            return rows.map { _ in share }
        }
        let share = max(tall, (free - Double(rows.count - talls) * low) / Double(talls))
        return rows.map { isLow($0) ? low : share }
    }
}

/// How long an item and each of its pages stay (§3 `seconds`, `rotateSeconds`).
/// A long item gets more time rather than pages too quick to read: every
/// page stays at least `minimumPage` seconds.
public enum PlaylistTiming {
    public static let minimumPage: TimeInterval = 10

    public static func seconds(_ item: PlaylistItem, rotate: Double?) -> TimeInterval {
        if let own = item.seconds, own > 0 { return own }
        if let rotate, rotate > 0 { return rotate }
        return PlaylistClock.fallbackSeconds
    }

    public static func page(_ item: PlaylistItem, rotate: Double?, pages: Int) -> TimeInterval {
        let total = seconds(item, rotate: rotate)
        guard pages > 1 else { return total }
        return max(minimumPage, total / Double(pages))
    }

    public static func length(_ item: PlaylistItem, rotate: Double?, pages: Int) -> TimeInterval {
        page(item, rotate: rotate, pages: pages) * Double(max(1, pages))
    }

    /// The page shown `elapsed` seconds after the item came; the pages go
    /// round again when the item stays longer (one item, or the remote).
    public static func pageIndex(elapsed: TimeInterval, page: TimeInterval, pages: Int) -> Int {
        guard pages > 1, page > 0 else { return 0 }
        return Int((max(0, elapsed) / page).rounded(.down)) % pages
    }
}

/// What stands before an item of a list (§6): a bullet, its number or a
/// checkbox. Numbers go on per depth from `start` (nil: 1), a deeper level
/// begins again at 1, and an item's own `ordered` wins over the list's.
public enum ListMarker: Sendable, Equatable {
    case bullet(depth: Int)
    case number(Int)
    case check(Bool)

    public static func markers(ordered: Bool, start: Int?, items: [ListItem]) -> [ListMarker] {
        var counters: [Int: Int] = [:]
        return items.map { item in
            let depth = max(0, item.depth)
            for deeper in counters.keys where deeper > depth { counters[deeper] = nil }
            if let checked = item.checked { return .check(checked) }
            guard item.ordered ?? ordered else {
                counters[depth] = nil
                return .bullet(depth: depth)
            }
            let next = counters[depth].map { $0 + 1 } ?? (depth == 0 ? (start ?? 1) : 1)
            counters[depth] = next
            return .number(next)
        }
    }
}

/// The days of a calendar (§5 `from`, `days`) with their events: all-day
/// first, then by start. An event from `day` to `endDay` is on every day in
/// between. Days are plain dates (`YYYY-MM-DD`), counted without a zone.
public enum CalendarDays {
    public struct Day: Sendable, Equatable, Identifiable {
        public var date: String
        public var events: [CalendarEvent]
        public var id: String { date }
    }

    private static let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        return calendar
    }()

    public static func parse(_ text: String?) -> Date? {
        guard let text, text.count == 10 else { return nil }
        let parts = text.split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }

    public static func format(_ date: Date) -> String {
        let parts = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", parts.year ?? 0, parts.month ?? 0, parts.day ?? 0)
    }

    /// `today` names the first day when the server leaves `from` out.
    public static func days(_ body: CalendarBody, today: String) -> [Day] {
        guard let first = parse(body.from) ?? parse(today) else { return [] }
        let count = min(31, max(1, body.days ?? 7))
        return (0..<count).compactMap { offset in
            guard let date = calendar.date(byAdding: .day, value: offset, to: first) else { return nil }
            let key = format(date)
            let events = body.events.filter { event in
                guard let day = event.day else { return false }
                let end = event.endDay.flatMap { $0 >= day ? $0 : nil } ?? day
                return day <= key && key <= end
            }
            return Day(date: key, events: events.sorted(by: order))
        }
    }

    private static func order(_ a: CalendarEvent, _ b: CalendarEvent) -> Bool {
        switch (a.start, b.start) {
        case (nil, nil): return a.title < b.title
        case (nil, _): return true
        case (_, nil): return false
        case (let x?, let y?): return x == y ? a.title < b.title : x < y
        }
    }
}

/// "+14 more" under a cut list: what the server counted beyond what came
/// (`count` of a board column, `more` of a table) and what did not fit.
public enum More {
    public static func hidden(total: Int?, sent: Int, shown: Int) -> Int {
        max(0, max(total ?? sent, sent) - shown)
    }
}
