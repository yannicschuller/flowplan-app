// Notifications stacked by conversation or workspace (flowplan#1467): the
// rules in TypeScript, and that Kotlin (Android) and Swift (the iPhone's
// notification service) follow them – no compiler here checks those.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CHAT_PATH, GROUP_HINT, notificationGroup } from "../src/notification-group";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const origin = "https://flowplan.example";

test("the instance's hint, else a chat link's conversation, else none – always per instance", () => {
  assert.equal(notificationGroup(origin, "/#page=a", { group: "ws:7f3c" }), `${origin}|ws:7f3c`);
  assert.equal(notificationGroup(origin, "/#chat/abc/msg1", { kind: "chat" }), `${origin}|chat:abc`);
  assert.equal(notificationGroup(origin, "/#chat/abc", null), `${origin}|chat:abc`);
  // The hint wins over the link.
  assert.equal(notificationGroup(origin, "/#chat/abc/m", { group: "chat:abc" }), `${origin}|chat:abc`);
  // Nothing to group by: the system's own grouping.
  assert.equal(notificationGroup(origin, "/#page=a", { kind: "mention" }), null);
  assert.equal(notificationGroup(origin, null, null), null);
  assert.equal(notificationGroup("", "/#chat/abc", null), null);
  // Only short plain ids.
  assert.equal(notificationGroup(origin, "/#page=a", { group: "a b" }), null);
  assert.equal(notificationGroup(origin, "/#page=a", { group: "x".repeat(65) }), null);
  assert.equal(notificationGroup(origin, "/#page=a", { group: 7 }), null);
  assert.equal(notificationGroup(origin, "/#chat/a%20b/m", null), null);
  assert.equal(notificationGroup(origin, "/#chatter/abc", null), null);
  // Two profiles' instances never share a group.
  assert.notEqual(notificationGroup(origin, "/#chat/abc", null), notificationGroup("https://other.example", "/#chat/abc", null));
});

test("Android and iOS use the same rules and hand the group to the system", () => {
  const kotlin = read("modules/flowplan-push/android/src/main/java/app/flowplan/push/PushGroup.kt");
  const swift = read("plugins/notification-service/NotificationService.swift");
  for (const source of [kotlin, swift]) {
    assert.ok(source.includes(GROUP_HINT.source), "hint");
    assert.ok(source.includes(CHAT_PATH.source.replace(/\\\//g, "/")), "chat path");
    assert.match(source, /\|chat:/);
  }
  // Android: expo-notifications takes "threadIdentifier" as the group and posts its summary.
  assert.match(read("modules/flowplan-push/android/src/main/java/app/flowplan/push/PushContent.kt"), /PushGroup\.of\(opened\.origin, message\.path, message\.data\)\?\.let \{ data\["threadIdentifier"\] = it \}/);
  assert.match(read("node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/notifications/model/NotificationData.kt"), /data\["threadIdentifier"\]/);
  assert.match(read("node_modules/expo-notifications/android/src/main/java/expo/modules/notifications/service/delegates/ExpoPresentationDelegate.kt"), /setGroupSummary\(true\)/);
  // iOS: the thread only from the decrypted message, never for the placeholder.
  assert.match(swift, /content\.threadIdentifier = FPNotificationThread\.of\(message\) \?\? ""/);
  const placeholder = swift.slice(swift.indexOf("static func placeholder"), swift.indexOf("static func decrypted"));
  assert.doesNotMatch(placeholder, /threadIdentifier/);
});
