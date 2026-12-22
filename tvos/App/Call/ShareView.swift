import FlowplanCore
import LiveKit
import SwiftUI

/// A laptop shares its screen (`state.share.active`, §8): full screen, view
/// only. A press of the remote shows "End sharing"; Back hides it again and
/// never leaves the app. The view connects again by itself with the newest
/// media of the state.
struct ShareView: View {
    let model: DisplayModel
    let share: ShareActive
    let local: Date

    @State private var viewer = ShareViewer()
    @State private var lastInput: Date?
    @FocusState private var focus: Bool

    private var controls: Bool { CallControls.visible(lastInput: lastInput, now: local) }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            if let track = viewer.track {
                SwiftUIVideoView(track, layoutMode: .fit)
                    .ignoresSafeArea()
                    .accessibilityLabel(L("Screen of %@", share.name ?? ""))
            } else {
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
                    if controls {
                        Button { model.stopShare() } label: {
                            Label(L("End sharing"), systemImage: "stop.fill")
                                .font(TV.body)
                                .padding(.horizontal, 10)
                        }
                        .buttonStyle(.bordered)
                        .focused($focus)
                        .accessibilityIdentifier("share.stop")
                    } else {
                        Button { lastInput = Date() } label: { Color.clear.frame(width: 1, height: 1) }
                            .buttonStyle(.plain)
                            .focused($focus)
                            .accessibilityLabel(L("Show the controls"))
                            .accessibilityIdentifier("share.wake")
                    }
                }
                .padding(TV.margin)
            }
        }
        .environment(\.colorScheme, .dark)
        .onMoveCommand { _ in lastInput = Date() }
        .onExitCommand { lastInput = controls ? .distantPast : Date() }
        .onAppear {
            lastInput = Date()
            focus = true
        }
        .onChange(of: controls) { _, _ in focus = true }
        .task(id: share.media?.token) {
            // Again every few seconds while the connection is gone.
            while !Task.isCancelled {
                await viewer.follow(model.state?.share?.active?.media ?? share.media)
                try? await Task.sleep(for: .seconds(5))
            }
        }
        .onDisappear {
            let viewer = viewer
            Task { await viewer.stop() }
        }
    }
}
