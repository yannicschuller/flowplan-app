// One capture sheet in the app (flowplan#1042): the title's shorthand as
// 📅/🔁/🔔 chips (POST /api/mobile/capture/parse), "Due today" off once the
// text names a date, Save asking the instance to read the shorthand again,
// the last target remembered, and the page's quick capture opening the
// same sheet through the bridge.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { captureKind, captureParse, draftChips, dueSwitch, parseDraft, parserMissing, parseRememberedTarget, repeatLabel, serializeTarget, shorthandApplies, type CaptureDraft } from "../src/capture-draft";
import { captureRequest } from "../src/widgets/api";
import { bridgeScript, parsePageMessage } from "../src/bridge-script";
import { LASTING_KEYS } from "../src/profiles";
import { setClock } from "../src/i18n";

afterEach(() => setClock(null));
const connection = { server: "https://flowplan.example", token: "fpd_test", lang: "en" };
const today = "2026-12-10";
const draft: CaptureDraft = {
  title: "Call Anna",
  due: { date: "2026-12-11", time: "15:00", fromRepeat: false },
  repeat: { rule: "weekly/1/d=5", freq: "weekly", interval: 1, weekdays: [5] },
  reminder: { at: "2026-12-11T14:00", offset: 60 },
  chips: [
    { kind: "date", raw: "tomorrow 3pm" },
    { kind: "repeat", raw: "every Friday" },
    { kind: "reminder", raw: "!1h" },
  ],
};

test("the instance reads the title: a JSON POST with the device token, the answer checked", async () => {
  const calls: { url: string; init: { method?: string; headers: Record<string, string>; body?: unknown } }[] = [];
  const fetcher = async (url: string, init: { method?: string; headers: Record<string, string>; body?: unknown }) => {
    calls.push({ url, init });
    return { status: 200, ok: true, json: async () => draft };
  };
  const result = await captureParse(connection, "Call Anna tomorrow 3pm every Friday !1h", today, fetcher);
  assert.deepEqual(result, { ok: true, value: draft });
  assert.equal(calls[0].url, "https://flowplan.example/api/mobile/capture/parse?lang=en");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, "Bearer fpd_test");
  assert.equal(calls[0].init.headers["Content-Type"], "application/json");
  // With the device's time zone (flowplan#1266: "in 30 min" from now there).
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { text: "Call Anna tomorrow 3pm every Friday !1h", today, locale: "en", ...(zone ? { zone } : {}) });
  // An instance from before #1042 (404) or a strange answer: no chips.
  const old = async () => ({ status: 404, ok: false, json: async () => ({ error: "Nicht gefunden" }) });
  assert.equal((await captureParse(connection, "x", today, old)).ok, false);
  const odd = async () => ({ status: 200, ok: true, json: async () => ({ chips: "no" }) });
  assert.equal((await captureParse(connection, "x", today, odd)).ok, false);
});

test("answers are checked field by field", () => {
  assert.equal(parseDraft(null), null);
  assert.deepEqual(parseDraft({ title: "x", due: { date: "soon" }, repeat: { rule: "r", freq: "hourly", interval: 1 }, reminder: { at: "later", offset: 0 }, chips: [{ kind: "tag", raw: "#a" }] }), {
    title: "x",
    due: null,
    repeat: null,
    reminder: null,
    chips: [],
  });
});

test("the chips in the person's language, in the order of My tasks", () => {
  setClock(true);
  assert.deepEqual(
    draftChips(draft, today, "en").map((c) => c.label),
    ["📅 Tomorrow 15:00", "🔁 Every Fri", "🔔 Tomorrow 14:00"],
  );
  // The weekday's short name is the system's ("Fr" or "Fr.").
  const german = draftChips(draft, today, "de").map((c) => c.label);
  assert.deepEqual([german[0], german[2]], ["📅 Morgen 15:00", "🔔 Morgen 14:00"]);
  assert.match(german[1], /^🔁 Jeden Fr\.?$/);
  // A reminder today shows its time only; nothing without a draft.
  assert.deepEqual(draftChips({ ...draft, due: null, repeat: null, reminder: { at: `${today}T17:30`, offset: 0 } }, today, "en").map((c) => c.label), ["🔔 17:30"]);
  assert.deepEqual(draftChips(null, today, "en"), []);
  // Every language has the words of the repeat chip.
  for (const lang of ["de", "en", "es", "fr", "hi", "pl", "pt", "pt-BR", "ru", "zh", "zh-Hant"] as const)
    for (const rule of [
      { rule: "", freq: "daily" as const, interval: 1 },
      { rule: "", freq: "daily" as const, interval: 3 },
      { rule: "", freq: "weekly" as const, interval: 1, weekdays: [1, 2, 3, 4, 5] },
      { rule: "", freq: "weekly" as const, interval: 2, weekdays: [1] },
      { rule: "", freq: "monthly" as const, interval: 1, day: 31, done: true },
      { rule: "", freq: "monthly" as const, interval: 2, day: 15 },
      { rule: "", freq: "yearly" as const, interval: 2 },
    ]) {
      const label = repeatLabel(rule, lang);
      assert.ok(label && !/[{}]/.test(label) && !/^repeat/.test(label), `${lang}: ${label}`);
    }
  assert.equal(repeatLabel({ rule: "", freq: "monthly", interval: 1, day: 31, done: true }, "en"), "Monthly on the last day · after completion");
  assert.equal(repeatLabel({ rule: "", freq: "weekly", interval: 2, weekdays: [1] }, "en"), "Every 2 weeks: Mon");
});

