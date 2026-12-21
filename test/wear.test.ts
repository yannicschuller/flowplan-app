// A Wear OS watch with the Android phone and Health Connect (flowplan#1471):
// the native pieces cannot run here, so their wiring is checked in the
// sources – the same identifiers on both sides, the hooks of
// expo-notifications they rely on, write-only Health Connect.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BUTTONS, CATEGORIES } from "../src/notification-buttons";
import { strings } from "../src/i18n";

const root = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const wear = () => read("modules/flowplan-push/android/src/main/java/app/flowplan/push/WearNotifications.kt");

test("the watch's buttons come before expo-notifications' receiver and use its hooks", () => {
  const manifest = read("modules/flowplan-push/android/src/main/AndroidManifest.xml");
  const receiver = manifest.slice(manifest.indexOf('android:name="app.flowplan.push.FlowplanNotificationsService"'));
  assert.match(receiver, /android:exported="false"/);
  // expo-notifications' own receiver has -1; NotificationsService.doWork takes the first.
  assert.match(read("modules/flowplan-push/android/src/main/java/app/flowplan/push/FlowplanNotificationsService.kt"), /WearNotifications\.build\(context, notification, notificationBehavior\)/);
  const priority = Number(/<intent-filter android:priority="(-?\d+)">\s*<action android:name="expo\.modules\.notifications\.NOTIFICATION_EVENT" \/>/.exec(receiver)?.[1]);
  assert.ok(priority > -1, `priority ${priority}`);
  const expo = "node_modules/expo-notifications/android/src/main/java/expo/modules/notifications";
  const service = read(`${expo}/service/NotificationsService.kt`);
  assert.match(service, /protected open fun getPresentationDelegate\(context: Context\): PresentationDelegate/);
  assert.match(service, /queryBroadcastReceivers\(searchIntent, 0\)\.firstOrNull\(\)/);
  assert.match(service, /const val USER_TEXT_RESPONSE_KEY = "userTextResponse"/);
  assert.match(read(`${expo}/service/delegates/ExpoPresentationDelegate.kt`), /protected open suspend fun createNotification\(notification: Notification, notificationBehavior: NotificationBehaviorRecord\?\)/);
  const builder = read(`${expo}/notifications/presentation/builders/ExpoNotificationBuilder.kt`);
  assert.match(builder, /open fun addActionsToBuilder\(\s*builder: NotificationCompat\.Builder,\s*categoryIdentifier: String\s*\)/);
  // Called after content and style, for notifications with a category.
  assert.ok(builder.indexOf("builder.setStyle(") < builder.indexOf("addActionsToBuilder(builder, it)"));
});

