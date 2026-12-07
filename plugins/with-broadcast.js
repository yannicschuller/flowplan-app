// iOS: screen sharing in calls (flowplan#955) – a ReplayKit broadcast
// upload extension of its own (target FlowplanBroadcast, bundle ID
// <app>.broadcast) in the App Group shared with the app. The person starts
// it from the call screen's broadcast picker; it sends the screen's frames
// to the app through a Unix socket in the App Group's container, where
// @livekit/react-native-webrtc's screen capturer reads them
// (getDisplayMedia) – the pattern of react-native-webrtc and LiveKit React
// Native. The app publishes them as the call's screen: through LiveKit when
// the instance has a media server, else to every peer of the WebRTC mesh
// (in a call of up to three people; from four the mesh sends a smaller
// screen, from seven none – Flowplan's call sizes).
//
// - plugins/broadcast/*.swift → ios/FlowplanBroadcast with Info.plist
//   (com.apple.broadcast-services-upload, the sample-buffer mode, the App
//   Group) and the entitlements (App Group), embedded in the app;
// - the app's Info.plist: RTCAppGroupIdentifier (where the socket is) and
//   RTCScreenSharingExtension (the extension the picker preselects), read by
//   @livekit/react-native-webrtc.
// A new App ID and profile: fastlane/Fastfile IOS_TARGETS.
const { withDangerousMod, withInfoPlist, withXcodeProject } = require("expo/config-plugins");
const plist = require("@expo/plist").default;
const fs = require("node:fs");
const path = require("node:path");
const { addExtensionTarget } = require("./extension-target");

const TARGET = "FlowplanBroadcast";
const SOURCES = path.join(__dirname, "broadcast");

const swiftFiles = () => fs.readdirSync(SOURCES).filter((f) => f.endsWith(".swift")).sort();

function infoPlist(appGroup) {
  return plist.build({
    CFBundleDevelopmentRegion: "en",
    CFBundleDisplayName: "Flowplan",
    CFBundleExecutable: "$(EXECUTABLE_NAME)",
    CFBundleIdentifier: "$(PRODUCT_BUNDLE_IDENTIFIER)",
    CFBundleInfoDictionaryVersion: "6.0",
    CFBundleName: "$(PRODUCT_NAME)",
    CFBundlePackageType: "XPC!",
    CFBundleShortVersionString: "$(MARKETING_VERSION)",
    CFBundleVersion: "$(CURRENT_PROJECT_VERSION)",
    // Where the app's screen capturer listens (SampleHandler.swift).
    FlowplanAppGroup: appGroup,
    NSExtension: {
      NSExtensionPointIdentifier: "com.apple.broadcast-services-upload",
      NSExtensionPrincipalClass: "$(PRODUCT_MODULE_NAME).SampleHandler",
      RPBroadcastProcessMode: "RPBroadcastProcessModeSampleBuffer",
    },
  });
}

const entitlements = (appGroup) => plist.build({ "com.apple.security.application-groups": [appGroup] });

// What @livekit/react-native-webrtc reads from the app's Info.plist.
function withAppKeys(infoPlist, { appGroup, bundleIdentifier }) {
  return { ...infoPlist, RTCAppGroupIdentifier: appGroup, RTCScreenSharingExtension: bundleIdentifier };
}

const withBroadcastFiles = (config, { appGroup }) =>
  withDangerousMod(config, [
    "ios",
    (config) => {
      const dir = path.join(config.modRequest.platformProjectRoot, TARGET);
      fs.mkdirSync(dir, { recursive: true });
      for (const file of swiftFiles()) fs.copyFileSync(path.join(SOURCES, file), path.join(dir, file));
      fs.writeFileSync(path.join(dir, "Info.plist"), infoPlist(appGroup));
      fs.writeFileSync(path.join(dir, `${TARGET}.entitlements`), entitlements(appGroup));
      return config;
    },
  ]);

const withBroadcastTarget = (config, { bundleIdentifier, deploymentTarget }) =>
  withXcodeProject(config, (config) => {
    addExtensionTarget(config.modResults, { target: TARGET, bundleIdentifier, deploymentTarget, sources: swiftFiles(), files: [`${TARGET}.entitlements`], config });
    return config;
  });

module.exports = (config, options) => {
  config = withInfoPlist(config, (config) => {
    config.modResults = withAppKeys(config.modResults, options);
    return config;
  });
  return withBroadcastTarget(withBroadcastFiles(config, options), options);
};
module.exports.TARGET = TARGET;
module.exports.infoPlist = infoPlist;
module.exports.withAppKeys = withAppKeys;
