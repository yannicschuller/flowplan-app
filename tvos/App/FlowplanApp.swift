import FlowplanCore
import SwiftUI
import UIKit

@main
struct FlowplanApp: App {
    @State private var model = DisplayModel(device: .current, allowLocalHTTP: FlowplanApp.allowLocalHTTP)
    @State private var media = CallMedia()
    @Environment(\.scenePhase) private var scenePhase

    /// Plain http to the local network only in a debug build (the mock).
    static var allowLocalHTTP: Bool {
        #if DEBUG
            true
        #else
            false
        #endif
    }

    var body: some Scene {
        WindowGroup {
            RootView(model: model)
                .environment(media)
                .onAppear {
                    media.attach(to: model.call)
                    model.start()
                    #if DEBUG
                        // UI tests and screenshots: `-FlowplanServer <address>`
                        // pairs with that server (the mock) without typing.
                        if case .setup = model.phase, let server = UserDefaults.standard.string(forKey: "FlowplanServer") {
                            model.submit(address: server)
                        }
                    #endif
                }
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active { model.becameActive() }
                    // Standby or the home screen: the room leaves its call (§8).
                    if phase == .background { Task { await model.enteredBackground() } }
                }
                .onChange(of: model.keepsAwake, initial: true) { _, awake in
                    // No screen saver while something is shown.
                    UIApplication.shared.isIdleTimerDisabled = awake
                }
        }
    }
}

extension DeviceInfo {
    @MainActor static var current: DeviceInfo {
        let bundle = Bundle.main
        let os = ProcessInfo.processInfo.operatingSystemVersion
        return DeviceInfo(
            model: "Apple TV (\(hardware))",
            appVersion: bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0",
            build: bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "0",
            osVersion: "\(os.majorVersion).\(os.minorVersion)" + (os.patchVersion > 0 ? ".\(os.patchVersion)" : ""),
            lang: Strings.deviceLanguage
        )
    }

    /// AppleTV14,1 and the like; the simulator names the one it imitates.
    private static var hardware: String {
        if let simulated = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] { return simulated }
        var info = utsname()
        uname(&info)
        return withUnsafeBytes(of: &info.machine) { raw in
            String(decoding: raw.prefix { $0 != 0 }, as: UTF8.self)
        }
    }
}
