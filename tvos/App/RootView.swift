import FlowplanCore
import SwiftUI

struct RootView: View {
    let model: DisplayModel
    @State private var menuShown = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            content
                .modifier(BurnInShift(active: model.phase == .display))
        }
        .preferredColorScheme(scheme)
        .tint(Color(accent: model.state?.brand?.accent))
        .background(MenuLongPress { if model.phase != .starting { menuShown = true } })
        .sheet(isPresented: $menuShown) {
            HiddenMenu(model: model) { menuShown = false }
        }
        .onChange(of: model.state?.lang, initial: true) { _, lang in
            Strings.use(model.phase == .display ? lang : nil)
        }
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.35), value: phaseKey)
    }

    @ViewBuilder private var content: some View {
        switch model.phase {
        case .starting:
            Color.clear
        case .setup(let address, let problem):
            SetupView(model: model, address: address, problem: problem)
                .transition(.opacity)
        case .pairing(let screen):
            PairingView(model: model, screen: screen)
                .transition(.opacity)
        case .display:
            DisplayView(model: model)
                .transition(.opacity)
        }
    }

    private var phaseKey: String {
        switch model.phase {
        case .starting: "starting"
        case .setup: "setup"
        case .pairing: "pairing"
        case .display: "display"
        }
    }

    private var scheme: ColorScheme? {
        guard model.phase == .display else { return .dark }
        switch model.state?.appearance.known {
        case .light: return .light
        case .dark: return .dark
        default: return nil
        }
    }
}

/// Moves everything by a few points every three minutes, against burn-in.
/// Too small and too slow to notice; no animation, it simply jumps.
struct BurnInShift: ViewModifier {
    let active: Bool

    func body(content: Self.Content) -> some View {
        TimelineView(.periodic(from: .now, by: 30)) { context in
            let shift = active ? PixelShift.offset(at: context.date) : (x: 0.0, y: 0.0)
            content.offset(x: shift.x, y: shift.y)
        }
    }
}
