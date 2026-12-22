import Charts
import FlowplanCore
import SwiftUI

/// Surfaces of the content views, light and dark; stronger edges with
/// "Increase Contrast".
struct Surface: ViewModifier {
    var radius: CGFloat = 28
    var padding: CGFloat = 32
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast

    func body(content: Self.Content) -> some View {
        content
            .padding(padding)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Surface.fill(scheme), in: RoundedRectangle(cornerRadius: radius))
            .overlay {
                if contrast == .increased {
                    RoundedRectangle(cornerRadius: radius).strokeBorder(.primary.opacity(0.7), lineWidth: 3)
                }
            }
    }

    static func fill(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(white: 0.14) : Color.white
    }

    static func background(_ scheme: ColorScheme) -> Color {
        scheme == .dark ? Color(white: 0.05) : Color(white: 0.93)
    }
}

extension View {
    func surface(radius: CGFloat = 28, padding: CGFloat = 32) -> some View { modifier(Surface(radius: radius, padding: padding)) }
}

enum ContentFont {
    static let tileTitle = Font.system(size: 34, weight: .semibold)
    static let number = Font.system(size: 84, weight: .bold, design: .rounded)
    static let cardTitle = Font.system(size: 34, weight: .semibold)
    static let meta = Font.system(size: 28)
    static let axis = Font.system(size: 26)
}

// MARK: - Dashboard (§6)

/// The 4-column grid, in calm pages of rows.
struct DashboardView: View {
    let body_: DashboardBody
    let page: Int
    let report: (Int) -> Void
    let today: String
    let clock: Clock
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    static let spacing: CGFloat = 28

    var body: some View {
        let rows = DashboardGrid.rows(body_.tiles)
        if rows.isEmpty {
            EmptyNote(text: L("Nothing to show yet"), icon: "square.grid.2x2")
                .onAppear { report(1) }
        } else {
            GeometryReader { geometry in
                let pages = DashboardGrid.pages(rows, available: geometry.size.height, spacing: Self.spacing)
                let index = page % max(1, pages.count)
                let shown = Array(rows[pages.isEmpty ? 0..<rows.count : pages[index]])
                let heights = DashboardGrid.heights(shown, available: geometry.size.height, spacing: Self.spacing)
                let column = (geometry.size.width - Self.spacing * CGFloat(DashboardGrid.columns - 1)) / CGFloat(DashboardGrid.columns)
                VStack(alignment: .leading, spacing: Self.spacing) {
                    ForEach(Array(shown.enumerated()), id: \.offset) { offset, row in
                        HStack(alignment: .top, spacing: Self.spacing) {
                            ForEach(row) { tile in
                                let span = CGFloat(min(DashboardGrid.columns, max(1, tile.columns)))
                                TileView(tile: tile, today: today, clock: clock)
                                    .frame(width: column * span + Self.spacing * (span - 1), height: heights[offset])
                                    .clipped()
                            }
                        }
                    }
                }
                .frame(width: geometry.size.width, height: geometry.size.height, alignment: .topLeading)
                .id(index)
                .transition(.opacity)
                .animation(.easeInOut(duration: reduceMotion ? 0.3 : 0.6), value: index)
                .onChange(of: pages.count, initial: true) { _, count in report(max(1, count)) }
            }
        }
    }
}

