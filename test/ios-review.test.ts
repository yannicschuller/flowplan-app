import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ACTIVE_BEFORE_ASKING, dayKey, EMPTY, markAsked, parseReviewState, recordUse, reviewDue, WRITE_REVIEW_URL, type ReviewState } from "../src/ios/review";

const root = join(__dirname, "..");
const DAY = 24 * 60 * 60 * 1000;
// Noon local time, so adding whole days never crosses midnight twice.
const START = new Date(2026, 0, 5, 12).getTime();

// Used on `days` different days, the first `age` days ago.
const used = (days: number, age: number): ReviewState => {
  let state = { ...EMPTY };
  for (let i = 0; i < days; i++) state = recordUse(state, START + Math.round((i * age) / Math.max(days - 1, 1)) * DAY);
  return state;
};

test("review: a new day counts once, the first use is kept", () => {
  let state = recordUse({ ...EMPTY }, START);
  assert.deepEqual(state, { ...EMPTY, first: START, days: 1, lastDay: dayKey(START) });
  // Later the same day: nothing changes (the same object, nothing written).
  assert.equal(recordUse(state, START + 3 * 60 * 60 * 1000), state);
  state = recordUse(state, START + DAY);
  assert.equal(state.days, 2);
  assert.equal(state.first, START);
  // Back to a day already counted (the clock went back): counted again, once.
  state = recordUse(state, START);
  assert.equal(state.days, 3);
});

test("review: the local day starts at midnight", () => {
  assert.equal(dayKey(new Date(2026, 2, 9, 0, 0).getTime()), "2026-03-09");
  assert.equal(dayKey(new Date(2026, 2, 9, 23, 59).getTime()), "2026-03-09");
  assert.notEqual(dayKey(new Date(2026, 2, 9, 23, 59).getTime()), dayKey(new Date(2026, 2, 10, 0, 1).getTime()));
});

test("review: only after 5 days of use and 14 days since the first", () => {
  const now = START + 20 * DAY;
  assert.equal(reviewDue(used(5, 14), now, "1.4.1"), true);
  assert.equal(reviewDue(used(4, 14), now, "1.4.1"), false, "4 days of use");
  // 5 days of use, but the first only 10 days ago.
  assert.equal(reviewDue(used(5, 10), START + 10 * DAY, "1.4.1"), false);
  assert.equal(reviewDue(used(5, 10), START + 14 * DAY - 1, "1.4.1"), false);
  assert.equal(reviewDue(used(5, 10), START + 14 * DAY, "1.4.1"), true);
  assert.equal(reviewDue({ ...EMPTY }, now, "1.4.1"), false, "never used");
  // The clock before the first use.
  assert.equal(reviewDue(used(5, 14), START - DAY, "1.4.1"), false);
});

test("review: at most once in 120 days, never twice for the same version", () => {
  const state = used(6, 20);
  const asked = markAsked(state, START + 30 * DAY, "1.4.1");
  assert.equal(reviewDue(asked, START + 30 * DAY + 1, "1.4.2"), false);
  assert.equal(reviewDue(asked, START + 149 * DAY, "1.4.2"), false);
  assert.equal(reviewDue(asked, START + 150 * DAY, "1.4.2"), true);
  // The same version stays quiet, however long ago.
  assert.equal(reviewDue(asked, START + 400 * DAY, "1.4.1"), false);
  // The clock went back before the last time.
  assert.equal(reviewDue(asked, START + 29 * DAY, "1.4.2"), false);
});

test("review: no version, no prompt", () => {
  const state = used(5, 14);
  for (const version of [null, undefined, "", "1.4.1-beta", "next"]) assert.equal(reviewDue(state, START + 20 * DAY, version), false, String(version));
});

test("review: the stored state is read carefully", () => {
  assert.deepEqual(parseReviewState(null), EMPTY);
  assert.deepEqual(parseReviewState("{"), EMPTY);
  assert.deepEqual(parseReviewState("[]"), { ...EMPTY });
  assert.deepEqual(parseReviewState(JSON.stringify({ first: "x", days: -2, lastDay: "today", askedAt: NaN, askedVersion: "<b>" })), EMPTY);
  const state = markAsked(used(5, 14), START + 20 * DAY, "1.4.1");
  assert.deepEqual(parseReviewState(JSON.stringify(state)), state);
});

test("review: two minutes in the page, then the App Store's own prompt", () => {
  assert.equal(ACTIVE_BEFORE_ASKING, 2 * 60 * 1000);
  assert.equal(WRITE_REVIEW_URL, "itms-apps://apps.apple.com/app/id6825801344?action=write-review");
  // The App Store id is the one the README links to.
  assert.ok(readFileSync(join(root, "README.md"), "utf8").includes("https://apps.apple.com/app/id6825801344"));
});

test("review: iOS only – expo-store-review is not linked on Android and loaded only on iOS", () => {
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.ok(pkg.dependencies["expo-store-review"]);
  assert.ok(pkg.expo.autolinking.android.exclude.includes("expo-store-review"));
  const source = readFileSync(join(root, "src/ios-review.ts"), "utf8");
  assert.doesNotMatch(source, /^import .*expo-store-review/m);
  for (const fn of ["reviewUse", "askForReview", "openWriteReview"]) assert.match(source, new RegExp(`export (async )?function ${fn}\\(.*\\) \\{\\n  if \\(Platform\\.OS !== "ios"`), fn);
  // Nothing else in the app imports it.
  assert.doesNotMatch(readFileSync(join(root, "src/App.tsx"), "utf8"), /expo-store-review/);
  for (const file of ["Settings", "SettingsPages"]) assert.doesNotMatch(readFileSync(join(root, `src/screens/${file}.tsx`), "utf8"), /expo-store-review/);
});
