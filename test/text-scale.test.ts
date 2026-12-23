// The system's text size for the page (flowplan#1570): the bridge carries it,
// a change comes as an event, and Android keeps the page open.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bridgeScript } from "../src/bridge-script";
import { textScaleOf, textScaleScript } from "../src/text-scale";

const root = join(__dirname, "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");
const server = "https://flowplan.example.com";

test("the page's text follows the system from 100 to 150 %", () => {
  assert.equal(textScaleOf(1), 1);
  assert.equal(textScaleOf(1.15), 1.15);
  assert.equal(textScaleOf(1.2349999), 1.235);
  assert.equal(textScaleOf(1.5), 1.5);
  // Android's 200 %, iOS's accessibility sizes.
  assert.equal(textScaleOf(2), 1.5);
  assert.equal(textScaleOf(3.119), 1.5);
  assert.equal(textScaleOf(0.85), 1);
  for (const value of [undefined, null, NaN, Infinity, "1.3"]) assert.equal(textScaleOf(value), 1);
});

function page(textScale?: number) {
  const listeners = new Map<string, ((event: { detail: unknown }) => void)[]>();
  const addEventListener = (type: string, listener: (event: { detail: unknown }) => void) => listeners.set(type, [...(listeners.get(type) || []), listener]);
  const window: Record<string, unknown> = {
    ReactNativeWebView: { postMessage() {} },
    dispatchEvent: (event: { type: string; detail: unknown }) => (listeners.get(event.type) || []).forEach((listener) => listener(event)),
  };
  window.top = window;
  window.origin = server;
  new Function("window", "location", "navigator", "document", "addEventListener", "matchMedia", "requestAnimationFrame", "MutationObserver", "getComputedStyle", bridgeScript({ server, platform: "ios", version: "1", textScale }))(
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
  class CustomEvent {
    constructor(
      public type: string,
      init: { detail: unknown },
    ) {
      this.detail = init.detail;
    }
    detail: unknown;
  }
  return { app: window.FlowplanApp as { textScale: unknown }, run: (script: string) => new Function("window", "CustomEvent", script)(window, CustomEvent) };
}

test("the bridge carries the size and takes a change", () => {
  assert.equal(page().app.textScale, 1);
  assert.equal(page(3).app.textScale, 1.5);
  const { app, run } = page(1.3);
  assert.equal(app.textScale, 1.3);
  run(textScaleScript(1.5));
  assert.equal(app.textScale, 1.5);
  run(textScaleScript(1));
  assert.equal(app.textScale, 1);
});

test("the web view hands the size on, and Android's does not zoom text itself", () => {
  const shell = read("src/screens/Shell.tsx");
  assert.match(shell, /textScaleOf\(useWindowDimensions\(\)\.fontScale\)/);
  assert.match(shell, /bridgeScript\(\{[\s\S]*?textScale,[\s\S]*?\}\)/);
  assert.match(shell, /textZoom=\{100\}/);
});

test("a new font size does not restart Android's activity", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const plugin = require("../plugins/with-calls.js");
  const main = { $: { "android:name": ".MainActivity", "android:configChanges": "keyboard|orientation" }, "intent-filter": [{ action: [{ $: { "android:name": "android.intent.action.MAIN" } }], category: [{ $: { "android:name": "android.intent.category.LAUNCHER" } }] }] };
  plugin.withCallActivity({ manifest: { application: [{ $: { "android:name": ".MainApplication" }, activity: [main] }] } });
  assert.ok(main.$["android:configChanges"].split("|").includes("fontScale"));
});
