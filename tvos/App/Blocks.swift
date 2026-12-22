import FlowplanCore
import SwiftUI

// The text blocks and spans of §6, drawn natively. Used by pages,
// announcements, the welcome screen and text tiles, and by the slides of a
// presentation (block TV 5). `unsupported` says what is missing; a type this
// app does not know is left out without a word.

/// Sizes of the blocks, from the size of a paragraph.
struct BlockStyle: Sendable {
    var body: CGFloat
    /// The smallest size of small text and code (slides set smaller when
    /// they are very full, so that everything fits).
    var floor: CGFloat = 26

    static let regular = BlockStyle(body: 38)
    static let compact = BlockStyle(body: 31)
    /// Slides, read across a room.
    static let large = BlockStyle(body: 48)

    var paragraph: Font { .system(size: body) }
    var small: Font { .system(size: max(floor, body * 0.8)) }
    var code: Font { .system(size: max(floor, body * 0.85), design: .monospaced) }

    func heading(_ level: Int) -> Font {
        switch level {
        case 1: .system(size: body * 1.65, weight: .bold)
        case 2: .system(size: body * 1.35, weight: .bold)
        default: .system(size: body * 1.15, weight: .semibold)
        }
    }

    var spacing: CGFloat { body * 0.6 }
}

private struct BlockStyleKey: EnvironmentKey {
    static let defaultValue = BlockStyle.regular
}

extension EnvironmentValues {
    var blockStyle: BlockStyle {
        get { self[BlockStyleKey.self] }
        set { self[BlockStyleKey.self] = newValue }
    }
}

extension Block {
    /// Shown at all (unknown types disappear).
    var isShown: Bool {
        if case .unknown = self { false } else { true }
    }
}

/// Blocks one under the other, all of them.
struct BlocksView: View {
    let blocks: [Block]
    @Environment(\.blockStyle) private var style

