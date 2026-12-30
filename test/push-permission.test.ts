import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pushQuestion, pushStateOf, reportedPushState, sharedAnswer, type PushState } from "../src/push-permission";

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
  assert.match(read("src/App.tsx"), /await askForPushOnce\(setPushAsking\)/);
  assert.doesNotMatch(read("src/App.tsx"), /askForPush\(/);
  assert.match(native, /askForPushOnce = pushQuestion\(\{ asked: store\.pushAsked, setAsked: store\.setPushAsked,/);
  assert.match(read("src/native/mail-watch.ts"), /store\.setPushAsked\(\);\s*status = reportedPushState\(await askForPush\(\), true\);/);
  assert.match(read("src/screens/Settings.tsx"), /else if \(status === "denied"\) await Linking\.openSettings\(\);/);
});

test("two registrations answered at the same time ask once (round 4, N-03)", async () => {
  let asked = false;
  let questions = 0;
  let answer: (state: PushState) => void = () => {};
  const shown: boolean[] = [];
  const question = pushQuestion({
    asked: () => asked,
    setAsked: () => (asked = true),
    permission: async () => "undetermined",
    ask: () => (questions++, new Promise((resolve) => (answer = resolve))),
  });
  const first = question((on) => shown.push(on));
  assert.equal(await question((on) => shown.push(on)), null);
  assert.deepEqual(shown, [true], "the second one does not end the first one's question");
  // Refused: Android would let the app ask once more, the app does not.
  answer("undetermined");
  assert.equal(await first, "undetermined");
  assert.equal(await question((on) => shown.push(on)), null);
  assert.equal(questions, 1);
  assert.deepEqual(shown, [true, false]);
});

test("allowed or refused already: no question, and the app may ask later", async () => {
  let asked = false;
  let state: PushState = "denied";
  const question = pushQuestion({ asked: () => asked, setAsked: () => (asked = true), permission: async () => state, ask: async () => "granted" });
  assert.equal(await question(() => {}), null);
  assert.equal(asked, false);
  state = "undetermined";
  assert.equal(await question(() => {}), "granted");
  assert.equal(asked, true);
});

test("a question that is open answers everyone who asks meanwhile", async () => {
  let questions = 0;
  const ask = sharedAnswer(async () => ++questions);
  assert.deepEqual(await Promise.all([ask(), ask()]), [1, 1]);
  // Tapped again later: asked again.
  assert.equal(await ask(), 2);
});