test("background buttons say so on the watch; Reply takes voice, suggestions and quick replies", () => {
  const kotlin = wear();
  assert.match(kotlin, /NotificationsService\.createNotificationResponseIntent\(context, notification, action\)/);
  assert.match(kotlin, /setShowsUserInterface\(action\.opensAppToForeground\(\)\)/);
  assert.match(kotlin, /RemoteInput\.Builder\(NotificationsService\.USER_TEXT_RESPONSE_KEY\)/);
  assert.match(kotlin, /setAllowGeneratedReplies\(true\)/);
  assert.match(kotlin, /SEMANTIC_ACTION_REPLY/);
  assert.match(kotlin, /setLocalOnly\(false\)/);
  // The same identifiers as the categories the app registers.
  const id = (name: string) => new RegExp(`private const val ${name} = "([^"]+)"`).exec(kotlin)?.[1];
  assert.ok(id("REPLY")! in BUTTONS && BUTTONS[id("REPLY") as keyof typeof BUTTONS] === "reply");
  assert.ok(id("READ")! in BUTTONS && BUTTONS[id("READ") as keyof typeof BUTTONS] === "read");
  assert.equal(id("COMMENT"), CATEGORIES.comment);
  // "Approve" keeps opening the app (the fingerprint on the phone).
  assert.match(read("src/notification-buttons.ts"), /export const opensApp = \(identifier: unknown\) => identifier === "fp\.approve"/);
  assert.match(read("modules/flowplan-push/android/src/main/java/app/flowplan/push/FlowplanPushModule.kt"), /Function\("setWearReplies"\) \{ replies: List<String> ->/);
  assert.match(read("src/native/notification-actions.ts"), /setUpWearReplies\(\);/);
});

test("quick replies exist in every language and fit a watch", () => {
  for (const [lang, texts] of Object.entries(strings))
    for (const key of ["wearReplyOk", "wearReplyThanks", "wearReplyOnIt", "wearReplyLater"] as const) {
      const text = texts[key] || strings.en[key];
      assert.ok(text.trim() && text.length <= 30, `${lang}: ${key}`);
    }
});

test("focus: End runs in the background through the widget task, also from a watch", () => {
  const kotlin = read("modules/flowplan-native/android/src/main/java/app/flowplan/nativeshell/FlowplanNativeModule.kt");
  const activities = read("src/native/activities.ts");
  const click = /export const FOCUS_STOP_CLICK = "([A-Z_]+)"/.exec(activities)?.[1];
  assert.equal(click, "FLOWPLAN_FOCUS_STOP");
  assert.match(activities, /url: "flowplan:\/\/do\?action=focus\.stop", click: FOCUS_STOP_CLICK/);
  assert.match(kotlin, /@Field val click: String = ""/);
  assert.match(kotlin, /if \(action\.click\.isNotEmpty\(\)\) backgroundAction\(action\.label, action\.click, request, action\.url\)/);
  assert.match(kotlin, /putExtra\("clickAction", click\)/);
  const task = read("src/native/widget-task.ts");
  assert.match(task, /widgetAction === "WIDGET_CLICK" && clickAction === FOCUS_STOP_CLICK\) return stopFocusFromNotification\(\)/);
  assert.ok(task.indexOf("FOCUS_STOP_CLICK) return") < task.indexOf("const kind = kindOfWidget"));
  // The widget task's fresh process drew no focus itself: an End the instance took removes the
  // notification there too (it stayed in the emulator before).
  const stop = activities.slice(activities.indexOf("export async function stopFocusFromNotification"));
  assert.match(stop.slice(0, 600), /const stopped = await runAppAction\("focus\.stop"\);[\s\S]*if \(stopped && Platform\.OS === "android"[\s\S]*hideOngoing\("activity-focus"\)/);
  // On the watch too: not ongoing (Wear OS bridges none), no Live Update then.
  assert.match(kotlin, /\.setOngoing\(!options\.bridge\)/);
  assert.equal(kotlin.match(/Build\.VERSION\.SDK_INT >= 36 && !options\.bridge/g)?.length, 2);
  assert.equal(kotlin.match(/@Field val bridge: Boolean = false/g)?.length, 2);
});

test("Health Connect: write only, mindfulness only, with the rationale Health Connect asks for", () => {
  const manifest = read("modules/flowplan-health/android/src/main/AndroidManifest.xml");
  const permissions = [...manifest.matchAll(/uses-permission android:name="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(permissions, ["android.permission.health.WRITE_MINDFULNESS"]);
  assert.match(manifest, /androidx\.health\.ACTION_SHOW_PERMISSIONS_RATIONALE/);
  assert.match(manifest, /android\.intent\.action\.VIEW_PERMISSION_USAGE/);
  assert.match(manifest, /android\.intent\.category\.HEALTH_PERMISSIONS/);
  const kotlin = read("modules/flowplan-health/android/src/main/java/app/flowplan/health/FlowplanHealthModule.kt");
  assert.match(kotlin, /HealthPermission\.getWritePermission\(MindfulnessSessionRecord::class\)/);
  assert.match(kotlin, /FEATURE_MINDFULNESS_SESSION/);
  // Android 14 and newer ask as a runtime permission: the contract's intent opened nothing there.
  assert.match(kotlin, /Build\.VERSION\.SDK_INT >= Build\.VERSION_CODES\.UPSIDE_DOWN_CAKE[\s\S]*askForPermissions\(/);
  assert.match(kotlin, /@file:OptIn\(ExperimentalMindfulnessSessionApi::class\)/);
  assert.doesNotMatch(kotlin, /readRecords|aggregate\(|getReadPermission/);
  assert.match(read("modules/flowplan-health/android/build.gradle"), /androidx\.health\.connect:connect-client:1\.1\.0/);
  // Off by default; nothing of the task goes to Health Connect.
  const native = read("src/native/mindful.ts");
  assert.match(native, /export const mindfulOn = \(\) => mindfulSupported\(\) && read\(ON_KEY\) === "on"/);
  assert.match(native, /writeMindfulSession\(\{ \.\.\.session, title: t\("focus"\) \}\)/);
});