test("'Due today' goes off when the text names a date and comes back without one – unless the person set it", () => {
  let state = { on: true, auto: false };
  state = dueSwitch(state, true, true);
  assert.deepEqual(state, { on: false, auto: true });
  state = dueSwitch(state, false, true);
  assert.deepEqual(state, { on: true, auto: false });
  // Set on by hand while the date is there: it stays.
  assert.deepEqual(dueSwitch({ on: true, auto: false }, true, true), { on: false, auto: true });
  assert.deepEqual(dueSwitch({ on: false, auto: false }, false, true), { on: false, auto: false });
  assert.deepEqual(dueSwitch({ on: false, auto: false }, true, false), { on: false, auto: false });
  // The shorthand counts for tasks, and for notes into a database.
  assert.equal(shorthandApplies("task", "document"), true);
  assert.equal(shorthandApplies("note", "database"), true);
  assert.equal(shorthandApplies("note", "document"), false);
});

test("Save asks the instance to read the title again, with the device's day, language and zone", () => {
  const base = { mode: "task" as const, targetId: "page-1", title: "Call Anna tomorrow !", text: "", dueToday: false, today };
  assert.deepEqual(captureRequest({ ...base, shorthand: { locale: "de", zone: "Europe/Berlin" } }).body, {
    targetId: "page-1",
    title: "Call Anna tomorrow !",
    parse: true,
    today,
    locale: "de",
    zone: "Europe/Berlin",
  });
  // A language the parser does not read goes without one.
  assert.equal(captureRequest({ ...base, shorthand: { locale: "pl", zone: "Europe/Warsaw" } }).body.locale, undefined);
  // Without it: as before.
  assert.deepEqual(captureRequest(base).body, { targetId: "page-1", title: "Call Anna tomorrow !" });
});

test("the last target is kept per profile and read back carefully", () => {
  assert.ok((LASTING_KEYS as readonly string[]).includes("captureTarget"));
  const target = { id: "0f8fad5b-d9cb-469f-a165-70867728950e", name: "Backlog", kind: "database" };
  assert.deepEqual(parseRememberedTarget(serializeTarget(target)), target);
  for (const raw of [null, "", "{", "[]", '{"id":"../x"}']) assert.equal(parseRememberedTarget(raw), null, String(raw));
  const screen = readFileSync(join(import.meta.dirname, "..", "src/screens/Capture.tsx"), "utf8");
  assert.match(screen, /store\.captureTarget\(\)/);
  assert.match(screen, /store\.setCaptureTarget\(/);
  assert.match(screen, /shorthand: \{ locale: locale\(\), zone: timeZone\(\) \}/);
});

test("the page's quick capture opens the app's sheet (window.FlowplanApp.quickCapture)", () => {
  const script = bridgeScript({ server: connection.server, platform: "android", version: "1.3.2" });
  assert.match(script, /quickCapture: \(\) => post\(\{ type: "quickCapture" \}\)/);
  assert.deepEqual(parsePageMessage(JSON.stringify({ type: "quickCapture" })), { type: "quickCapture" });
  const app = readFileSync(join(import.meta.dirname, "..", "src/App.tsx"), "utf8");
  assert.match(app, /case "quickCapture":\s*\n\s*setCapture\(\{ mode: "note" \}\);/);
});

// flowplan#1120: "As a task" instead of "Due today", as on the desktop.
test("“As a task”: the switch decides note or task where the instance reads the shorthand", () => {
  assert.equal(captureKind("task", true, true), "task");
  assert.equal(captureKind("task", false, true), "note");
  assert.equal(captureKind("note", true, true), "task");
  assert.equal(captureKind("note", false, true), "note");
  // Without the parser (before flowplan#1042): the sheet's mode, "Due today" stays.
  assert.equal(captureKind("task", false, false), "task");
  assert.equal(captureKind("note", true, false), "note");
  assert.equal(parserMissing({ ok: false, status: 404, error: "" }), true);
  assert.equal(parserMissing({ ok: false, status: 0, error: "" }), false);
  assert.equal(parserMissing({ ok: false, status: 500, error: "" }), false);
  assert.equal(parserMissing({ ok: false, signedOut: true }), false);
  assert.equal(parserMissing({ ok: true, value: null }), false);
});

test("“As a task”: the sheet shows it, sends no “due today” with a parser, and keeps “Due today” for older instances", () => {
  const code = readFileSync(join(__dirname, "..", "src/screens/Capture.tsx"), "utf8");
  assert.match(code, /t\("captureAsTask"\)/);
  assert.match(code, /const today = !parses && kind === "task" && dueToday;/);
  assert.match(code, /\) : mode === "task" \? \(\s*<View[^>]*>\s*<Text[^>]*>\{t\("captureDueToday"\)\}/);
  // A task without a date in the title is saved without one.
  const plain = captureRequest({ mode: "task", targetId: "t", title: "Anna anrufen", text: "", dueToday: false, today: "2026-12-13", shorthand: { locale: "de", zone: "Europe/Berlin" } });
  assert.equal(plain.action, "capture.task");
  assert.equal("due" in plain.body, false);
  assert.equal(plain.body.parse, true);
});
