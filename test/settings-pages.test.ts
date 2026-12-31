import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { closeRequest, settingsRows, type SettingsFacts } from "../src/settings-pages";
import { t } from "../src/i18n";

// The app settings' start page (flowplan#1756): which rows it has and what
// they show.
const now = Date.parse("2026-12-20T12:00:00Z");
const copy = { enabled: true, since: 1, lastRefresh: now - 2 * 3_600_000, bytes: 48_000_000 };
const iphone: SettingsFacts = {
  platform: "ios",
  signedIn: true,
  hasProfile: true,
  pushAvailable: true,
  pushGranted: true,
  calendars: 2,
  watchSupported: true,
  watchConnected: true,
  copy,
};
const rows = (facts: Partial<SettingsFacts> = {}) => {
  const { main, more } = settingsRows({ ...iphone, ...facts }, now, "de");
  return [...main, ...more].map((row) => [row.page, t(row.title, {}, "de"), row.value]);
};
const value = (page: string, facts: Partial<SettingsFacts>) => rows(facts).find((row) => row[0] === page)?.[2];

test("iPhone, signed in: every area with its state, the rare ones last", () => {
  assert.deepEqual(rows(), [
    ["notifications", "Mitteilungen", "An"],
    ["calendars", "Kalender", "2 Kalender"],
    ["widgets", "Widgets & Watch", "Uhr verbunden"],
    ["offline", "Offline-Kopie", "vor 2 Stunden"],
    ["updates", "Updates & Bewertung", ""],
    ["advanced", "Erweitert", ""],
  ]);
});

test("Android: any watch, and no App Store updates", () => {
  assert.deepEqual(rows({ platform: "android", watchSupported: false, watchConnected: false }), [
    ["notifications", "Mitteilungen", "An"],
    ["calendars", "Kalender", "2 Kalender"],
    ["widgets", "Widgets & Uhr", ""],
    ["offline", "Offline-Kopie", "vor 2 Stunden"],
    ["advanced", "Erweitert", ""],
  ]);
});

test("signed out: no calendars and no Apple Watch; without a profile nothing advanced", () => {
  assert.deepEqual(rows({ signedIn: false }).map((row) => row[0]), ["notifications", "widgets", "offline", "updates", "advanced"]);
  assert.deepEqual(rows({ signedIn: false })[1], ["widgets", "Widgets", ""]);
  assert.deepEqual(rows({ signedIn: false, hasProfile: false }).map((row) => row[0]), ["notifications", "widgets", "offline", "updates"]);
  // An iPad has no Apple Watch.
  assert.deepEqual(rows({ watchSupported: false, watchConnected: false })[2], ["widgets", "Widgets", ""]);
});

test("notifications: on only when they really arrive, nothing where the page has to explain", () => {
  assert.equal(value("notifications", { pushGranted: false }), "Aus");
  assert.equal(value("notifications", { pushGranted: null }), "");
  assert.equal(value("notifications", { signedIn: false }), "");
  assert.equal(value("notifications", { pushAvailable: false }), "");
});

test("calendars are counted in the language's plural forms", () => {
  assert.equal(value("calendars", { calendars: 0 }), "Aus");
  const count = (calendars: number, lang: "en" | "pl" | "ru") => settingsRows({ ...iphone, calendars }, now, lang).main[1].value;
  assert.deepEqual([1, 3].map((n) => count(n, "en")), ["1 calendar", "3 calendars"]);
  assert.deepEqual([1, 3, 5].map((n) => count(n, "pl")), ["1 kalendarz", "3 kalendarze", "5 kalendarzy"]);
  assert.deepEqual([21, 22, 25].map((n) => count(n, "ru")), ["21 календарь", "22 календаря", "25 календарей"]);
});

test("the offline copy: its age, off, or nothing while it is not known or not complete", () => {
  assert.equal(value("offline", { copy: { ...copy, enabled: false } }), "Aus");
  assert.equal(value("offline", { copy: { ...copy, lastRefresh: null } }), "");
  assert.equal(value("offline", { copy: null }), "");
  assert.equal(value("offline", { copy: undefined }), "");
});

test("Android's back leaves a page first; the iOS swipe down always closes", () => {
  assert.equal(closeRequest("android", "calendars"), "start");
  assert.equal(closeRequest("android", null), "close");
  assert.equal(closeRequest("ios", "calendars"), "close");
  const settings = readFileSync(new URL("../src/screens/Settings.tsx", import.meta.url), "utf8");
  assert.match(settings, /onRequestClose=\{requestClose\}/);
  // Every opening starts on the start page; back from the app lock or a call is none.
  assert.match(settings, /if \(props\.open\) setPage\(null\);/);
});

test("every row has its page", () => {
  const settings = readFileSync(new URL("../src/screens/Settings.tsx", import.meta.url), "utf8");
  for (const [page] of rows()) assert.ok(settings.includes(`case "${page}":`), String(page));
});
