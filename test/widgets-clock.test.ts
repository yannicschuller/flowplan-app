// Times of day in widgets and Live Activities follow the device's 24-hour
// setting (#959: "Updated 9:50 AM" on an Android set to 24 hours), in every
// language; unknown, the language's own clock.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { clockTime, setClock, strings, type Locale } from "../src/i18n";
import { formatWhen, freshness } from "../src/admin";
import { sampleConfig, suiteView, updatedLine } from "../src/widgets/present";
import { normalizeConfig } from "../src/widgets/suite";
import { focusActivity } from "../src/activities";

const at = new Date(2026, 11, 7, 9, 50).getTime();
const evening = new Date(2026, 11, 7, 21, 5).getTime();
const now = new Date(2026, 11, 7, 10, 0).getTime();
const root = join(__dirname, "..");
afterEach(() => setClock(null));

test("24 hours on the device: no AM/PM in any language", () => {
  setClock(true);
  for (const lang of Object.keys(strings) as Locale[]) {
    const text = clockTime(evening, lang);
    assert.match(text, /21[:.]05/, `${lang}: ${text}`);
    assert.doesNotMatch(text, /AM|PM|上午|下午/i, `${lang}: ${text}`);
  }
  assert.equal(clockTime(at, "en"), "09:50");
  assert.equal(clockTime(new Date(2026, 11, 7, 0, 5).getTime(), "en"), "00:05");
});

test("12 hours on the device: AM/PM also in German", () => {
  setClock(false);
  assert.match(clockTime(evening, "en"), /^9:05\s?PM$/);
  assert.match(clockTime(evening, "de"), /^9:05\s?PM$/i);
  assert.doesNotMatch(clockTime(evening, "de"), /21/);
});

test("unknown: the language's clock", () => {
  setClock(null);
  assert.equal(clockTime(evening, "de"), "21:05");
  assert.match(clockTime(evening, "en"), /PM/);
});

test("the widget footers: Android's 'Updated …' and the administrators' widgets", () => {
  setClock(true);
  assert.equal(updatedLine(at, now, "en").updated, "Updated 09:50");
  assert.equal(formatWhen(at, now, "en"), "09:50");
  assert.equal(freshness(at, now, "en").updatedAt, "Updated 09:50");
  const view = suiteView("study", normalizeConfig("study", {}), { id: "1", kind: "study", ok: true, data: { due: 3, decks: [] } }, { locale: "en", today: "2026-12-07", signedIn: true, now, fetchedAt: at });
  assert.equal(view.updated, "Updated 09:50");
  setClock(false);
  assert.match(updatedLine(at, now, "en").updated, /^Updated 9:50\s?AM$/);
});

test("a deadline with a time and the focus Live Activity follow the clock", () => {
  setClock(true);
  const due = new Date(2026, 11, 9, 21, 5).toISOString();
  const view = suiteView("deadline", sampleConfig("deadline"), { id: "1", kind: "deadline", ok: true, data: { title: "Report", url: "/", due } }, { locale: "en", today: "2026-12-07", signedIn: true, now });
  assert.ok(view.state === "deadline" && /21:05/.test(view.due) && !/PM/.test(view.due), JSON.stringify(view));
  const focus = focusActivity({ phase: "focus", startedAt: now, focusEndsAt: evening, breakEndsAt: evening + 300_000, task: null }, "en", now)!;
  assert.match(focus.untilLabel, /21:05/);
});

test("the device's setting is asked wherever the app's language is set", () => {
  for (const file of ["src/App.tsx", "src/native/widget-task.ts", "src/native/background.ts", "src/native/notification-actions.ts", "src/screens/WidgetConfig.tsx"]) {
    const source = readFileSync(join(root, file), "utf8");
    assert.match(source, /applyDeviceLocale\(\)/, file);
    assert.doesNotMatch(source, /setLocale\(/, file);
  }
  assert.match(readFileSync(join(root, "src/native/device-locale.ts"), "utf8"), /uses24hourClock/);
  // No time of day formatted past the clock.
  for (const file of ["src/widgets/present.ts", "src/admin.ts", "src/activities.ts", "src/summary.ts"])
    assert.doesNotMatch(readFileSync(join(root, file), "utf8"), /hour: "2-digit"/, file);
});