struct TileView: View {
    let tile: Tile
    let today: String
    let clock: Clock

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            if let title = tile.title, !title.isEmpty {
                Text(title)
                    .font(ContentFont.tileTitle)
                    .secondary()
                    .lineLimit(isNumber ? 1 : 2)
                    .accessibilityAddTraits(.isHeader)
            }
            Group {
                switch tile.kind {
                case .number(let number): NumberTileView(tile: number)
                case .chart(let chart): ChartTileView(tile: chart)
                case .table(let table): TableTileView(tile: table)
                case .board(let board): BoardView(board: board, page: 0, compact: true)
                case .calendar(let calendar): AgendaView(calendar: calendar, today: today, clock: clock)
                case .text(let text): FittedBlocks(blocks: text.blocks).environment(\.blockStyle, .compact)
                case .unavailable, .unknown: EmptyView()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        .surface()
        .accessibilityElement(children: .contain)
    }

    private var isNumber: Bool {
        if case .number = tile.kind { true } else { false }
    }
}

struct NumberTileView: View {
    let tile: NumberTile
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Spacer(minLength: 0)
            Text(tile.text.isEmpty ? tile.value.map { $0.formatted(.number.locale(Strings.locale)) } ?? "–" : tile.text)
                .font(ContentFont.number)
                .lineLimit(1)
                .minimumScaleFactor(0.4)
                .monospacedDigit()
            if let progress = tile.progress {
                let value = min(1, max(0, progress))
                HStack(spacing: 20) {
                    GeometryReader { geometry in
                        ZStack(alignment: .leading) {
                            Capsule().fill(.quaternary)
                            Capsule().fill(Color.accentColor)
                                .frame(width: max(14, geometry.size.width * value))
                        }
                    }
                    .frame(height: 14)
                    Text(value.formatted(.percent.precision(.fractionLength(0)).locale(Strings.locale)))
                        .font(ContentFont.meta.weight(.semibold))
                        .monospacedDigit()
                }
                .accessibilityElement()
                .accessibilityLabel(L("%@ of the target", value.formatted(.percent.precision(.fractionLength(0)).locale(Strings.locale))))
            }
            if let caption = tile.caption, !caption.isEmpty {
                Text(caption)
                    .font(ContentFont.meta)
                    .secondary()
                    .lineLimit(1)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

/// Swift Charts: bars, horizontal bars, a line or a donut (≤ 40 points).
struct ChartTileView: View {
    let tile: ChartTile
    @Environment(\.colorScheme) private var scheme

    private var points: [(index: Int, point: ChartPoint)] { Array(tile.points.prefix(40).enumerated()).map { ($0.offset, $0.element) } }

    private func color(_ point: ChartPoint) -> Color { Color.palette(point.color, scheme: scheme) ?? .accentColor }

    /// Every label when they fit side by side, else every second, third …
    private func labels(width: CGFloat) -> Set<String> {
        let all = tile.points.prefix(40).map(\.label)
        let widest = CGFloat(all.map(\.count).max() ?? 1) * 15 + 28
        let fitting = max(2, Int(width / widest))
        let step = Int((Double(all.count) / Double(fitting)).rounded(.up))
        return Set(step <= 1 ? all : all.enumerated().filter { $0.offset % step == 0 }.map(\.element))
    }

    var body: some View {
        if tile.points.isEmpty {
            EmptyNote(text: L("No data"), icon: "chart.bar")
        } else {
            GeometryReader { geometry in chart(labels(width: geometry.size.width)) }
                .accessibilityElement()
                .accessibilityLabel(tile.points.prefix(40).map { "\($0.label): \($0.text ?? $0.value.formatted())" }.joined(separator: ", "))
        }
    }

    @ViewBuilder private func chart(_ labels: Set<String>) -> some View {
        switch tile.kind.known {
        case .donut:
            HStack(spacing: 32) {
                Chart(points, id: \.index) { entry in
                    SectorMark(angle: .value("", max(0, entry.point.value)), innerRadius: .ratio(0.62), angularInset: 2)
                        .foregroundStyle(color(entry.point))
                }
                .chartLegend(.hidden)
                .aspectRatio(1, contentMode: .fit)
                FitStack(count: points.count, spacing: 12) { index in
                    let point = points[index].point
                    HStack(spacing: 14) {
                        Circle().fill(color(point)).frame(width: 22, height: 22)
                        Text(point.label).lineLimit(1)
                        Spacer(minLength: 8)
                        Text(point.text ?? point.value.formatted(.number.locale(Strings.locale)))
                            .monospacedDigit()
                            .secondary()
                    }
                    .font(ContentFont.meta)
                }
            }
        case .horizontal:
            Chart(points, id: \.index) { entry in
                BarMark(x: .value("", entry.point.value), y: .value("", entry.point.label))
                    .foregroundStyle(color(entry.point))
                    .cornerRadius(6)
                    .annotation(position: .trailing) {
                        if points.count <= 12 { Text(entry.point.text ?? "").font(ContentFont.axis).secondary() }
                    }
            }
            .chartXAxis(.hidden)
            .chartYAxis {
                AxisMarks { _ in AxisValueLabel().font(ContentFont.axis) }
            }
        case .line:
            Chart(points, id: \.index) { entry in
                LineMark(x: .value("", entry.point.label), y: .value("", entry.point.value))
                    .foregroundStyle(Color.accentColor)
                    .lineStyle(StrokeStyle(lineWidth: 5))
                PointMark(x: .value("", entry.point.label), y: .value("", entry.point.value))
                    .foregroundStyle(color(entry.point))
                    .symbolSize(140)
            }
            .chartXAxis {
                AxisMarks { value in
                    if let label = value.as(String.self), labels.contains(label) { AxisValueLabel().font(ContentFont.axis) }
                }
            }
            .chartYAxis {
                AxisMarks(position: .leading, values: .automatic(desiredCount: 4)) { _ in
                    AxisGridLine()
                    AxisValueLabel().font(ContentFont.axis)
                }
            }
        case .bar, nil:
            Chart(points, id: \.index) { entry in
                BarMark(x: .value("", entry.point.label), y: .value("", entry.point.value))
                    .foregroundStyle(color(entry.point))
                    .cornerRadius(6)
                    .annotation(position: .top) {
                        if points.count <= 12 { Text(entry.point.text ?? "").font(ContentFont.axis).secondary() }
                    }
            }
            .chartXAxis {
                AxisMarks { value in
                    if let label = value.as(String.self), labels.contains(label) { AxisValueLabel().font(ContentFont.axis) }
                }
            }
            .chartYAxis(.hidden)
        }
    }
}

/// A table of a dashboard: as many rows as fit, then "+14 more".
struct TableTileView: View {
    let tile: TableTile
    @Environment(\.colorScheme) private var scheme

    private var columns: [TableColumn] { Array(tile.columns.prefix(8)) }

    /// Start-aligned columns (names) get twice the room of the others.
    private func widths(_ total: CGFloat) -> [CGFloat] {
        let weights = columns.map { $0.align.known == .end ? 1.0 : 2.0 }
        let spacing: CGFloat = 24 * CGFloat(max(0, columns.count - 1))
        let sum = weights.reduce(0, +)
        return weights.map { (total - spacing) * $0 / max(1, sum) }
    }

    var body: some View {
        GeometryReader { geometry in
            let widths = widths(geometry.size.width)
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 24) {
                    ForEach(Array(columns.enumerated()), id: \.offset) { index, column in
                        Text(column.name)
                            .font(ContentFont.meta.weight(.semibold))
                            .secondary()
                            .lineLimit(1)
                            .frame(width: widths[index], alignment: column.align.known == .end ? .trailing : .leading)
                    }
                }
                Divider()
                if tile.rows.isEmpty {
                    Text(L("No entries")).font(ContentFont.meta).secondary()
                } else {
                    FitStack(count: tile.rows.count, extra: max(0, tile.more ?? 0), spacing: 12, footerFont: ContentFont.meta) { index in
                        HStack(spacing: 24) {
                            ForEach(Array(columns.enumerated()), id: \.offset) { column, info in
                                let cell = column < tile.rows[index].cells.count ? tile.rows[index].cells[column] : nil
                                cellView(cell)
                                    .frame(width: widths[column], alignment: info.align.known == .end ? .trailing : .leading)
                            }
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            }
        }
    }

    @ViewBuilder private func cellView(_ cell: TableCell?) -> some View {
        if let cell {
            HStack(spacing: 10) {
                if let color = Color.palette(cell.color, scheme: scheme) {
                    Circle().fill(color).frame(width: 16, height: 16).accessibilityHidden(true)
                }
                Text(cell.text)
                    .strikethrough(cell.done)
                    .lineLimit(1)
                    .monospacedDigit()
            }
            .font(ContentFont.meta)
            .opacity(cell.done ? 0.65 : 1)
        } else {
            Text("")
        }
    }
}
