// The clock and battery stay readable on the app's own screens, and a
// question the system never answers does not stop the app.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import config from "../app.config";
import { withTimeLimit } from "../src/time-limit";

const src = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");

test("an answer in time counts, a late, failed or missing one gives the fallback", async () => {
  const wait = <T,>(ms: number, value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));
  assert.equal(await withTimeLimit(Promise.resolve("granted"), 50, "denied"), "granted");
  assert.equal(await withTimeLimit(new Promise<string>(() => {}), 20, "denied"), "denied");
  assert.equal(await withTimeLimit(wait(60, "granted"), 10, "denied"), "denied");
  assert.equal(await withTimeLimit(Promise.reject<string>(new Error("no")), 50, "denied"), "denied");
});

test("the notification permission is asked with a time limit, on iOS without holding up the other modules", () => {
  const notifications = src("src/native/notifications.ts");
  // expo-notifications waits for iOS on the queue every Expo module shares:
  // only where the app's own module is not there (Android).
  assert.match(notifications, /nativePermission\(\) \?\? Notifications\.getPermissionsAsync\(\)/);
  assert.match(notifications, /withTimeLimit<PushState>\(asked, PERMISSION_LIMIT_MS, "denied"\)/);
  for (const file of ["src/native/local-reminders.ts", "src/native/push.ts", "src/screens/Settings.tsx"]) assert.doesNotMatch(src(file), /getPermissionsAsync/, file);
  const swift = src("modules/flowplan-notify/ios/FlowplanNotifyModule.swift");
  assert.match(swift, /AsyncFunction\("permission"\) \{ \(promise: Promise\) in/);
  assert.doesNotMatch(swift, /[sS]emaphore|\.wait\(/);
});

test("the app's own screens and sheets set the status bar, and iOS listens", () => {
  const plist = config.ios?.infoPlist as Record<string, unknown>;
  assert.equal(plist.UIViewControllerBasedStatusBarAppearance, false);
  // Before the window on the instance, which sets its own after it.
  const app = src("src/App.tsx");
  assert.ok(app.indexOf('<StatusBar style="auto" />') > 0 && app.indexOf('<StatusBar style="auto" />') < app.indexOf("<Shell\n"));
  assert.match(src("src/ui.tsx"), /<StatusBar style="auto" \/>/);
  assert.match(src("src/screens/Lock.tsx"), /<StatusBar style="auto" \/>/);
  assert.match(src("src/screens/Call.tsx"), /<StatusBar style="light" \/>/);
});
