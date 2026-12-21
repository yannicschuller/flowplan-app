// Android: Google Assistant's App Actions, several windows and the keyboard
// shortcut overlay (flowplan#1469).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { assistantFeature, assistantRequest } from "../src/android/assistant";
import { androidShortcuts, hasBackFocus } from "../src/android/tablet";
import { keyCommandsFrom } from "../src/ipad";
import { windowRegistry } from "../src/windows";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const { shortcutsXml, APP_ACTIONS } = require("../plugins/with-android-extras") as {
  shortcutsXml: (pkg: string) => string;
  APP_ACTIONS: { intent: string; template: string; parameters: Record<string, string> }[];
};
const windowsPlugin = require("../plugins/with-android-windows") as {
  patchMainActivity: (contents: string) => string;
  windowActivity: (pkg: string) => string;
  withWindowActivity: (manifest: unknown, packageName: string) => { manifest: { application: { activity: { $: Record<string, string> }[] }[] } };
  WINDOW_ACTIVITY: string;
};

test("App Actions: a note with the spoken text, the search, the app's features", () => {
  assert.deepEqual(assistantRequest("flowplan://assistant/note?text=Call%20the%20plumber%20tomorrow"), {
    kind: "capture",
    request: { mode: "note", text: "Call the plumber tomorrow" },
  });
  // Without text: the empty sheet; control characters and long text are cut.
  assert.deepEqual(assistantRequest("flowplan://assistant/note"), { kind: "capture", request: { mode: "note" } });
  const long = assistantRequest(`flowplan://assistant/note?text=${encodeURIComponent(`a\u0000b\n${"x".repeat(400)}`)}`);
  assert.equal(long?.kind, "capture");
  assert.equal(long?.kind === "capture" && long.request.text?.length, 300);
  assert.ok(long?.kind === "capture" && long.request.text?.startsWith("a b x"));
  assert.deepEqual(assistantRequest("flowplan://assistant/search?q=Quartals%C2%ADbericht%20%26%20Budget"), {
    kind: "open",
    path: `/#search=${encodeURIComponent("Quartals\u00adbericht & Budget")}`,
  });
  assert.deepEqual(assistantRequest("flowplan://assistant/search?q=%20"), { kind: "open", path: "/#search" });
  // Only the app's own links and paths.
  assert.equal(assistantRequest("flowplan://assistant/delete?all=1"), null);
  assert.equal(assistantRequest("flowplan://open?path=%2F"), null);
  assert.equal(assistantRequest("https://assistant/note?text=x"), null);
  assert.equal(assistantRequest("not a link"), null);
});

test("App Actions: \"Open … in Flowplan\" in the app's languages", () => {
  const capture = (mode: string) => ({ kind: "capture", request: { mode } });
  const open = (path: string) => ({ kind: "open", path });
  assert.deepEqual(assistantFeature("new task"), capture("task"));
  assert.deepEqual(assistantFeature("Neue Aufgabe"), capture("task"));
  assert.deepEqual(assistantFeature("nouvelle tâche"), capture("task"));
  assert.deepEqual(assistantFeature("nueva tarea"), capture("task"));
  assert.deepEqual(assistantFeature("新任务"), capture("task"));
  assert.deepEqual(assistantFeature("my tasks"), open("/#tasks"));
  assert.deepEqual(assistantFeature("Aufgaben"), open("/#tasks"));
  assert.deepEqual(assistantFeature("задачи"), open("/#tasks"));
  assert.deepEqual(assistantFeature("Notiz"), capture("note"));
  assert.deepEqual(assistantFeature("voice note"), capture("voice"));
  assert.deepEqual(assistantFeature("Posteingang"), open("/#inbox"));
  assert.deepEqual(assistantFeature("inbox"), open("/#inbox"));
  assert.deepEqual(assistantFeature("Karteikarten"), open("/#study"));
  assert.deepEqual(assistantFeature("search"), open("/#search"));
  assert.deepEqual(assistantFeature("settings of the moon"), open("/"));
  assert.deepEqual(assistantFeature(null), open("/"));
  assert.deepEqual(assistantRequest("flowplan://assistant/open?feature=new%20task"), capture("task"));
});

