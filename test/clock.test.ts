// The person's time format (flowplan#1276): their "12"/"24" in Flowplan
// wins over the device's clock in everything the app formats itself –
// widgets, Live Activities, the capture sheet, the administrators' times –
// and "Automatic" is the device's. The app asks each instance (GET
// /api/me/clock) and tells it the device's clock (PUT /api/me/device-clock);
// an instance from before (404) changes nothing.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { clockHours24, clockTime, resolveHours24, setClock, setPersonClock, withClock, type PersonClock } from "../src/i18n";
import {
  CLOCK_REFRESH_MS,
  fetchPersonClock,
  parseClockRecord,
  parsePersonClock,
  reportDeviceClock,
  resetReported,
  serializeClockRecord,
  syncClocks,
  type ClockRecord,
} from "../src/clock";
import { liveActivityLabels, focusActivity } from "../src/activities";
import { draftChips, parseDraft } from "../src/capture-draft";
import { freshness } from "../src/admin";
import { sampleConfig, suiteView } from "../src/widgets/present";
import { widgetProfilesFor, widgetSessionFor } from "../src/widgets/suite";
import { addProfile } from "../src/profiles";
import { LASTING_KEYS } from "../src/profiles";

const root = join(__dirname, "..");
const evening = new Date(2026, 11, 7, 21, 5).getTime();
const now = new Date(2026, 11, 7, 10, 0).getTime();
const auto = (hours24: boolean | null = null): PersonClock => ({ clock: "auto", hours24 });

afterEach(() => {
  setClock(null);
  setPersonClock(null);
  resetReported();
});

test("the person's 12 or 24 wins; Automatic is the device's, else what the instance resolved", () => {
  assert.equal(resolveHours24({ clock: "24", hours24: false }, false), true);
  assert.equal(resolveHours24({ clock: "12", hours24: true }, true), false);
  assert.equal(resolveHours24(auto(false), true), true);
  assert.equal(resolveHours24(auto(false), null), false);
  assert.equal(resolveHours24(auto(), null), null);
  // An instance from before (no setting): the device alone.
  assert.equal(resolveHours24(null, true), true);
  assert.equal(resolveHours24(null, null), null);
});

test("clockTime follows the person's setting over the device's", () => {
  setClock(true);
  setPersonClock({ clock: "12", hours24: false });
  assert.match(clockTime(evening, "de"), /^9:05\s?PM$/i);
  assert.equal(clockHours24(), false);
  setClock(false);
  setPersonClock({ clock: "24", hours24: true });
  assert.equal(clockTime(evening, "en"), "21:05");
  setPersonClock(auto(true));
  assert.match(clockTime(evening, "en"), /^9:05\s?PM$/);
  setPersonClock(null);
  assert.match(clockTime(evening, "en"), /^9:05\s?PM$/);
});

test("12 hours: the hour without a leading zero", () => {
  setPersonClock({ clock: "12", hours24: false });
  assert.match(clockTime(new Date(2026, 11, 7, 9, 5).getTime(), "en"), /^9:05\s?AM$/);
});

test("withClock: one widget of another profile drawn in that profile's clock, then back", () => {
  setClock(true);
  const inner = withClock(false, () => [clockTime(evening, "en"), withClock(null, () => clockHours24())]);
  assert.match(inner[0] as string, /PM/);
  assert.equal(inner[1], null);
  assert.equal(clockTime(evening, "en"), "21:05");
  // Also when drawing throws.
  assert.throws(() => withClock(false, () => {
    throw new Error("draw");
  }));
  assert.equal(clockHours24(), true);
});

test("widgets, Live Activities, capture chips and the administrators' times follow it", () => {
  setClock(true);
  setPersonClock({ clock: "12", hours24: false });
  const due = new Date(2026, 11, 9, 21, 5).toISOString();
  const view = suiteView("deadline", sampleConfig("deadline"), { id: "1", kind: "deadline", ok: true, data: { title: "Report", url: "/", due } }, { locale: "en", today: "2026-12-07", signedIn: true, now });
  assert.ok(view.state === "deadline" && /9:05\s?PM/.test(view.due), JSON.stringify(view));
  const focus = focusActivity({ phase: "focus", startedAt: now, focusEndsAt: evening, breakEndsAt: evening + 300_000, task: null }, "en", now)!;
  assert.match(focus.untilLabel, /9:05\s?PM/);
  assert.match(freshness(new Date(2026, 11, 7, 9, 50).getTime(), now, "en").updatedAt, /9:50\s?AM/);
  const draft = parseDraft({ title: "Call Anna", due: { date: "2026-12-08", time: "21:00", fromRepeat: false }, chips: [{ kind: "date", raw: "tomorrow 9pm" }] });
  assert.deepEqual(draftChips(draft, "2026-12-07", "en").map((chip) => chip.label.replace(/\s/g, " ")), ["📅 Tomorrow 9:00 PM"]);
});

