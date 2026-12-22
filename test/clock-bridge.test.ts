// The device's clock for the page (flowplan#986): Flowplan's "Time format:
// Automatic" reads window.FlowplanApp.hours24, and a change back in the
// foreground comes as the event "flowplan:clock" (clockScript).
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bridgeScript, clockScript } from "../src/bridge-script";
import { deviceHours24, setClock } from "../src/i18n";

const root = join(__dirname, "..");
const server = "https://flowplan.example.com";
afterEach(() => setClock(null));

class FakeEvent {
  type: string;
  detail: unknown;
  constructor(type: string, init: { detail: unknown }) {
    this.type = type;
    this.detail = init.detail;
  }
}

// The bridge in a minimal page with real event listeners; the page's own
// listener comes after the bridge's (it is injected before the content).
function page(hours24?: boolean | null) {
  const listeners = new Map<string, ((event: FakeEvent) => void)[]>();
  const addEventListener = (type: string, listener: (event: FakeEvent) => void) => listeners.set(type, [...(listeners.get(type) || []), listener]);
  const window: Record<string, unknown> = {
    ReactNativeWebView: { postMessage() {} },
    dispatchEvent: (event: FakeEvent) => (listeners.get(event.type) || []).forEach((listener) => listener(event)),
    addEventListener,
  };
  window.top = window;
  window.origin = server;
  const script = bridgeScript({ server, platform: "android", version: "1", hours24 });
  new Function("window", "location", "navigator", "document", "addEventListener", "matchMedia", "requestAnimationFrame", "MutationObserver", "getComputedStyle", script)(
    window,
    { origin: server },
    {},
    { documentElement: { append() {} }, head: { append() {} }, body: null, createElement: () => ({}) },
    addEventListener,
    () => ({ addEventListener() {} }),
    () => 1,
    class {},
    () => ({}),
  );
  const run = (script: string) => new Function("window", "CustomEvent", script)(window, FakeEvent);
  return { app: window.FlowplanApp as { hours24: unknown }, run, addEventListener };
}

test("the bridge carries the device's clock", () => {
  assert.equal(page(true).app.hours24, true);
  assert.equal(page(false).app.hours24, false);
  assert.equal(page(null).app.hours24, null);
  assert.equal(page().app.hours24, null);
});

test("a changed clock reaches the bridge before the page's listener", () => {
  const { app, run, addEventListener } = page(false);
  const seen: unknown[] = [];
  addEventListener("flowplan:clock", () => seen.push(app.hours24));
  run(clockScript(true));
  assert.equal(app.hours24, true);
  run(clockScript(null));
  assert.equal(app.hours24, null);
  assert.deepEqual(seen, [true, null]);
});

test("the app's own value of the device's clock", () => {
  assert.equal(deviceHours24(), null);
  setClock(true);
  assert.equal(deviceHours24(), true);
  setClock(false);
  assert.equal(deviceHours24(), false);
});

test("the web view gets the clock at the start and back in the foreground", () => {
  const shell = readFileSync(join(root, "src/screens/Shell.tsx"), "utf8");
  assert.match(shell, /bridgeScript\(\{[\s\S]*?hours24,[\s\S]*?\}\)/);
  assert.match(shell, /applyDeviceClock\(\);\s*const now = deviceHours24\(\);\s*setHours24\(now\);\s*run\(clockScript\(now\)\);/);
});
