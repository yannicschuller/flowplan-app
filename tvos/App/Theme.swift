import FlowplanCore
import SwiftUI

/// Sizes for reading from three metres: tvOS's own text styles are already
/// large; these are for what has to be read across a room.
enum TV {
    static let hero = Font.system(size: 120, weight: .bold, design: .rounded)
    static let code = Font.system(size: 132, weight: .bold, design: .monospaced)
    static let title = Font.system(size: 76, weight: .bold)
    static let headline = Font.system(size: 48, weight: .semibold)
    static let body = Font.system(size: 38)
    static let small = Font.system(size: 29)

    /// Extra room inside the safe area, which already keeps clear of the
    /// TV's overscan.
    static let margin: CGFloat = 40

    static let brand = Color(red: 0x41 / 255, green: 0x46 / 255, blue: 0xE6 / 255)
}

extension Color {
    /// The server's accent (`brand.accent`), else Flowplan's.
    init(accent: String?) {
        if let rgb = HexColor.parse(accent) {
            self = Color(red: rgb.red, green: rgb.green, blue: rgb.blue)
        } else {
            self = TV.brand
        }
    }

    /// A colour of Flowplan's palette, light or dark; null or unknown is none.
    static func palette(_ name: ColorName, scheme: ColorScheme) -> Color? {
        let dark = scheme == .dark
        switch name.known {
        case .gray: return dark ? Color(white: 0.62) : Color(white: 0.42)
        case .brown: return dark ? Color(red: 0.78, green: 0.6, blue: 0.47) : Color(red: 0.55, green: 0.37, blue: 0.24)
        case .orange: return dark ? Color(red: 1, green: 0.62, blue: 0.3) : Color(red: 0.85, green: 0.42, blue: 0.05)
        case .yellow: return dark ? Color(red: 1, green: 0.84, blue: 0.3) : Color(red: 0.7, green: 0.55, blue: 0)
        case .green: return dark ? Color(red: 0.38, green: 0.84, blue: 0.5) : Color(red: 0.1, green: 0.55, blue: 0.25)
        case .blue: return dark ? Color(red: 0.42, green: 0.62, blue: 1) : Color(red: 0.15, green: 0.38, blue: 0.86)
        case .purple: return dark ? Color(red: 0.72, green: 0.55, blue: 1) : Color(red: 0.48, green: 0.25, blue: 0.82)
        case .pink: return dark ? Color(red: 1, green: 0.5, blue: 0.75) : Color(red: 0.82, green: 0.2, blue: 0.5)
        case .red: return dark ? Color(red: 1, green: 0.42, blue: 0.4) : Color(red: 0.8, green: 0.15, blue: 0.15)
        case nil: return nil
        }
    }
}

/// Secondary text that becomes primary with "Increase Contrast".
struct Secondary: ViewModifier {
    @Environment(\.colorSchemeContrast) private var contrast
    func body(content: Self.Content) -> some View {
        content.foregroundStyle(contrast == .increased ? AnyShapeStyle(.primary) : AnyShapeStyle(.secondary))
    }
}

extension View {
    func secondary() -> some View { modifier(Secondary()) }
}

/// Times as the server wants them: its zone, its language, 12 or 24 hours.
@MainActor
struct Clock {
    let zone: TimeZone
    let hour12: Bool

    init(state: DisplayState?) {
        zone = state?.zone.flatMap(TimeZone.init(identifier:)) ?? .current
        hour12 = state?.hour12 ?? false
    }

    func time(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.timeZone = zone
        formatter.locale = Strings.locale
        formatter.dateFormat = hour12 ? "h:mm a" : "HH:mm"
        return formatter.string(from: date)
    }
}