test("Live Activity labels carry the clock for the instance's pushes, when known", () => {
  assert.equal("hours24" in liveActivityLabels("de", "Europe/Berlin"), false);
  setPersonClock({ clock: "12", hours24: false });
  assert.equal(liveActivityLabels("de", "Europe/Berlin").hours24, false);
  assert.equal(liveActivityLabels("de", "Europe/Berlin", true).hours24, true);
});

test("the widgets' sessions carry each profile's clock (iOS extension)", () => {
  let state = addProfile({ profiles: [], active: null }, { server: "https://work.example", name: "Work" }, "work").state;
  state = addProfile(state, { server: "https://home.example", name: "Home" }, "home").state;
  const hours = (id: string) => (id === "home" ? false : null);
  assert.deepEqual(widgetSessionFor(state, "fpd_home", "de", () => [], null, hours), { server: "https://home.example", token: "fpd_home", profile: "home", lang: "de", hours24: false });
  const list = widgetProfilesFor(state, () => null, () => ({ light: "#000000", dark: "#ffffff" }), "de", () => [], hours);
  assert.equal(list.find((p) => p.id === "home")?.hours24, false);
  assert.equal("hours24" in list.find((p) => p.id === "work")!, false);
});

test("answers and kept records are checked", () => {
  assert.deepEqual(parsePersonClock({ clock: "12", hours24: false }), { clock: "12", hours24: false });
  assert.deepEqual(parsePersonClock({ clock: "auto" }), { clock: "auto", hours24: null });
  assert.equal(parsePersonClock({ clock: "13", hours24: true }), null);
  assert.equal(parsePersonClock(null), null);
  const record: ClockRecord = { person: { clock: "24", hours24: true }, at: 5 };
  assert.deepEqual(parseClockRecord(serializeClockRecord(record)), record);
  assert.deepEqual(parseClockRecord(serializeClockRecord({ person: null, at: 7 })), { person: null, at: 7 });
  assert.equal(parseClockRecord("{"), null);
  assert.equal(parseClockRecord(JSON.stringify({ person: { clock: "x" }, at: 1 })), null);
  assert.equal(parseClockRecord(null), null);
  assert.ok((LASTING_KEYS as readonly string[]).includes("clock"));
});

type Call = { url: string; init: { method?: string; headers: Record<string, string>; body?: unknown } };
function fakeFetch(answer: (call: Call) => { status: number; body: unknown }) {
  const calls: Call[] = [];
  const fetcher = async (url: string, init: Call["init"]) => {
    const call = { url, init };
    calls.push(call);
    const { status, body } = answer(call);
    return { status, ok: status >= 200 && status < 300, json: async () => (body === undefined ? Promise.reject(new Error("no body")) : body) };
  };
  return { calls, fetcher };
}
const work = { server: "https://work.example", token: "fpd_work", lang: "de" };
const home = { server: "https://home.example", token: "fpd_home", lang: "de" };

test("GET /api/me/clock with the device token; 404 is an instance from before", async () => {
  const ok = fakeFetch(() => ({ status: 200, body: { clock: "12", hours24: false } }));
  assert.deepEqual(await fetchPersonClock(work, ok.fetcher), { ok: true, person: { clock: "12", hours24: false } });
  assert.match(ok.calls[0].url, /^https:\/\/work\.example\/api\/me\/clock\?lang=de$/);
  assert.equal(ok.calls[0].init.headers.Authorization, "Bearer fpd_work");
  assert.equal(ok.calls[0].init.method, undefined);
  assert.deepEqual(await fetchPersonClock(work, fakeFetch(() => ({ status: 404, body: { error: "Not found" } })).fetcher), { ok: false, unsupported: true });
  assert.deepEqual(await fetchPersonClock(work, fakeFetch(() => ({ status: 500, body: {} })).fetcher), { ok: false, unsupported: false });
  assert.deepEqual(await fetchPersonClock(work, fakeFetch(() => ({ status: 401, body: {} })).fetcher), { ok: false, unsupported: false });
  assert.deepEqual(await fetchPersonClock(work, fakeFetch(() => ({ status: 200, body: { clock: "?" } })).fetcher), { ok: false, unsupported: false });
});

test("PUT /api/me/device-clock: 204 without a body counts", async () => {
  const put = fakeFetch(() => ({ status: 204, body: undefined }));
  assert.equal(await reportDeviceClock(work, true, put.fetcher), true);
  assert.equal(put.calls[0].init.method, "PUT");
  assert.deepEqual(JSON.parse(String(put.calls[0].init.body)), { hours24: true });
  assert.equal(put.calls[0].init.headers["Content-Type"], "application/json");
  assert.equal(await reportDeviceClock(work, true, fakeFetch(() => ({ status: 404, body: {} })).fetcher), false);
});

