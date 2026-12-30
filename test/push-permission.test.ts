import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pushStateOf, reportedPushState } from "../src/push-permission";

const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");

test("Android 13+ says “denied” before the first question: canAskAgain decides", () => {
  assert.equal(pushStateOf({ status: "denied", granted: false, canAskAgain: true }), "undetermined");
  // Really refused, or off on Android 12 and older.
  assert.equal(pushStateOf({ status: "denied", granted: false, canAskAgain: false }), "denied");
  assert.equal(pushStateOf({ status: "denied" }), "denied");
  // Allowed, but notifications are off in the system settings.
  assert.equal(pushStateOf({ status: "denied", granted: true, canAskAgain: true }), "denied");
  assert.equal(pushStateOf({ status: "granted", granted: true, canAskAgain: true }), "granted");
  assert.equal(pushStateOf({ status: "undetermined", granted: false, canAskAgain: true }), "undetermined");
});

test("refused once: the page hears that they are off", () => {
  assert.equal(reportedPushState("undetermined", true), "denied");
  assert.equal(reportedPushState("undetermined", false), "undetermined");
  assert.equal(reportedPushState("granted", true), "granted");
});

test("one helper reads the permission everywhere, and the app asks by itself only once", () => {
  const native = read("src/native/notifications.ts");
  assert.match(native, /getPermissionsAsync\(\)\.then\(pushStateOf\)/);
  assert.match(native, /withTimeLimit<PushState>\(asked, PERMISSION_LIMIT_MS, "denied"\)/);
  assert.doesNotMatch(native, /status as PushState/);
  assert.match(read("src/App.tsx"), /!store\.pushAsked\(\)\) \{[\s\S]{0,200}=== "undetermined"\) \{\s*store\.setPushAsked\(\);/);
  assert.match(read("src/native/mail-watch.ts"), /store\.setPushAsked\(\);\s*status = reportedPushState\(await askForPush\(\), true\);/);
  assert.match(read("src/screens/Settings.tsx"), /else if \(status === "denied"\) await Linking\.openSettings\(\);/);
});
