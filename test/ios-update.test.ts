import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compareVersions, lookupUrl, offerRelease, parseLookup, parseStoreCheck, storeCheckDue, storeLink } from "../src/ios/update-check";

const root = join(__dirname, "..");
const BUNDLE = "org.flowplan.app";
const DAY = 24 * 60 * 60 * 1000;
const answer = (result: Record<string, unknown>) => ({ resultCount: 1, results: [result] });
const release = { bundleId: BUNDLE, version: "1.2.0", trackId: 6740000001, trackViewUrl: "https://apps.apple.com/de/app/flowplan/id6740000001?uo=4" };

test("App Store check: Apple's lookup with the bundle id and the store's country only", () => {
  assert.equal(lookupUrl(BUNDLE, "DE"), "https://itunes.apple.com/lookup?bundleId=org.flowplan.app&country=de");
  assert.equal(lookupUrl(BUNDLE), "https://itunes.apple.com/lookup?bundleId=org.flowplan.app");
  // Not a two-letter region (419, a script tag): no country.
  assert.equal(lookupUrl(BUNDLE, "419"), "https://itunes.apple.com/lookup?bundleId=org.flowplan.app");
  assert.equal(lookupUrl(BUNDLE, null), "https://itunes.apple.com/lookup?bundleId=org.flowplan.app");
});

test("App Store check: only this app's release, with a safe link", () => {
  assert.deepEqual(parseLookup(answer(release), BUNDLE), { version: "1.2.0", trackId: 6740000001, url: "https://apps.apple.com/de/app/flowplan/id6740000001?uo=4" });
  assert.equal(storeLink(parseLookup(answer(release), BUNDLE)!), "itms-apps://apps.apple.com/app/id6740000001");
  // Not in that store, another app, broken answers.
  assert.equal(parseLookup({ resultCount: 0, results: [] }, BUNDLE), null);
  assert.equal(parseLookup(answer({ ...release, bundleId: "org.other.app" }), BUNDLE), null);
  assert.equal(parseLookup(answer({ ...release, version: "1.2.0-beta" }), BUNDLE), null);
  assert.equal(parseLookup(answer({ ...release, trackId: "x" }), BUNDLE), null);
  assert.equal(parseLookup(null, BUNDLE), null);
  assert.equal(parseLookup({ results: "nope" }, BUNDLE), null);
  // Another host than Apple's for the page: the app's page by its id.
  assert.equal(parseLookup(answer({ ...release, trackViewUrl: "https://evil.example/app" }), BUNDLE)!.url, "https://apps.apple.com/app/id6740000001");
  assert.equal(parseLookup(answer({ ...release, trackViewUrl: "http://apps.apple.com/app/id1" }), BUNDLE)!.url, "https://apps.apple.com/app/id6740000001");
});

test("App Store check: semantic versions, once a day, 'Later' quiet until a newer one", () => {
  assert.equal(compareVersions("1.1.11", "1.1.9"), 1);
  assert.equal(compareVersions("1.2", "1.2.0"), 0);
  assert.equal(compareVersions("1.10.0", "1.9.9"), 1);
  assert.equal(compareVersions("1.0.15", "1.1.0"), -1);

  const now = Date.parse("2026-11-30T10:00:00Z");
  assert.deepEqual(parseStoreCheck(null), { at: 0 });
  assert.deepEqual(parseStoreCheck("{"), { at: 0 });
  assert.deepEqual(parseStoreCheck(JSON.stringify({ at: 5, skipped: "<script>" })), { at: 5 });
  assert.equal(storeCheckDue({ at: 0 }, now), true);
  assert.equal(storeCheckDue({ at: now - DAY + 1000 }, now), false);
  assert.equal(storeCheckDue({ at: now - DAY }, now), true);

  const store = parseLookup(answer(release), BUNDLE)!;
  assert.equal(offerRelease(store, "1.1.11", { at: 0 }), true);
  // Installed the same or newer (TestFlight, a build ahead of the store): nothing.
  assert.equal(offerRelease(store, "1.2.0", { at: 0 }), false);
  assert.equal(offerRelease(store, "1.3.0", { at: 0 }), false);
  assert.equal(offerRelease(store, "", { at: 0 }), false);
  // "Later" to 1.2.0: quiet for it, asked again for 1.2.1.
  const later = parseStoreCheck(JSON.stringify({ at: now, skipped: "1.2.0" }));
  assert.equal(offerRelease(store, "1.1.11", later), false);
  assert.equal(offerRelease({ ...store, version: "1.2.1" }, "1.1.11", later), true);
});

test("App Store check: only iOS App Store installs, a switch in the settings, started like Android's", () => {
  const source = readFileSync(join(root, "src/ios-update.ts"), "utf8");
  assert.match(source, /Platform\.OS !== "ios"/);
  assert.match(source, /installSource\(\) !== "appStore"/);
  assert.match(source, /store\.storeUpdates\(\)/);
  assert.match(source, /credentials: "omit"/);
  const swift = readFileSync(join(root, "modules/flowplan-native/ios/FlowplanNativeModule.swift"), "utf8");
  assert.match(swift, /Function\("installSource"\)[\s\S]*?case "sandboxReceipt": return "sandbox"/);
  const app = readFileSync(join(root, "src/App.tsx"), "utf8");
  assert.equal((app.match(/void checkStoreUpdate\(\);/g) ?? []).length, 2);
  const settings = readFileSync(join(root, "src/screens/SettingsPages.tsx"), "utf8");
  assert.match(settings, /Platform\.OS === "ios" \? \([\s\S]*?t\("appStoreUpdates"\)[\s\S]*?store\.setStoreUpdates\(on\)/);
});
