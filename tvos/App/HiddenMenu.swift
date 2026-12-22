import FlowplanCore
import SwiftUI
import UIKit

/// Holding the Menu (Back) button opens it: server, name, version and
/// "Pair again" with a question first. Menu closes it again.
struct HiddenMenu: View {
    let model: DisplayModel
    let close: () -> Void
    @State private var confirming = false

    var body: some View {
        VStack(alignment: .leading, spacing: 40) {
            Text(L("This display"))
                .font(TV.title)
            Grid(alignment: .leading, horizontalSpacing: 48, verticalSpacing: 20) {
                row(L("Server"), model.server?.label ?? "–")
                row(L("Name"), model.displayName.isEmpty ? "–" : model.displayName)
                row(L("Version"), "\(model.device.appVersion) (\(model.device.build))")
            }
            HStack(spacing: 40) {
                Button(L("Close"), action: close)
                if model.server != nil, model.phase == .display {
                    Button(L("Pair again"), role: .destructive) { confirming = true }
                }
            }
        }
        .padding(TV.margin * 2)
        .frame(minWidth: 1200, alignment: .leading)
        .alert(L("Pair this Apple TV again?"), isPresented: $confirming) {
            Button(L("Pair again"), role: .destructive) {
                close()
                Task { await model.pairAgain() }
            }
            Button(L("Cancel"), role: .cancel) {}
        } message: {
            Text(L("It signs out from the server and shows a new code. Someone in the administration then pairs it again."))
        }
    }

    private func row(_ label: String, _ value: String) -> some View {
        GridRow {
            Text(label)
                .font(TV.body)
                .secondary()
            Text(value)
                .font(TV.body)
        }
        .accessibilityElement(children: .combine)
    }
}

/// A long press of the Menu button anywhere in the window. A short press
/// still does what it always does (back, or to the home screen).
struct MenuLongPress: UIViewRepresentable {
    let action: @MainActor () -> Void

    func makeUIView(context: Context) -> PressView {
        let view = PressView()
        view.action = action
        return view
    }

    func updateUIView(_ view: PressView, context: Context) {
        view.action = action
    }

    final class PressView: UIView {
        var action: (@MainActor () -> Void)?

        private lazy var recognizer: UILongPressGestureRecognizer = {
            let recognizer = UILongPressGestureRecognizer(target: self, action: #selector(pressed(_:)))
            recognizer.allowedPressTypes = [NSNumber(value: UIPress.PressType.menu.rawValue)]
            recognizer.allowedTouchTypes = []
            recognizer.minimumPressDuration = 1.2
            return recognizer
        }()

        override func didMoveToWindow() {
            super.didMoveToWindow()
            recognizer.view?.removeGestureRecognizer(recognizer)
            window?.addGestureRecognizer(recognizer)
        }

        @objc private func pressed(_ recognizer: UILongPressGestureRecognizer) {
            if recognizer.state == .began { action?() }
        }
    }
}
