import FlowplanCore
import SwiftUI

// Long content never scrolls and never shrinks to fit: each element is
// measured at its width (hidden), then `Fit` decides what goes on a page
// (PagedStack) or how many fit before "+14 more" (FitStack).

/// Heights of every row at the width given, measured without being seen.
private struct Measure<Row: View>: View {
    let count: Int
    let width: CGFloat
    let row: (Int) -> Row
    let report: (Int, CGFloat) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(0..<count, id: \.self) { index in
                row(index)
                    .fixedSize(horizontal: false, vertical: true)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { report(index, $0) }
            }
        }
        .frame(width: max(1, width), alignment: .topLeading)
        .fixedSize(horizontal: false, vertical: true)
        .hidden()
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}

/// Rows packed into calm pages: page `page` (going round) is shown, the
/// number of pages goes to `report`.
struct PagedStack<Row: View>: View {
    let count: Int
    var spacing: CGFloat = 24
    let page: Int
    var report: (Int) -> Void = { _ in }
    @ViewBuilder let row: (Int) -> Row

    @State private var heights: [Int: CGFloat] = [:]
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        GeometryReader { geometry in
            let pages = ranges(available: geometry.size.height)
            let shown = pages.isEmpty ? 0..<count : pages[page % pages.count]
            ZStack(alignment: .topLeading) {
                Measure(count: count, width: geometry.size.width, row: row) { index, height in
                    if heights[index] != height { heights[index] = height }
                }
                VStack(alignment: .leading, spacing: spacing) {
                    ForEach(Array(shown), id: \.self) { row($0) }
                }
                .frame(width: geometry.size.width, alignment: .topLeading)
                .id(pages.isEmpty ? -1 : page % pages.count)
                .transition(.opacity)
            }
            .frame(width: geometry.size.width, height: geometry.size.height, alignment: .topLeading)
            .clipped()
            .animation(.easeInOut(duration: reduceMotion ? 0.3 : 0.6), value: pages.isEmpty ? -1 : page % pages.count)
            .onChange(of: pages.count, initial: true) { _, pages in report(max(1, pages)) }
        }
        // Rows that remain keep their heights (a row reports only when its
        // height changes, so clearing all would never be filled again);
        // rows that went away are forgotten.
        .onChange(of: count) { _, count in heights = heights.filter { $0.key < count } }
    }

    private func ranges(available: CGFloat) -> [Range<Int>] {
        guard count > 0, heights.count >= count, available > 0 else { return [] }
        let list = (0..<count).map { Double(heights[$0] ?? 0) }
        return Fit.pages(heights: list, available: Double(available), spacing: Double(spacing))
    }
}

/// As many rows as fit, then "+14 more" (what did not fit and what the
/// server counted beyond what it sent: `extra`).
struct FitStack<Row: View>: View {
    let count: Int
    var extra = 0
    var spacing: CGFloat = 16
    var footerFont: Font = TV.small
    @ViewBuilder let row: (Int) -> Row

    @State private var heights: [Int: CGFloat] = [:]
    @State private var footer: CGFloat = 0

    var body: some View {
        GeometryReader { geometry in
            let shown = fitting(available: geometry.size.height)
            let hidden = count - shown + extra
            ZStack(alignment: .topLeading) {
                Measure(count: count, width: geometry.size.width, row: row) { index, height in
                    if heights[index] != height { heights[index] = height }
                }
                MoreLabel(count: 99, font: footerFont)
                    .hidden()
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { footer = $0 }
                VStack(alignment: .leading, spacing: spacing) {
                    ForEach(0..<shown, id: \.self) { row($0) }
                    if hidden > 0 { MoreLabel(count: hidden, font: footerFont) }
                }
                .frame(width: geometry.size.width, alignment: .topLeading)
            }
            .frame(width: geometry.size.width, height: geometry.size.height, alignment: .topLeading)
            .clipped()
        }
        // Rows that remain keep their heights (a row reports only when its
        // height changes, so clearing all would never be filled again);
        // rows that went away are forgotten.
        .onChange(of: count) { _, count in heights = heights.filter { $0.key < count } }
    }

    private func fitting(available: CGFloat) -> Int {
        guard count > 0 else { return 0 }
        // Until everything is measured: what surely fits, nothing jumps.
        guard heights.count >= count else { return 0 }
        let list = (0..<count).map { Double(heights[$0] ?? 0) }
        // With `extra` the footer is there anyway: keep its room from the start.
        let room = extra > 0 ? Double(available - footer - spacing) : Double(available)
        return Fit.count(heights: list, available: room, spacing: Double(spacing), footer: extra > 0 ? 0 : Double(footer))
            .clamped(to: 0...count)
    }
}

extension Int {
    func clamped(to range: ClosedRange<Int>) -> Int { Swift.min(range.upperBound, Swift.max(range.lowerBound, self)) }
}

/// "+14 more" under a list that was cut.
struct MoreLabel: View {
    let count: Int
    var font: Font = TV.small

    var body: some View {
        Text(L("+%d more", count))
            .font(font.weight(.semibold))
            .secondary()
            .lineLimit(1)
    }
}

/// A list without anything in it: said quietly, in the middle.
struct EmptyNote: View {
    let text: String
    var icon = "tray"

    var body: some View {
        VStack(spacing: 20) {
            Image(systemName: icon)
                .font(.system(size: 64))
            Text(text)
                .font(TV.body)
        }
        .secondary()
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
    }
}
