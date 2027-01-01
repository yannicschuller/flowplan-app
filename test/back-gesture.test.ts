// Android 13 to 15 with the predictive back: the system asks nobody and leaves
// the app unless the app has said that back is its own (test/screen.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { openWindow, SERVER } from "./window";
import { goBack, load, show, stubs } from "./screen";

stubs["/certs/review"] = { CertificateRefused: class extends Error {}, checkServerTrusting: async () => ({}) };
const PROFILE = { id: "p1", server: SERVER, name: "Work" };
const profiles = { profiles: [PROFILE], active: "p1" };

test("\"Add profile\": back is Cancel; the page behind it hears nothing of it", async () => {
  const window = openWindow("android");
  await window.arrives(`${SERVER}/#page=1`);
  await window.says({ type: "backState", canGoBack: true });
  assert.equal(goBack(), true);
  assert.equal(window.ran.filter((script) => script.includes("FlowplanNavigation")).length > 0, true, "the page's own step");
  window.ran.length = 0;
  // Over the page.
  await window.give({ active: false });
  let cancelled = 0;
  const { Setup } = load("../src/screens/Setup.tsx", "android");
  const setup = show(Setup, { profiles, suggested: null, add: true, onConnect: () => {}, onSwitch: () => {}, onCancel: () => void cancelled++ });
  // The page behind goes on reporting.
  await window.says({ type: "backState", canGoBack: false });
  await window.says({ type: "backState", canGoBack: true });
  assert.equal(goBack(), true, "does not leave the app");
  assert.equal(cancelled, 1);
  assert.deepEqual(window.ran.filter((script) => script.includes("FlowplanNavigation")), []);
  setup.leave();
  await window.give({ active: true });
  assert.equal(goBack(), true);
  assert.equal(cancelled, 1);
  assert.ok(window.ran.some((script) => script.includes("FlowplanNavigation")), "the page's again");
  window.leave();
});

test("the first start has nowhere to go back to: the system's", () => {
  const { Setup } = load("../src/screens/Setup.tsx", "android");
  const setup = show(Setup, { profiles: { profiles: [], active: null }, suggested: null, onConnect: () => {}, onSwitch: () => {} });
  assert.equal(goBack(), false);
  setup.leave();
});

test("the address form of a profile never signed in: back closes it, then the next one is the system's", async () => {
  const { Setup } = load("../src/screens/Setup.tsx", "android");
  const setup = show(Setup, { profiles, suggested: null, unsigned: PROFILE, onReplace: () => {}, onRemove: () => {}, onConnect: () => {}, onSwitch: () => {} });
  assert.equal(goBack(), false);
  await setup.press("Change address");
  assert.ok(setup.button("Save"));
  assert.equal(goBack(), true);
  await setup.settle();
  assert.equal(setup.button("Save"), undefined);
  assert.equal(goBack(), false);
  setup.leave();
});