function world(answers: Record<string, { status: number; body: unknown }>) {
  const records = new Map<string, ClockRecord>();
  let device: boolean | null = true;
  let time = 1_000_000;
  const net = fakeFetch(({ url, init }) => {
    const server = new URL(url).origin;
    if (init.method === "PUT") return answers[server].status === 404 ? answers[server] : { status: 204, body: undefined };
    return answers[server];
  });
  const deps = {
    profiles: () => [
      { id: "work", connection: work },
      { id: "home", connection: home },
      { id: "away", connection: null },
    ],
    record: (id: string) => records.get(id) ?? null,
    setRecord: (id: string, record: ClockRecord) => void records.set(id, record),
    device: () => device,
    now: () => time,
    fetcher: net.fetcher,
  };
  return {
    deps,
    records,
    calls: net.calls,
    setDevice: (value: boolean | null) => (device = value),
    later: (ms: number) => (time += ms),
  };
}
const gets = (calls: Call[]) => calls.filter((c) => c.init.method !== "PUT").map((c) => new URL(c.url).origin);
const puts = (calls: Call[]) => calls.filter((c) => c.init.method === "PUT").map((c) => [new URL(c.url).origin, JSON.parse(String(c.init.body)).hours24]);

test("every signed-in profile is asked and told the device's clock once; older instances are left alone", async () => {
  const w = world({ "https://work.example": { status: 200, body: { clock: "12", hours24: false } }, "https://home.example": { status: 404, body: {} } });
  assert.deepEqual(await syncClocks(w.deps, { force: true }), ["work"]);
  assert.deepEqual(w.records.get("work"), { person: { clock: "12", hours24: false }, at: 1_000_000 });
  assert.deepEqual(w.records.get("home"), { person: null, at: 1_000_000 });
  assert.deepEqual(gets(w.calls), ["https://work.example", "https://home.example"]);
  // Told once (not the instance from before).
  assert.deepEqual(puts(w.calls), [["https://work.example", true]]);

  // Back in the foreground soon after: nothing asked or told again.
  w.calls.length = 0;
  w.later(60_000);
  assert.deepEqual(await syncClocks(w.deps), []);
  assert.deepEqual(w.calls, []);

  // The device switched to 12 hours: told; after a few minutes asked again.
  w.setDevice(false);
  w.later(CLOCK_REFRESH_MS);
  assert.deepEqual(await syncClocks(w.deps), []);
  assert.deepEqual(gets(w.calls), ["https://work.example", "https://home.example"]);
  assert.deepEqual(puts(w.calls), [["https://work.example", false]]);

  // Unknown device clock: nothing told.
  w.calls.length = 0;
  w.setDevice(null);
  resetReported();
  await syncClocks(w.deps, { force: true });
  assert.deepEqual(puts(w.calls), []);
});

test("offline or an error: the last answer stays", async () => {
  const w = world({ "https://work.example": { status: 200, body: { clock: "24", hours24: true } }, "https://home.example": { status: 200, body: { clock: "auto", hours24: null } } });
  await syncClocks(w.deps, { force: true });
  const failing = { ...w.deps, fetcher: fakeFetch(() => ({ status: 500, body: {} })).fetcher };
  w.later(CLOCK_REFRESH_MS + 1);
  assert.deepEqual(await syncClocks(failing), []);
  assert.deepEqual(w.records.get("work")?.person, { clock: "24", hours24: true });
});

test("the app wires it: sessions, Android drawing, the start, foreground and switches", () => {
  const suite = readFileSync(join(root, "src/native/suite.ts"), "utf8");
  assert.ok(suite.includes("store.shareToken(), personHours24)"), "the active session");
  assert.ok(suite.includes("store.customHeaders, personHours24))"), "every profile's session");
  assert.ok(suite.includes("withClock(personHours24("), "Android draws in the profile's clock");
  const app = readFileSync(join(root, "src/App.tsx"), "utf8");
  assert.ok((app.match(/followPersonClocks\(/g) ?? []).length >= 4, "start, foreground, sign-in, switch");
  assert.match(readFileSync(join(root, "src/native/device-locale.ts"), "utf8"), /setClock\(uses24\);\s*applyPersonClock\(\);/);
});

test("iOS: the session keeps the clock and the widgets format times with it", () => {
  const shared = readFileSync(join(root, "modules/flowplan-native/ios/WidgetShared.swift"), "utf8");
  assert.match(shared, /var hours24: Bool\? = nil/);
  assert.match(shared, /hours24: entry\["hours24"\] as\? Bool/);
  assert.match(readFileSync(join(root, "modules/flowplan-native/ios/FlowplanNativeModule.swift"), "utf8"), /hours24: session\["hours24"\] as\? Bool/);
  // No time of day in the widgets, controls or shortcuts past FPClock.
  const dirs = ["plugins/widget-suite/ios", "plugins/widget-suite/app"];
  for (const dir of dirs)
    for (const file of readdirSync(join(root, dir)).filter((f) => f.endsWith(".swift"))) {
      const source = readFileSync(join(root, dir, file), "utf8");
      assert.doesNotMatch(source, /style: \.time\)|time: \.shortened|timeStyle|\.hour\(\)/, `${dir}/${file}`);
    }
});
