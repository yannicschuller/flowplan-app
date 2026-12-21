// "Mit Face ID entsperren" for the page's locks: window.FlowplanApp.biometricUnlock
// in the bridge, the app's checks (origin, token, one prompt at a time),
// the message shapes both ways and what the native side does with a slot.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bridgeScript, parsePageMessage } from "../src/bridge-script";
import {
  biometricAllowed,
  biometricCall,
  biometricEntries,
  biometricErrorCode,
  biometricFailure,
  BiometricGate,
  biometricKind,
  biometricScript,
  biometricStatus,
  runBiometricCall,
  type BiometricSlot,
  type BiometricStore,
} from "../src/biometric-unlock";

const root = join(__dirname, "..");
const server = "https://flowplan.example.com";
const token = "t".repeat(32);
const secret = "A".repeat(42) + "w";
const read = (path: string) => readFileSync(join(root, path), "utf8");

class FakeEvent {
  type: string;
  detail: unknown;
  constructor(type: string, init: { detail: unknown }) {
    this.type = type;
    this.detail = init.detail;
  }
}

type Biometric = {
  version: number;
  status(): Promise<unknown>;
  save(slot: string, secret: string): Promise<void>;
  read(slot: string): Promise<string>;
  remove(slot: string): Promise<void>;
};

function page(options: { biometricToken?: string }) {
  const posted: Record<string, unknown>[] = [];
  const listeners = new Map<string, ((event: FakeEvent) => void)[]>();
  const addEventListener = (type: string, listener: (event: FakeEvent) => void) => listeners.set(type, [...(listeners.get(type) || []), listener]);
  const window: Record<string, unknown> = {
    ReactNativeWebView: { postMessage: (data: string) => posted.push(JSON.parse(data)) },
    dispatchEvent: (event: FakeEvent) => (listeners.get(event.type) || []).forEach((listener) => listener(event)),
  };
  window.top = window;
  // The document's own origin: the bridge exists only where it is the instance.
  window.origin = server;
  const script = bridgeScript({ server, platform: "ios", version: "1", ...options });
  const style = { textContent: "" };
  new Function("window", "location", "navigator", "document", "addEventListener", "matchMedia", "requestAnimationFrame", "MutationObserver", "getComputedStyle", script)(
    window,
    { origin: server },
    {},
    { documentElement: { append() {} }, head: { append() {} }, body: null, createElement: () => style },
    addEventListener,
    () => ({ addEventListener() {} }),
    () => 1,
    class {},
    () => ({}),
  );
  const answer = (script: string) => new Function("window", "CustomEvent", script)(window, FakeEvent);
  return { app: window.FlowplanApp as Record<string, unknown>, posted, answer };
}

test("the bridge offers biometricUnlock only with the window's token, on the instance's own top frame", () => {
  assert.equal(page({}).app.biometricUnlock, undefined);
  const unlock = page({ biometricToken: token }).app.biometricUnlock as Biometric;
  assert.equal(unlock.version, 1);
  assert.ok(Object.isFrozen(unlock));
  for (const name of ["status", "save", "read", "remove"]) assert.equal(typeof (unlock as unknown as Record<string, unknown>)[name], "function");
  const script = bridgeScript({ server, platform: "ios", version: "1", biometricToken: token });
  assert.match(script, /window\.top !== window \|\| location\.origin !== "https:\/\/flowplan\.example\.com"/);
  assert.doesNotThrow(() => new Function(script));
});

test("calls post the op with the token and settle on the app's answer", async () => {
  const { app, posted, answer } = page({ biometricToken: token });
  const unlock = app.biometricUnlock as Biometric;

  const status = unlock.status();
  assert.deepEqual(posted[0], { type: "biometric", id: "b1", op: "status", token });
  answer(biometricScript({ id: "b1", ok: true, result: { available: true, kind: "face", slots: ["unlock"] } }));
  assert.deepEqual(await status, { available: true, kind: "face", slots: ["unlock"] });

  const saved = unlock.save("mail", secret);
  assert.deepEqual(posted[1], { type: "biometric", id: "b2", op: "save", slot: "mail", secret, token });
  answer(biometricScript({ id: "b2", ok: true, result: null }));
  assert.equal(await saved, undefined);

  const got = unlock.read("unlock");
  assert.deepEqual(posted[2], { type: "biometric", id: "b3", op: "read", slot: "unlock", token });
  // Another id changes nothing.
  answer(biometricScript({ id: "b9", ok: true, result: { secret: "nope" } }));
  answer(biometricScript({ id: "b3", ok: true, result: { secret } }));
  assert.equal(await got, secret);

  const cancelled = unlock.read("unlock");
  answer(biometricScript({ id: "b4", ok: false, code: "cancelled" }));
  await assert.rejects(cancelled, (error: Error & { code?: string }) => error.code === "cancelled" && error.message === "cancelled");

  // Every message passes the app's parser.
  for (const message of posted) assert.equal(parsePageMessage(JSON.stringify(message))?.type, "biometric");
});

