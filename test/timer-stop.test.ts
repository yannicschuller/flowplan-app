// "Stop" on the running timer without opening the app (flowplan#1165): the
// notification's states (Android), the Live Activity's props (iOS), the
// outcome of the instance's answer, and the wiring between TypeScript,
// Kotlin and Swift that no compiler here can check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { stopOutcome, TIMER_STOP_CLICK, timerActivityProps, timerNotification } from "../src/timer-stop";
import { timerProps, type Summary } from "../src/summary";
import { t } from "../src/i18n";
import { widgetAction } from "../src/widgets/api";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const summary = { timer: { start: 1_700_000_000_000, title: "Write offer", database: "Work", url: "/#page=e&row=f" } } as unknown as Summary;
const texts = { stop: "Stoppen", stopping: "Wird gestoppt …", failed: "Nicht gestoppt" };

test("the timer's notification: running with Stop, no button while asked, Not stopped with the button again", () => {
  const props = timerProps(summary, "de")!;
  const running = timerNotification(props, "running", texts);
  assert.deepEqual(running, { title: "Write offer", text: "Work", label: "Zeiterfassung", start: props.start, url: props.url, stopLabel: "Stoppen" });
  const stopping = timerNotification(props, "stopping", texts);
  assert.equal(stopping.label, "Wird gestoppt …");
  assert.equal(stopping.stopLabel, "");
  // The clock keeps running from the same start: nothing is lost.
  assert.equal(stopping.start, props.start);
  const failed = timerNotification(props, "failed", texts);
  assert.equal(failed.label, "Nicht gestoppt");
  assert.equal(failed.stopLabel, "Stoppen");
  assert.equal(failed.title, "Write offer");
});

test("the instance's answer: stopped, signed out, or not stopped", () => {
  assert.equal(stopOutcome({ ok: true, value: { ok: true, action: "timer.stop", timer: null } }), "stopped");
  assert.equal(stopOutcome({ ok: false, signedOut: true }), "signedOut");
  assert.equal(stopOutcome({ ok: false, status: 0, error: "", detail: "network" }), "failed");
  assert.equal(stopOutcome({ ok: false, status: 500, error: "Boom" }), "failed");
});

test("Stop sends timer.stop to the widget action with an Idempotency-Key, once more without an answer", async () => {
  const calls: { url: string; headers: Record<string, string>; body?: unknown }[] = [];
  let attempt = 0;
  const result = await widgetAction(
    { server: "https://flowplan.example", token: "device-token", lang: "de" },
    "timer.stop",
    {},
    async (url, init) => {
      calls.push({ url, headers: init.headers, body: init.body });
      if (attempt++ === 0) throw new TypeError("Network request failed");
      return { status: 200, ok: true, json: async () => ({ ok: true, action: "timer.stop", timer: null }) };
    },
  );
  assert.equal(stopOutcome(result), "stopped");
  assert.equal(calls.length, 2);
  assert.ok(calls[0].url.startsWith("https://flowplan.example/api/mobile/widgets/action?"));
  assert.deepEqual(JSON.parse(String(calls[0].body)), { action: "timer.stop" });
  const key = calls[0].headers["Idempotency-Key"];
  assert.ok(key);
  assert.equal(calls[1].headers["Idempotency-Key"], key);
});

test("the Live Activity gets the app's Stop; without it (an instance's push) the props stay as the instance sends them", () => {
  const props = timerProps(summary, "en")!;
  assert.equal(timerActivityProps(props, "Stop").stopLabel, "Stop");
  assert.deepEqual(timerActivityProps(props, ""), props);
  // timerProps itself stays what the instance pushes (test/push.test.ts contract).
  assert.equal("stopLabel" in props, false);
});

test("Stop, Stopping and Not stopped in every language", () => {
  for (const lang of ["de", "en", "es", "fr", "hi", "pl", "pt", "pt-BR", "ru", "zh", "zh-Hant"] as const) {
    for (const key of ["timerStop", "timerStopping", "timerStopFailed", "timerStopFailedTitle", "timerStopFailedBody"] as const) {
      const text = t(key, {}, lang);
      assert.ok(text && text !== key, `${lang} ${key}`);
    }
  }
  assert.equal(t("timerStop", {}, "de"), "Stoppen");
  assert.equal(t("timerStop", {}, "en"), "Stop");
});