test("App Actions: the built-in intents in the shortcuts XML, beside the static shortcuts", () => {
  const xml = shortcutsXml("app.flowplan.mobile");
  assert.deepEqual(
    APP_ACTIONS.map((a) => a.intent),
    ["actions.intent.CREATE_THING", "actions.intent.GET_THING", "actions.intent.OPEN_APP_FEATURE"],
  );
  for (const action of APP_ACTIONS) {
    assert.match(xml, new RegExp(`<capability android:name="${action.intent.replace(/\./g, "\\.")}">`));
    assert.ok(xml.includes(`<url-template android:value="${action.template}" />`), action.template);
    for (const [name, key] of Object.entries(action.parameters)) {
      assert.ok(xml.includes(`<parameter android:name="${name}" android:key="${key}" />`), name);
      // Every parameter has its place in the link.
      assert.match(action.template, new RegExp(`\\{\\?${key}\\}$`));
    }
    // Each link is one the app knows.
    assert.ok(assistantRequest(action.template.replace(/\{\?(\w+)\}$/, "?$1=x")), action.template);
  }
  assert.equal((xml.match(/<capability /g) ?? []).length, 3);
  assert.equal((xml.match(/<shortcut\n/g) ?? []).length, 2, "the static shortcuts stay");
  assert.ok(xml.indexOf("<capability") < xml.indexOf("<shortcut\n"));
  assert.equal((xml.match(/android:targetClass="app\.flowplan\.mobile\.MainActivity"/g) ?? []).length, 5);
});

test("the keyboard overlay lists each of the page's shortcuts once, with Android's names for keys", () => {
  const commands = keyCommandsFrom([
    { action: "search", title: "Search and commands", input: "k", modifiers: ["control"] },
    { action: "search", title: "Search and commands", input: "p", modifiers: ["control"], hidden: true },
    { action: "send", title: "Send", input: "\r", modifiers: ["control"] },
    { action: "present", title: "Present", input: "f5", modifiers: ["control", "shift"] },
    { action: "moveUp", title: "Up", input: "up", modifiers: ["alternate", "shift"] },
  ]);
  assert.deepEqual(androidShortcuts(commands), [
    { title: "Search and commands", key: "k", modifiers: ["control"] },
    { title: "Send", key: "enter", modifiers: ["control"] },
    { title: "Present", key: "f5", modifiers: ["control", "shift"] },
    { title: "Up", key: "up", modifiers: ["alternate", "shift"] },
  ]);
  // Every name the overlay is given is one the native side knows.
  const kotlin = read("modules/flowplan-android/android/src/main/java/app/flowplan/androidshell/Windows.kt");
  for (const key of ["up", "down", "left", "right", "escape", "pageUp", "pageDown", "home", "end", "delete", "enter", "tab", "space", "backspace"])
    assert.ok(kotlin.includes(`"${key}" to KeyEvent.`), key);
  assert.match(kotlin, /"f\$it" to KeyEvent\.KEYCODE_F1/);
});

test("back goes to the window with the focus; before any had it, to the main window", () => {
  const main = { scene: null, main: true };
  const page = { scene: "c0ffee", main: false };
  assert.equal(hasBackFocus(undefined, main), true);
  assert.equal(hasBackFocus(undefined, page), false);
  assert.equal(hasBackFocus(null, main), true);
  assert.equal(hasBackFocus(null, page), false);
  assert.equal(hasBackFocus("c0ffee", page), true);
  assert.equal(hasBackFocus("c0ffee", main), false);
});

