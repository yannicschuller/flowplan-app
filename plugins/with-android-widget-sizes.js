// Android: how far each home screen widget can be made smaller (and larger)
// than the size it is added with. react-native-android-widget writes the
// provider XML (res/xml/widgetprovider_<name>.xml) with minWidth, minHeight,
// targetCell* and maxResize*, but no minResizeWidth/minResizeHeight – so a
// widget could not shrink below the size it was added with. This adds them
// (Android 12+ also reads targetCellWidth/Height; before that minWidth and
// minHeight are the default size).
//
// It also moves the widget picker's pictures (previewImage) from drawable/ to
// drawable-xxhdpi/: they are drawn at 3× (scripts/widget-previews.mts), and
// in drawable/ Android would enlarge them by the screen's density once more
// in the launcher's memory.
//
// And the widgets' settings (an activity of their own, src/screens/WidgetConfig.tsx)
// treat the keyboard as the app's window does (adjustResize): without it
// Android may push the whole screen up while one searches, until the screen
// has made room for the keyboard itself. Their activity gives the app's
// ReactHost back when it closes (settingsActivity below).
//
// Listed before react-native-android-widget in app.config.ts: mods run
// last-added first, so this runs after it has written the files.
const { withAndroidManifest, withDangerousMod } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");

const DP = /^\d{1,4}dp$/;

// sizes: { [widgetName]: { minResizeWidth: "110dp", minResizeHeight: "40dp" } }
function patch(xml, size) {
  let out = xml.replace(/\s+android:minResize(Width|Height)="[^"]*"/g, "");
  const attributes = [];
  if (DP.test(size.minResizeWidth ?? "")) attributes.push(`android:minResizeWidth="${size.minResizeWidth}"`);
  if (DP.test(size.minResizeHeight ?? "")) attributes.push(`android:minResizeHeight="${size.minResizeHeight}"`);
  if (!attributes.length) return out;
  if (!out.includes("<appwidget-provider")) throw new Error("with-android-widget-sizes: no <appwidget-provider> in the widget's XML");
  return out.replace(/<appwidget-provider\b/, `<appwidget-provider\n    ${attributes.join("\n    ")}`);
}

function movePreview(res, name) {
  const from = path.join(res, "drawable", `${name.toLowerCase()}_preview.webp`);
  if (!fs.existsSync(from)) return;
  const dir = path.join(res, "drawable-xxhdpi");
  fs.mkdirSync(dir, { recursive: true });
  fs.renameSync(from, path.join(dir, path.basename(from)));
}

function resizeSettings(manifest) {
  const activity = manifest.manifest.application?.[0]?.activity?.find((each) => each.$["android:name"] === ".WidgetConfigurationActivity");
  if (!activity) throw new Error("with-android-widget-sizes: .WidgetConfigurationActivity is missing (list this plugin before react-native-android-widget)");
  activity.$["android:windowSoftInputMode"] = "adjustResize";
  return manifest;
}

// The settings' activity runs in the app's ReactHost: with the module's delegate
// (modules/flowplan-android, Windows.kt) it gives it back when it closes.
const settingsActivity = (packageName) => `package ${packageName};

import app.flowplan.androidshell.GuestDelegate;
import com.facebook.react.ReactActivityDelegate;
import com.reactnativeandroidwidget.RNWidgetConfigurationActivity;

// The settings of a home screen widget (plugins/with-android-widget-sizes.js).
public class WidgetConfigurationActivity extends RNWidgetConfigurationActivity {
  @Override
  protected ReactActivityDelegate createReactActivityDelegate() {
    return new GuestDelegate(this, getMainComponentName(), super.createReactActivityDelegate());
  }
}
`;

const withSettingsActivity = (config) =>
  withDangerousMod(config, [
    "android",
    (config) => {
      const packageName = config.android.package;
      const file = path.join(config.modRequest.platformProjectRoot, "app", "src", "main", "java", ...packageName.split("."), "WidgetConfigurationActivity.java");
      if (!fs.existsSync(file)) throw new Error("with-android-widget-sizes: WidgetConfigurationActivity.java is missing (list this plugin before react-native-android-widget)");
      fs.writeFileSync(file, settingsActivity(packageName));
      return config;
    },
  ]);

const withResizedSettings = (config) =>
  withAndroidManifest(config, (config) => {
    resizeSettings(config.modResults);
    return config;
  });

const withSizes = (config, sizes) =>
  withDangerousMod(config, [
    "android",
    (config) => {
      const res = path.join(config.modRequest.platformProjectRoot, "app", "src", "main", "res");
      for (const [name, size] of Object.entries(sizes)) {
        const file = path.join(res, "xml", `widgetprovider_${name.toLowerCase()}.xml`);
        if (!fs.existsSync(file)) throw new Error(`with-android-widget-sizes: ${path.basename(file)} is missing (list this plugin before react-native-android-widget)`);
        fs.writeFileSync(file, patch(fs.readFileSync(file, "utf8"), size));
        movePreview(res, name);
      }
      return config;
    },
  ]);

module.exports = (config, sizes = {}) => withSettingsActivity(withResizedSettings(withSizes(config, sizes)));
module.exports.patch = patch;
module.exports.resizeSettings = resizeSettings;
module.exports.settingsActivity = settingsActivity;
module.exports.movePreview = movePreview;
