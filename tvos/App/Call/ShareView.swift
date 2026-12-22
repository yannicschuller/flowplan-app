import FlowplanCore
import LiveKit
import SwiftUI

/// A laptop shares its screen (`state.share.active`, §8): full screen, view
/// only. A press of the remote shows "End sharing"; Back hides it again and
/// never leaves the app. ShareLink connects, again when the connection is
/// gone and to the other room when another laptop shares.
struct ShareView: View {
    let model: DisplayModel
    let share: ShareActive
    let local: Date
    /// "Join" while the call of the running booking can be joined (§3),
    /// for 20 seconds; nil while it is not shown.
    var offer: Booking?
    /// A call could be joined: every press brings "Join" back.
    var offerPossible = false

    @State private var viewer = ShareViewer()
    @State private var lastInput: Date?
    @FocusState private var focus: Control?

    private enum Control: Hashable { case join, stop, wake }

    private var controls: Bool { CallControls.visible(lastInput: lastInput, now: local) }

    /// Any press: the controls, and "Join" where there is a call, come back.
    private func pressed() {
        lastInput = Date()
        if offerPossible { model.showJoinOffer() }
    }

    /// Where the focus goes: "End sharing", else "Join", else the button
    /// without a face that catches the next press.
    private var resting: Control { controls ? .stop : offer != nil ? .join : .wake }

    var body: some View {
        ZStack {
            if let track = viewer.track {
                // Placed on the screen itself: while the burn-in shift moves
                // everything, `ignoresSafeArea` does not reach every edge and
                // the picture would lose one. Above the transcription notice.
                GeometryReader { geometry in
                    let screen = UIScreen.main.bounds.size
                    let place = geometry.frame(in: .global)
                    let bottom = model.notes.transcribing ? place.maxY : screen.height
                    SwiftUIVideoView(track, layoutMode: .fit)
                        .frame(width: screen.width, height: bottom)
                        .position(x: screen.width / 2 - place.minX, y: bottom / 2 - place.minY)
                }
                .accessibilityLabel(L("Screen of %@", share.name ?? ""))
            }
            if viewer.track == nil {
                VStack(spacing: 28) {
                    ProgressView()
                    Text(L("Connecting to the shared screen …"))
                        .font(TV.headline)
                }
                .foregroundStyle(.white)
                .accessibilityElement(children: .combine)
            }
            VStack {
                Spacer()
                HStack(spacing: 32) {
                    Label(L("Screen of %@", share.name ?? ""), systemImage: "rectangle.on.rectangle")
                        .font(TV.body.weight(.semibold))
                        .foregroundStyle(.white)
                        .padding(.horizontal, 24)
                        .padding(.vertical, 14)
                        .background(.black.opacity(0.6), in: Capsule())
                    Spacer()
                    if offer != nil {
                        JoinCorner { model.joinFromOffer() }
                            .focused($focus, equals: .join)
                            .transition(.opacity)
                    }
                    if controls {
                        Button { model.stopShare() } label: {
                            Label(L("End sharing"), systemImage: "stop.fill")
                                .font(TV.body)
                                .padding(.horizontal, 10)
                        }
                        .buttonStyle(.bordered)
                        .focused($focus, equals: .stop)
                        .accessibilityIdentifier("share.stop")
                    } else if offer == nil {
                        Button { pressed() } label: { Color.clear.frame(width: 1, height: 1) }
                            .buttonStyle(NoFace())
                            .focusEffectDisabled()
                            .focused($focus, equals: .wake)
                            .accessibilityLabel(L("Show the controls"))
                            .accessibilityIdentifier("share.wake")
                    }
                }
                .padding(TV.margin)
            }
        }
        .background { Color.black.padding(-200).ignoresSafeArea() }
        .environment(\.colorScheme, .dark)
        .onMoveCommand { _ in pressed() }
        .onExitCommand {
            if controls {
                lastInput = .distantPast
            } else {
                pressed()
            }
        }
        .onAppear {
            lastInput = Date()
            focus = resting
        }
        .onChange(of: resting) { _, next in focus = next }
        // Another id is another laptop; a new token for the same one is not.
        .task(id: share.id) { await viewer.follow(model) }
        .onDisappear {
            let viewer = viewer
            Task { await viewer.disconnect() }
        }
    }
}

/// Not even the focus shows: the plain style draws a pill over the picture.
private struct NoFace: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { configuration.label }
}