test("the windows plugin: MainActivity gets the delegate and the overlay, a window activity beside it", () => {
  const template = read("test/fixtures/expo-main-activity.kt.txt");
  const patched = windowsPlugin.patchMainActivity(template);
  assert.match(patched, /ReactActivityDelegateWrapper\(\s*this,\s*BuildConfig\.IS_NEW_ARCHITECTURE_ENABLED,\s*app\.flowplan\.androidshell\.WindowDelegate\(this, mainComponentName\)\)/);
  assert.doesNotMatch(patched, /object\s*:\s*DefaultReactActivityDelegate/);
  assert.match(patched, /override fun onProvideKeyboardShortcuts\(data: MutableList<android\.view\.KeyboardShortcutGroup>\?/);
  assert.match(patched, /FlowplanWindows\.provideKeyboardShortcuts\(this, data\)/);
  // Once only, and a template it does not know stops the build.
  assert.equal(windowsPlugin.patchMainActivity(patched), patched);
  assert.throws(() => windowsPlugin.patchMainActivity("class MainActivity : ReactActivity() {}"), /not Expo's template/);

  const activity = windowsPlugin.windowActivity("app.flowplan.mobile");
  assert.match(activity, /^package app\.flowplan\.mobile\n/);
  assert.match(activity, new RegExp(`class ${windowsPlugin.WINDOW_ACTIVITY} : ReactActivity\\(\\)`));
  assert.match(activity, /override fun getMainComponentName\(\): String = "main"/);
  assert.match(activity, /WindowDelegate\(this, mainComponentName\)/);
  assert.match(activity, /onProvideKeyboardShortcuts/);
  // Back reaches the page also where React Native registers no callback (Android 13 to 15).
  assert.match(activity, /onBackPressedDispatcher\.addCallback\(this, object : OnBackPressedCallback\(true\)/);
  assert.match(activity, /override fun invokeDefaultOnBackPressed\(\) = finish\(\)/);
  // The module starts the class by this name, next to MainActivity.
  const kotlin = read("modules/flowplan-android/android/src/main/java/app/flowplan/androidshell/Windows.kt");
  assert.ok(kotlin.includes(`WINDOW_CLASS = "${windowsPlugin.WINDOW_ACTIVITY}"`));
  assert.match(kotlin, /FLAG_ACTIVITY_NEW_TASK or Intent\.FLAG_ACTIVITY_MULTIPLE_TASK or Intent\.FLAG_ACTIVITY_LAUNCH_ADJACENT/);

  const manifest = {
    manifest: {
      application: [
        {
          $: { "android:name": ".MainApplication" },
          activity: [
            {
              $: { "android:name": ".MainActivity", "android:configChanges": "keyboard|orientation|screenSize", "android:windowSoftInputMode": "adjustResize", "android:launchMode": "singleTask" },
              "intent-filter": [{ action: [{ $: { "android:name": "android.intent.action.MAIN" } }], category: [{ $: { "android:name": "android.intent.category.LAUNCHER" } }] }],
            },
          ],
        },
      ],
    },
  };
  const once = windowsPlugin.withWindowActivity(manifest, "app.flowplan.mobile");
  const twice = windowsPlugin.withWindowActivity(once, "app.flowplan.mobile");
  const activities = twice.manifest.application[0].activity;
  assert.equal(activities.length, 2);
  const window = activities[1] as { $: Record<string, string>; "intent-filter"?: unknown };
  assert.deepEqual(window.$, {
    "android:name": ".FlowplanWindowActivity",
    "android:exported": "false",
    "android:launchMode": "standard",
    "android:taskAffinity": "app.flowplan.mobile.window",
    "android:theme": "@style/AppTheme",
    "android:resizeableActivity": "true",
    "android:configChanges": "keyboard|orientation|screenSize",
    "android:windowSoftInputMode": "adjustResize",
  });
  assert.equal(window["intent-filter"], undefined, "only the app starts it");
});

test("the main activity is the main window again when it comes back", async () => {
  const windows = windowRegistry();
  let changes = 0;
  windows.subscribe(() => changes++);
  windows.addMain("window-1");
  windows.add("scene-a");
  assert.equal(windows.main(), "window-1");
  assert.equal(changes, 1);
  // Closed: the further window takes over, until a link starts the main activity again.
  windows.remove("window-1");
  assert.equal(windows.main(), "scene-a");
  windows.addMain("window-2");
  assert.equal(windows.main(), "window-2");
  await Promise.resolve();
  assert.equal(changes, 3);
  assert.equal(windows.count(), 2);
  windows.addMain("window-2");
  assert.equal(windows.count(), 2);
});

test("the windows are wired: plugin, module, bridge", () => {
  assert.match(read("app.config.ts"), /"\.\/plugins\/with-android-windows"/);
  const config = JSON.parse(read("modules/flowplan-android/expo-module.config.json")) as { android: { modules: string[] } };
  assert.ok(config.android.modules.includes("app.flowplan.androidshell.FlowplanWindowsModule"));
  assert.match(read("modules/flowplan-android/android/src/main/java/app/flowplan/androidshell/FlowplanWindowsModule.kt"), /Name\("FlowplanAndroidWindows"\)/);
  assert.match(read("modules/flowplan-android/src/windows.ts"), /requireOptionalNativeModule<NativeModule>\("FlowplanAndroidWindows"\)/);
  assert.match(read("modules/flowplan-android/android/build.gradle"), /implementation 'com\.facebook\.react:react-android'/);
  // The predictive back and the edges stay the main activity's.
  const module = read("modules/flowplan-android/android/src/main/java/app/flowplan/androidshell/FlowplanAndroidModule.kt");
  assert.equal((module.match(/FlowplanWindows\.mainActivity\(\)/g) ?? []).length, 3);
});
