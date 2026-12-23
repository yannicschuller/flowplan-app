// Calls (flowplan#955): what the generated projects need besides
// modules/flowplan-calls' own manifest and podspec.
//
// iOS: the background modes "voip" (PushKit rings – Apple requires it for
// VoIP pushes) and "audio" (the call's sound with the screen locked or the
// app in the background; CallKit holds the audio session).
// Android: the main activity may go into picture in picture (a video call
// in a small window over other apps) and keeps running when it does (the
// configuration changes of the small window do not restart it). It shows
// over the lock screen only while a call rings (modules/flowplan-calls sets
// that on the activity itself – never for the app as a whole).
const { AndroidConfig, withAndroidManifest, withInfoPlist } = require("expo/config-plugins");

const BACKGROUND_MODES = ["voip", "audio"];
// fontScale: a new system text size does not restart it either, so the page
// that is open stays (flowplan#1570; src/text-scale.ts hands the size on).
const CONFIG_CHANGES = ["keyboard", "keyboardHidden", "orientation", "screenSize", "smallestScreenSize", "screenLayout", "uiMode", "fontScale"];

function withBackgroundModes(infoPlist) {
  const modes = new Set(infoPlist.UIBackgroundModes || []);
  for (const mode of BACKGROUND_MODES) modes.add(mode);
  return { ...infoPlist, UIBackgroundModes: [...modes] };
}

function withCallActivity(androidManifest) {
  const activity = AndroidConfig.Manifest.getMainActivityOrThrow(androidManifest);
  activity.$["android:supportsPictureInPicture"] = "true";
  activity.$["android:resizeableActivity"] = "true";
  const changes = new Set(String(activity.$["android:configChanges"] || "").split("|").filter(Boolean));
  for (const change of CONFIG_CHANGES) changes.add(change);
  activity.$["android:configChanges"] = [...changes].join("|");
  return androidManifest;
}

const withCalls = (config) => {
  config = withInfoPlist(config, (config) => {
    config.modResults = withBackgroundModes(config.modResults);
    return config;
  });
  return withAndroidManifest(config, (config) => {
    config.modResults = withCallActivity(config.modResults);
    return config;
  });
};

module.exports = withCalls;
module.exports.withBackgroundModes = withBackgroundModes;
module.exports.withCallActivity = withCallActivity;
module.exports.BACKGROUND_MODES = BACKGROUND_MODES;