test("only the live page of the instance with the top frame's token is answered", () => {
  const ok = { server, messageUrl: `${server}/p/1`, pageUrl: `${server}/p/1`, showingCopy: false, token, expected: token };
  assert.equal(biometricAllowed(ok), true);
  assert.equal(biometricAllowed({ ...ok, token: "other" }), false);
  assert.equal(biometricAllowed({ ...ok, token: undefined }), false);
  assert.equal(biometricAllowed({ ...ok, expected: "", token: "" }), false);
  // A page of another origin the web view navigated to.
  assert.equal(biometricAllowed({ ...ok, messageUrl: "https://evil.example.com/x", pageUrl: "https://evil.example.com/x" }), false);
  assert.equal(biometricAllowed({ ...ok, pageUrl: "https://evil.example.com/x" }), false);
  assert.equal(biometricAllowed({ ...ok, messageUrl: "https://flowplan.example.com.evil.example/x" }), false);
  assert.equal(biometricAllowed({ ...ok, messageUrl: "http://flowplan.example.com/p/1" }), false);
  // The stored offline copy (about:blank on some WebKit versions) never.
  assert.equal(biometricAllowed({ ...ok, showingCopy: true }), false);
  assert.equal(biometricAllowed({ ...ok, messageUrl: "about:blank" }), false);
  assert.equal(biometricAllowed({ ...ok, pageUrl: "" }), false);
});

test("calls are checked: id, op, slot and the secret's shape", () => {
  assert.equal(biometricCall({ op: "status" }), null);
  assert.equal(biometricCall({ id: "x".repeat(41), op: "status" }), null);
  assert.equal(biometricCall({ id: "a b", op: "status" }), null);
  assert.deepEqual(biometricCall({ id: "b1", op: "status" }), { id: "b1", op: "status" });
  assert.deepEqual(biometricCall({ id: "b1", op: "wipe" }), { id: "b1", op: "refused" });
  assert.deepEqual(biometricCall({ id: "b1", op: "read", slot: "unlock" }), { id: "b1", op: "read", slot: "unlock" });
  assert.deepEqual(biometricCall({ id: "b1", op: "read", slot: "approvalSecret" }), { id: "b1", op: "refused" });
  assert.deepEqual(biometricCall({ id: "b1", op: "remove", slot: "mail" }), { id: "b1", op: "remove", slot: "mail" });
  assert.deepEqual(biometricCall({ id: "b1", op: "save", slot: "mail", secret }), { id: "b1", op: "save", slot: "mail", secret });
  for (const bad of ["short", secret + "x", "+".repeat(43), 42, null])
    assert.deepEqual(biometricCall({ id: "b1", op: "save", slot: "mail", secret: bad }), { id: "b1", op: "refused" });
});

test("one prompt at a time", () => {
  const gate = new BiometricGate();
  assert.equal(gate.start("b1"), true);
  assert.equal(gate.busy, true);
  assert.equal(gate.start("b2"), false);
  assert.equal(gate.finish("b2"), false);
  assert.equal(gate.finish("b1"), true);
  assert.equal(gate.start("b2"), true);
});

test("the answer script carries only the expected fields and cannot end the script", () => {
  const script = biometricScript({ id: "b1", ok: false, code: "weird" as never });
  assert.match(script, /"code":"failed"/);
  const sneaky = biometricScript({ id: "</script><script>", ok: true, result: { secret: "\u2028" } });
  assert.doesNotMatch(sneaky, /<\/script>|\u2028/);
  assert.deepEqual(biometricFailure("b1", "busy"), { id: "b1", ok: false, code: "busy" });
});