    var body: some View {
        VStack(alignment: .leading, spacing: style.spacing) {
            ForEach(Array(blocks.filter(\.isShown).enumerated()), id: \.offset) { _, block in
                BlockView(block: block)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Blocks in calm pages (a document, an announcement).
struct PagedBlocks: View {
    let blocks: [Block]
    let page: Int
    var report: (Int) -> Void = { _ in }
    @Environment(\.blockStyle) private var style

    var body: some View {
        let shown = blocks.filter(\.isShown)
        PagedStack(count: shown.count, spacing: style.spacing, page: page, report: report) { index in
            BlockView(block: shown[index])
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// As many whole blocks as fit (a text tile): the rest is left out.
struct FittedBlocks: View {
    let blocks: [Block]
    @Environment(\.blockStyle) private var style

    var body: some View {
        let shown = blocks.filter(\.isShown)
        PagedStack(count: shown.count, spacing: style.spacing, page: 0) { index in
            BlockView(block: shown[index])
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

struct BlockView: View {
    let block: Block
    @Environment(\.blockStyle) private var style
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast

    var body: some View {
        switch block {
        case .heading(let level, let spans):
            SpansText(spans: spans)
                .font(style.heading(level))
                .accessibilityAddTraits(.isHeader)
        case .paragraph(let spans):
            SpansText(spans: spans)
                .font(style.paragraph)
        case .list(let ordered, let start, let items):
            ListBlock(ordered: ordered, start: start, items: items)
        case .quote(let blocks):
            HStack(alignment: .top, spacing: 24) {
                Capsule()
                    .fill(.secondary)
                    .frame(width: 6)
                BlocksView(blocks: blocks)
                    .italic()
            }
            .fixedSize(horizontal: false, vertical: true)
        case .callout(let color, let icon, let blocks):
            let tint = Color.palette(color, scheme: scheme) ?? .accentColor
            HStack(alignment: .top, spacing: 24) {
                if let icon, !icon.isEmpty {
                    Text(icon)
                        .font(style.heading(2))
                        .accessibilityHidden(true)
                }
                BlocksView(blocks: blocks)
            }
            .padding(style.body * 0.8)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(tint.opacity(scheme == .dark ? 0.22 : 0.14), in: RoundedRectangle(cornerRadius: 20))
            .overlay {
                if contrast == .increased { RoundedRectangle(cornerRadius: 20).strokeBorder(tint, lineWidth: 3) }
            }
        case .code(let text, _):
            Text(text)
                .font(style.code)
                .padding(style.body * 0.6)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(.quaternary, in: RoundedRectangle(cornerRadius: 16))
        case .image(let image):
            let aspect: CGFloat = (image.width ?? 0) > 0 && (image.height ?? 0) > 0 ? CGFloat(image.width! / image.height!) : 16 / 9
            RemoteImage(path: image.imageUrl, aspect: aspect, label: image.alt)
                .frame(maxHeight: style.body * 14)
                .frame(maxWidth: .infinity, alignment: .leading)
        case .table(let header, let rows):
            TableBlock(header: header, rows: rows)
        case .divider:
            Rectangle()
                .fill(.tertiary)
                .frame(height: 2)
                .padding(.vertical, style.body * 0.3)
                .accessibilityHidden(true)
        case .unsupported(let label):
            Label(label.isEmpty ? L("Something that cannot be shown here") : L("%@ cannot be shown here", label), systemImage: "eye.slash")
                .font(style.small)
                .secondary()
                .padding(.horizontal, style.body * 0.6)
                .padding(.vertical, style.body * 0.4)
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(.tertiary, style: StrokeStyle(lineWidth: 2, dash: [8, 6])))
        case .unknown:
            EmptyView()
        }
    }
}

/// Spans as one text: bold, italic, struck through, code and colours.
struct SpansText: View {
    let spans: [Span]
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        Text(SpansText.attributed(spans, scheme: scheme))
            .fixedSize(horizontal: false, vertical: true)
    }

    static func attributed(_ spans: [Span], scheme: ColorScheme) -> AttributedString {
        var result = AttributedString()
        for span in spans where !span.text.isEmpty {
            var part = AttributedString(span.text)
            var intent: InlinePresentationIntent = []
            if span.bold { intent.insert(.stronglyEmphasized) }
            if span.italic { intent.insert(.emphasized) }
            if span.code { intent.insert(.code) }
            if span.strike {
                intent.insert(.strikethrough)
                part.strikethroughStyle = .single
            }
            if !intent.isEmpty { part.inlinePresentationIntent = intent }
            if let color = Color.palette(span.color, scheme: scheme) { part.foregroundColor = color }
            result += part
        }
        return result
    }
}

private struct ListBlock: View {
    let ordered: Bool
    let start: Int?
    let items: [ListItem]
    @Environment(\.blockStyle) private var style

    var body: some View {
        let markers = ListMarker.markers(ordered: ordered, start: start, items: items)
        VStack(alignment: .leading, spacing: style.body * 0.3) {
            ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                HStack(alignment: .firstTextBaseline, spacing: style.body * 0.5) {
                    marker(markers[index])
                        .frame(minWidth: style.body * 1.1, alignment: .trailing)
                    SpansText(spans: item.spans)
                        .strikethrough(markers[index] == .check(true))
                        .opacity(markers[index] == .check(true) ? 0.7 : 1)
                }
                .font(style.paragraph)
                .padding(.leading, CGFloat(min(6, max(0, item.depth))) * style.body * 1.3)
                .accessibilityElement(children: .combine)
            }
        }
    }

    @ViewBuilder private func marker(_ marker: ListMarker) -> some View {
        switch marker {
        case .bullet(let depth):
            Text(depth % 2 == 0 ? "•" : "◦")
                .secondary()
        case .number(let number):
            Text("\(number).")
                .monospacedDigit()
                .secondary()
        case .check(let done):
            Image(systemName: done ? "checkmark.square.fill" : "square")
                .secondary()
                .accessibilityLabel(done ? L("Done") : L("Not done"))
        }
    }
}

private struct TableBlock: View {
    let header: Bool
    let rows: [[[Span]]]
    @Environment(\.blockStyle) private var style

    var body: some View {
        Grid(alignment: .leading, horizontalSpacing: style.body, verticalSpacing: style.body * 0.4) {
            ForEach(Array(rows.enumerated()), id: \.offset) { index, row in
                GridRow {
                    ForEach(Array(row.enumerated()), id: \.offset) { _, cell in
                        SpansText(spans: cell)
                            .font(style.small.weight(header && index == 0 ? .bold : .regular))
                    }
                }
                if header && index == 0 { Divider().gridCellUnsizedAxes(.horizontal) }
            }
        }
        .padding(style.body * 0.5)
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(.tertiary, lineWidth: 2))
    }
}
