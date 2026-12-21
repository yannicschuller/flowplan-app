// Android tablets, foldables and ChromeOS (flowplan#1469): the app in
// several windows and the keyboard shortcut overlay, as on the iPad
// (plugins/with-ipad.js). The work is modules/flowplan-android's (Windows.kt);
// this plugin puts it into the generated project:
//
// - FlowplanWindowActivity.kt next to MainActivity: a further window, the
//   same root component in the same JavaScript runtime with its id and page
//   as initial props ({ flowplanWindow: { scene, url } }, src/windows.ts).
//   In the manifest without intent filters (only the app starts it), a new
//   instance per window (launchMode standard; the module adds NEW_TASK,
//   MULTIPLE_TASK and LAUNCH_ADJACENT), resizable, and with the main
//   activity's configuration changes so resizing does not reload the page.
// - MainActivity: the module's WindowDelegate inside Expo's wrapper (the
//   one ReactHost is handed between the windows) and the page's shortcuts in
//   onProvideKeyboardShortcuts – the overlay of Meta + /.
const { AndroidConfig, withAndroidManifest, withDangerousMod, withMainActivity } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");

const WINDOW_ACTIVITY = "FlowplanWindowActivity";
const DONE = "app.flowplan.androidshell.WindowDelegate";
const DELEGATE = /object\s*:\s*DefaultReactActivityDelegate\(\s*this,\s*mainComponentName,\s*fabricEnabled\s*\)\s*\{\s*\}/;
const COMPONENT = /(\n\s*override fun getMainComponentName\(\): String = "main"\n)/;

const KEYBOARD_SHORTCUTS = `
  // The page's keyboard shortcuts in the overlay of Meta + / (plugins/with-android-windows.js).
  override fun onProvideKeyboardShortcuts(data: MutableList<android.view.KeyboardShortcutGroup>?, menu: android.view.Menu?, deviceId: Int) {
    super.onProvideKeyboardShortcuts(data, menu, deviceId)
    app.flowplan.androidshell.FlowplanWindows.provideKeyboardShortcuts(this, data)
  }
`;

function patchMainActivity(contents) {
  if (contents.includes(DONE)) return contents;
  if (!DELEGATE.test(contents) || !COMPONENT.test(contents))
    throw new Error("with-android-windows: MainActivity.kt is not Expo's template (no DefaultReactActivityDelegate or getMainComponentName).");
  return contents.replace(DELEGATE, `${DONE}(this, mainComponentName)`).replace(COMPONENT, `$1${KEYBOARD_SHORTCUTS}`);
}

function windowActivity(packageName) {
  return `package ${packageName}

import android.os.Bundle
import androidx.activity.OnBackPressedCallback

import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate

import expo.modules.ReactActivityDelegateWrapper

// A further window of the app (plugins/with-android-windows.js, modules/flowplan-android's
// Windows.kt): a page of the active profile's instance, beside the main window.
class ${WINDOW_ACTIVITY} : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // As MainActivity: React Native's views are made anew, the page comes from the intent.
    super.onCreate(null)
    // With the predictive back (enableOnBackInvokedCallback) Android 13 to 15 no longer call
    // onBackPressed, and React Native registers a callback of its own only from Android 16 on:
    // back would close the window instead of going back in its page.
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        // Off meanwhile: what React Native leaves to the system must not come here again.
        isEnabled = false
        onBackPressed()
        isEnabled = true
      }
    })
  }

  // Nothing left to go back to in the page: the window closes.
  override fun invokeDefaultOnBackPressed() = finish()

  override fun getMainComponentName(): String = "main"

  override fun createReactActivityDelegate(): ReactActivityDelegate {
    return ReactActivityDelegateWrapper(
      this,
      BuildConfig.IS_NEW_ARCHITECTURE_ENABLED,
      app.flowplan.androidshell.WindowDelegate(this, mainComponentName),
    )
  }
${KEYBOARD_SHORTCUTS}}
`;
}

function withWindowActivity(androidManifest, packageName) {
  const main = AndroidConfig.Manifest.getMainActivityOrThrow(androidManifest);
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest);
  const name = `.${WINDOW_ACTIVITY}`;
  const attributes = {
    "android:name": name,
    "android:exported": "false",
    "android:launchMode": "standard",
    // Tasks of their own: the launcher icon and links to the app go to the main activity's task,
    // never on top of a further window's.
    "android:taskAffinity": `${packageName}.window`,
    "android:theme": "@style/AppTheme",
    "android:resizeableActivity": "true",
  };
  for (const key of ["android:configChanges", "android:windowSoftInputMode", "android:screenOrientation"]) {
    if (main.$[key]) attributes[key] = main.$[key];
  }
  application.activity = [...(application.activity || []).filter((activity) => activity.$["android:name"] !== name), { $: attributes }];
  return androidManifest;
}

const withAndroidWindows = (config) => {
  const packageName = config.android?.package;
  if (!packageName) throw new Error("with-android-windows: android.package is missing");
  config = withMainActivity(config, (config) => {
    if (config.modResults.language !== "kt") throw new Error("with-android-windows: MainActivity is not Kotlin.");
    config.modResults.contents = patchMainActivity(config.modResults.contents);
    return config;
  });
  config = withDangerousMod(config, [
    "android",
    (config) => {
      const dir = path.join(config.modRequest.platformProjectRoot, "app/src/main/java", ...packageName.split("."));
      if (!fs.existsSync(path.join(dir, "MainActivity.kt"))) throw new Error(`with-android-windows: no MainActivity.kt in ${dir}`);
      fs.writeFileSync(path.join(dir, `${WINDOW_ACTIVITY}.kt`), windowActivity(packageName));
      return config;
    },
  ]);
  return withAndroidManifest(config, (config) => {
    config.modResults = withWindowActivity(config.modResults, packageName);
    return config;
  });
};

module.exports = withAndroidWindows;
module.exports.patchMainActivity = patchMainActivity;
module.exports.windowActivity = windowActivity;
module.exports.withWindowActivity = withWindowActivity;
module.exports.WINDOW_ACTIVITY = WINDOW_ACTIVITY;