test("errors, kinds and status", () => {
  assert.equal(biometricErrorCode(new Error("User canceled the operation.")), "cancelled");
  assert.equal(biometricErrorCode(new Error("Could not authenticate the user: User canceled the authentication")), "cancelled");
  assert.equal(biometricErrorCode(new Error("No biometrics are enrolled")), "unavailable");
  assert.equal(biometricErrorCode(new Error("boom")), "failed");
  assert.equal(biometricKind([2, 1]), "face");
  assert.equal(biometricKind([1]), "fingerprint");
  assert.equal(biometricKind([3]), "iris");
  assert.equal(biometricKind([]), null);
  assert.deepEqual(biometricStatus({ hardware: true, enrolled: false, canStore: true, types: [2], slots: ["unlock"] }), { available: false, kind: null, slots: [] });
  assert.deepEqual(biometricStatus({ hardware: true, enrolled: true, canStore: true, types: [2], slots: ["unlock"] }), { available: true, kind: "face", slots: ["unlock"] });
  assert.throws(() => biometricEntries("../x", "unlock"));
  assert.deepEqual(biometricEntries("main", "mail"), { secret: "flowplan.profile.main.biometric.mail", marker: "flowplan.profile.main.biometric.mail.set" });
});

function memoryStore(available = true) {
  const items = new Map<BiometricSlot, string>();
  let fail: Error | null = null;
  const store: BiometricStore & { items: typeof items; failNext(error: Error): void } = {
    items,
    failNext(error) {
      fail = error;
    },
    async status() {
      return { available, kind: available ? "face" : null, slots: available ? [...items.keys()] : [] };
    },
    async save(slot, value) {
      items.set(slot, value);
    },
    async read(slot) {
      if (fail) {
        const error = fail;
        fail = null;
        throw error;
      }
      return items.get(slot) ?? null;
    },
    async remove(slot) {
      items.delete(slot);
    },
  };
  return store;
}

test("the native side keeps, reads and forgets a slot; cancel and a lost key answer clearly", async () => {
  const store = memoryStore();
  assert.deepEqual(await runBiometricCall({ id: "b1", op: "save", slot: "unlock", secret }, store), { id: "b1", ok: true, result: null });
  assert.deepEqual(await runBiometricCall({ id: "b2", op: "status" }, store), { id: "b2", ok: true, result: { available: true, kind: "face", slots: ["unlock"] } });
  assert.deepEqual(await runBiometricCall({ id: "b3", op: "read", slot: "unlock" }, store), { id: "b3", ok: true, result: { secret } });
  store.failNext(new Error("User canceled the operation."));
  assert.deepEqual(await runBiometricCall({ id: "b4", op: "read", slot: "unlock" }, store), { id: "b4", ok: false, code: "cancelled" });
  // Nothing stored (or invalidated by new biometrics): "missing", and the marker goes.
  assert.deepEqual(await runBiometricCall({ id: "b5", op: "read", slot: "mail" }, store), { id: "b5", ok: false, code: "missing" });
  store.items.set("mail", "not a secret");
  assert.deepEqual(await runBiometricCall({ id: "b6", op: "read", slot: "mail" }, store), { id: "b6", ok: false, code: "missing" });
  assert.equal(store.items.has("mail"), false);
  assert.deepEqual(await runBiometricCall({ id: "b7", op: "remove", slot: "unlock" }, store), { id: "b7", ok: true, result: null });
  assert.equal(store.items.size, 0);
  // Without enrolled biometrics nothing is kept or read.
  const none = memoryStore(false);
  assert.deepEqual(await runBiometricCall({ id: "b8", op: "save", slot: "unlock", secret }, none), { id: "b8", ok: false, code: "unavailable" });
  assert.equal(none.items.size, 0);
});

test("wiring: the window answers only through the checks, the keychain is the strictest", () => {
  const shell = read("src/screens/Shell.tsx");
  assert.match(shell, /message\.type === "biometric"[\s\S]{0,80}handleBiometric\(message, event\.nativeEvent\.url\)/);
  assert.match(shell, /biometricAllowed\(\{ server, messageUrl: url, pageUrl: pageUrl\.current, showingCopy: showingCopyRef\.current, token: message\.token, expected: biometricToken \}\)/);
  assert.match(shell, /biometricGate\.current\.start\(call\.id\)/);
  assert.match(shell, /biometricToken,\n\s*\}\)\}/);
  const native = read("src/native/biometric-unlock.ts");
  assert.match(native, /requireAuthentication: true/);
  assert.match(native, /WHEN_PASSCODE_SET_THIS_DEVICE_ONLY/);
  assert.match(read("src/App.tsx"), /forgetBiometricKeys\(id\)/);
});