test("Android: the notification's Stop reaches the widget task, which stops the timer", () => {
  const kotlin = read("modules/flowplan-native/android/src/main/java/app/flowplan/nativeshell/FlowplanNativeModule.kt");
  // The same click action on both sides.
  assert.match(kotlin, new RegExp(`TIMER_STOP_CLICK = "${TIMER_STOP_CLICK}"`));
  // A WIDGET_CLICK to one of the app's widget providers (react-native-android-widget's
  // RNWidgetProvider starts the widget task for it), with the extras it reads.
  assert.match(kotlin, /Intent\("\$\{context\.packageName\}\.WIDGET_CLICK"\)/);
  assert.match(kotlin, /putExtra\("clickAction", TIMER_STOP_CLICK\)/);
  assert.match(kotlin, /putExtra\("clickActionData", Bundle\(\)/);
  assert.match(kotlin, /PendingIntent\.getBroadcast\(/);
  // The button, in the background also on a watch (flowplan#1471): no interface of its own.
  assert.match(kotlin, /if \(options\.stopLabel\.isNotEmpty\(\)\) NotificationCompat\.Action\.Builder\(0, options\.stopLabel, stopIntent\(\)\)\.setShowsUserInterface\(false\)\.build\(\)/);
  assert.match(kotlin, /stop\?\.let \{ builder\.addAction\(it\) \}/);
  assert.match(kotlin, /@Field val stopLabel: String = ""/);
  // Without a widget provider the app opens and stops it (navigation.ts doLink).
  assert.match(kotlin, /flowplan:\/\/do\?action=timer\.stop/);
  const library = read("node_modules/react-native-android-widget/android/src/main/java/com/reactnativeandroidwidget/RNWidgetProvider.java");
  assert.match(library, /getPackageName\(\) \+ "\.WIDGET"/);
  assert.match(library, /getStringExtra\("clickAction"\)/);
  assert.match(library, /getBundleExtra\("clickActionData"\)/);
  const task = read("src/native/widget-task.ts");
  assert.match(task, /widgetAction === "WIDGET_CLICK" && clickAction === TIMER_STOP_CLICK\) return void \(await stopTimerFromNotification\(\)\)/);
  // Before the configurable widgets' clicks: the provider may be any widget.
  assert.ok(task.indexOf("TIMER_STOP_CLICK) return") < task.indexOf("const kind = kindOfWidget"));
});

test("iOS: Swift answers the Live Activity's Stop with the widgets' stop", () => {
  const swift = read("modules/flowplan-native/ios/FlowplanTimerStop.swift");
  const view = read("src/widgets/ios.tsx");
  const config = JSON.parse(read("modules/flowplan-native/expo-module.config.json"));
  assert.deepEqual(config.apple.appDelegateSubscribers, ["FlowplanNativeAppDelegate"]);
  assert.match(swift, /public class FlowplanNativeAppDelegate: ExpoAppDelegateSubscriber/);
  // expo-widgets' notification name and payload for a tapped button.
  const events = read("node_modules/expo-widgets/ios/WidgetsModule.swift");
  assert.match(events, /let onUserInteraction = "onExpoWidgetsUserInteraction"/);
  assert.match(read("node_modules/expo-widgets/ios/Widgets/AppIntent.swift"), /struct LiveActivityUserInteraction: LiveActivityIntent/);
  assert.match(swift, /Notification\.Name\("onExpoWidgetsUserInteraction"\)/);
  assert.match(read("node_modules/expo-widgets/ios/WidgetsEvents.swift"), /\["eventData": eventData\]/);
  // The view's name and the button's target are what Swift waits for.
  assert.match(swift, /static let view = "FlowplanTimer"/);
  assert.match(view, /createLiveActivity<TimerProps>\("FlowplanTimer", FlowplanTimer\)/);
  const timer = view.slice(view.indexOf("function FlowplanTimer("), view.indexOf("\n}\n", view.indexOf("function FlowplanTimer(")));
  assert.equal((timer.match(/target="stop"/g) ?? []).length, 2);
  assert.match(swift, /data\["target"\] as\? String == "stop"/);
  // The widgets' request (FPWidgets.run, like FPStopTimerIntent) and the "Time" widget's kind.
  assert.match(swift, /FPWidgets\.run\("timer\.stop", \[:\], item: FPActions\.timerStopID, kind: timeWidget\)/);
  assert.match(read("plugins/widget-suite/ios/SuiteIntents.swift"), /static let time = "FlowplanTime"/);
  assert.match(swift, /static let timeWidget = "FlowplanTime"/);
  assert.match(read("modules/flowplan-native/ios/WidgetShared.swift"), /static func run\([^)]*\) async -> Bool/);
  // expo-widgets' attributes, by name and shape.
  const attributes = read("node_modules/expo-widgets/ios/Widgets/WidgetLiveActivity.swift");
  assert.match(attributes, /struct LiveActivityAttributes: ActivityAttributes \{\n[\s\S]*?var url: String\?[\s\S]*?var name: String\n\s*var props: String\?/);
  assert.match(swift, /struct LiveActivityAttributes: ActivityAttributes \{\n\s*var url: String\?[\s\S]*?var name: String\n\s*var props: String\?/);
  // The module hands the outcome to the app and keeps the texts.
  const module = read("modules/flowplan-native/ios/FlowplanNativeModule.swift");
  assert.match(module, /"onTimerStop"/);
  assert.match(module, /Function\("setTimerStopTexts"\)/);
  assert.match(module, /FPTimerStop\.done/);
  // The app's JavaScript leaves the timer's Stop to Swift (no second request).
  const activities = read("src/native/activities.ts");
  assert.doesNotMatch(activities, /source === "FlowplanTimer"/);
});
