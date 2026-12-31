import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { canRegister, errorText, gatherRegistration, type Answers, type Part } from "../src/registration";
import { rememberedFields, type PushRecord } from "../src/push-relay";

// flowplan#1559: a call to the system that hangs or fails must not keep the
// device from being registered with the instance.
type Sent = { answers: Answers<string, string>; late: boolean };
const WAIT = 20;
const never = () => new Promise<string>(() => {});
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
function setUp(push: Partial<Part<string>>, key: Partial<Part<string>> = {}) {
  const sent: Sent[] = [];
  const logs: string[] = [];
  const done = gatherRegistration<string, string>(
    {
      push: { name: "push address", ask: async () => "push", known: () => undefined, ...push },
      key: { name: "confirmation key", ask: async () => "key", known: () => undefined, ...key },
    },
    (answers, late) => sent.push({ answers, late }),
    (text) => logs.push(text),
    WAIT,
  );
  return { sent, logs, done };
}
const sure = (value: string) => ({ value, sure: true });

test("both answer: registered once, without waiting for the limit, nothing logged", async () => {
  const { sent, logs, done } = setUp({});
  await done;
  await tick(WAIT * 2);
  assert.deepEqual(sent, [{ answers: { push: sure("push"), key: sure("key") }, late: false }]);
  assert.deepEqual(logs, []);
});

test("one or both hang: registered after the limit, with what is remembered, and logged", async () => {
  const push = setUp({ ask: never, known: () => "last push" });
  await push.done;
  assert.deepEqual(push.sent, [{ answers: { push: { value: "last push", sure: false }, key: sure("key") }, late: false }]);
  assert.equal(push.logs.length, 1);
  assert.match(push.logs[0], /^push address: no answer/);
  const both = setUp({ ask: never }, { ask: never });
  await both.done;
  assert.deepEqual(both.sent, [{ answers: { push: { value: undefined, sure: false }, key: { value: undefined, sure: false } }, late: false }]);
  assert.equal(both.logs.length, 2);
});

test("one fails, at once or with a rejection: registered without waiting, and logged", async () => {
  for (const ask of [
    async () => {
      throw Object.assign(new Error("the keychain said no"), { code: "ERR_KEYCHAIN" });
    },
    () => {
      throw Object.assign(new Error("the keychain said no"), { code: "ERR_KEYCHAIN" });
    },
  ]) {
    const { sent, logs, done } = setUp({}, { ask });
    await done;
    assert.deepEqual(sent, [{ answers: { push: sure("push"), key: { value: undefined, sure: false } }, late: false }]);
    assert.deepEqual(logs, ["confirmation key: ERR_KEYCHAIN: the keychain said no"]);
  }
});

test("what arrives late is registered again, with the other part as it is then", async () => {
  let answerPush = (_: string) => {};
  let answerKey = (_: string) => {};
  const { sent, done } = setUp({ ask: () => new Promise((resolve) => (answerPush = resolve)) }, { ask: () => new Promise((resolve) => (answerKey = resolve)), known: () => "last key" });
  await done;
  assert.equal(sent.length, 1);
  answerPush("new push");
  await tick();
  assert.deepEqual(sent[1], { answers: { push: sure("new push"), key: { value: "last key", sure: false } }, late: true });
  answerKey("new key");
  await tick();
  assert.deepEqual(sent[2], { answers: { push: sure("new push"), key: sure("new key") }, late: true });
  assert.equal(sent.length, 3);
});

test("failing after the limit: only logged", async () => {
  let fail = (_: Error) => {};
  const { sent, logs, done } = setUp({ ask: () => new Promise((_, reject) => (fail = reject)) });
  await done;
  fail(new Error("no network"));
  await tick();
  assert.equal(sent.length, 1);
  assert.equal(logs.at(-1), "push address: no network");
});

test("an unknown push address never replaces the one a registered device may have", () => {
  const key = sure("key");
  const unknown = { value: undefined, sure: false };
  assert.equal(canRegister({ push: unknown, key }, true), false);
  assert.equal(canRegister({ push: unknown, key }, false), true);
  assert.equal(canRegister({ push: { value: {}, sure: false }, key }, true), true);
  // The system said there is none (notifications not allowed).
  assert.equal(canRegister({ push: { value: { pushToken: null }, sure: true }, key }, true), true);
});

test("the remembered push address: the last registration with the relay while it is good for this instance", () => {
  const now = Date.UTC(2026, 10, 1);
  const relay = "https://push.example.com";
  const profile = { id: "a1", server: "https://flowplan.example.com" };
  const record: PushRecord = { v: 1, relay, instance: profile.server, platform: "ios", environment: "production", tokenHash: "h", relayToken: "r", expiresAt: new Date(now + 1000).toISOString(), registeredAt: now - 1000, publicKey: "p" };
  const fields = (value: PushRecord | null, at = now) => rememberedFields(profile, { relay, now: () => at, record: () => value, live: () => ({}) });
  assert.deepEqual(fields(record), { pushToken: null, relayToken: "r", relayUrl: relay, publicKey: "p" });
  assert.equal(fields(null), undefined);
  assert.equal(fields(record, now + 2000), undefined);
  assert.equal(fields({ ...record, instance: "https://other.example.com" }), undefined);
  assert.equal(fields({ ...record, relay: "https://other.example.com" }), undefined);
});

test("the log carries no token or key", () => {
  const token = "ExponentPushToken_abcdefghijklmnopqrstuvwxyz0123456789";
  assert.equal(errorText(new Error(`refused ${token}`)), "refused …");
  assert.equal(errorText("plain"), "plain");
  assert.equal(errorText(null), "null");
});

test("App.tsx registers through it, with what is remembered", () => {
  const app = readFileSync(join(import.meta.dirname, "../src/App.tsx"), "utf8");
  assert.match(app, /await gatherRegistration</);
  assert.match(app, /known: \(\) => knownPushFields\(profile\)/);
  assert.match(app, /known: \(\) => approvalVerifier\(profile\.id\)/);
  assert.doesNotMatch(app, /await (?:pushFields|prepareApprovalKey)\(/);
});

// Round 5, P-07: with its token refused (cleared by refresh) but the same
// fields sent before, the device never registered again: "open and sign in"
// until the app's next start. App.tsx has no test of its own.
test("a device without a token registers again although nothing it sends changed", () => {
  const app = readFileSync(join(import.meta.dirname, "..", "src", "App.tsx"), "utf8");
  assert.match(app, /if \(registered\.current === key && store\.deviceToken\(\)\) \{/);
});

test("an open capture sheet asks again once a registration brought a new token", () => {
  const read = (path: string) => readFileSync(join(import.meta.dirname, "..", "src", path), "utf8");
  assert.match(read("App.tsx"), /<Capture [^>]*registrations=\{registrations\}/);
  const sheet = read("screens/Capture.tsx");
  assert.match(sheet, /useEffect\(askAgain, \[registrations, askAgain\]\)/);
  assert.match(sheet, /\[request, retry\]\)/);
});
