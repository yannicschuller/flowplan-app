import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import config from "../app.config";
import {
  allDayDates,
  deleteLink,
  emptyState,
  eventUid,
  fetchSpaces,
  fetchWorkspaces,
  groupByAccount,
  MAX_EVENTS,
  normalColor,
  parseState,
  postSync,
  serializeState,
  splitRequests,
  syncBody,
  syncDue,
  syncRange,
  toSyncEvent,
  toSyncEvents,
  withCalendar,
  type DeviceCalendarState,
  type SyncEvent,
} from "../src/device-calendars";
import { PROFILE_KEYS, ACTIVE_ONLY_KEYS } from "../src/profiles";

// The iPhone's all-day events are at local midnight: a zone with daylight
// saving (node --test runs each file in its own process).
process.env.TZ = "Europe/Berlin";

const root = join(import.meta.dirname, "..");
const WS = "0b6f1c1e-6a9e-4c8e-9a51-3f1d2b7c9e10";
const connection = { server: "https://flowplan.example.com", token: "fpd_test", lang: "de" };

type Seen = { url: string; method?: string; headers: Record<string, string>; body?: unknown };
const fake = (status: number, body: unknown, seen: Seen[] = []) => async (url: string, init: { method?: string; headers: Record<string, string>; body?: string | FormData }) => {
  seen.push({ url, method: init.method, headers: init.headers, body: typeof init.body === "string" ? JSON.parse(init.body) : init.body });
  return { status, ok: status >= 200 && status < 300, json: async () => body };
};

test("an event's uid: the device's id and this occurrence's start, stable", () => {
  assert.equal(eventUid("42", "2026-12-24T17:00:00.000Z"), "42@2026-12-24T17:00:00.000Z");
  // The same instant written another way is the same uid.
  assert.equal(eventUid("42", "2026-12-24T18:00:00+01:00"), "42@2026-12-24T17:00:00.000Z");
  assert.equal(eventUid("42", new Date(Date.UTC(2026, 11, 24, 17))), "42@2026-12-24T17:00:00.000Z");
  // Every occurrence of a repeating event is its own row.
  const weekly = toSyncEvents(
    [
      { id: "7", title: "Standup", start: "2026-12-07T08:00:00.000Z", end: "2026-12-07T08:15:00.000Z" },
      { id: "7", title: "Standup", start: "2026-12-14T08:00:00.000Z", end: "2026-12-14T08:15:00.000Z" },
      // The same occurrence twice (an event in two lists): once.
      { id: "7", title: "Standup", start: "2026-12-14T08:00:00.000Z", end: "2026-12-14T08:15:00.000Z" },
    ],
    "ios",
  );
  assert.deepEqual(
    weekly.map((e) => e.uid),
    ["7@2026-12-07T08:00:00.000Z", "7@2026-12-14T08:00:00.000Z"],
  );
});

test("all-day events become days, the end exclusive (Android: UTC midnight)", () => {
  // Android keeps all-day events at UTC midnight, the end the midnight after.
  assert.deepEqual(allDayDates("2026-12-24T00:00:00.000Z", "2026-12-25T00:00:00.000Z", "utc"), { start: "2026-12-24", end: "2026-12-25" });
  assert.deepEqual(allDayDates("2026-12-24T00:00:00.000Z", "2026-12-27T00:00:00.000Z", "utc"), { start: "2026-12-24", end: "2026-12-27" });
  // An end of no length still makes one day.
  assert.deepEqual(allDayDates("2026-12-24T00:00:00.000Z", "2026-12-24T00:00:00.000Z", "utc"), { start: "2026-12-24", end: "2026-12-25" });
  // Across the year and a month end.
  assert.deepEqual(allDayDates("2026-12-31T00:00:00.000Z", "2027-01-01T00:00:00.000Z", "utc"), { start: "2026-12-31", end: "2027-01-01" });
  const android = toSyncEvent({ id: "9", title: "Holiday", start: "2026-12-24T00:00:00.000Z", end: "2026-12-26T00:00:00.000Z", allDay: true, timeZone: "UTC" }, "android");
  assert.deepEqual(android, { uid: "9@2026-12-24T00:00:00.000Z", title: "Holiday", start: "2026-12-24", end: "2026-12-26", allDay: true });
});

test("all-day events become days, the end exclusive (iOS: local midnight to 23:59:59)", () => {
  // Berlin, winter: local midnight is 23:00 UTC the day before.
  assert.deepEqual(allDayDates("2026-12-23T23:00:00.000Z", "2026-12-24T22:59:59.000Z", "local"), { start: "2026-12-24", end: "2026-12-25" });
  // Over the switch to summer time (29 March 2026): two days.
  assert.deepEqual(allDayDates("2026-03-28T23:00:00.000Z", "2026-03-30T21:59:59.000Z", "local"), { start: "2026-03-29", end: "2026-03-31" });
  // An end at local midnight is already the day after.
  assert.deepEqual(allDayDates("2026-12-23T23:00:00.000Z", "2026-12-24T23:00:00.000Z", "local"), { start: "2026-12-24", end: "2026-12-25" });
  const ios = toSyncEvent({ id: "A1", title: " Urlaub ", start: "2026-12-23T23:00:00.000Z", end: "2026-12-24T22:59:59.000Z", allDay: true, timeZone: "Europe/Berlin" }, "ios");
  assert.equal(ios?.start, "2026-12-24");
  assert.equal(ios?.end, "2026-12-25");
  assert.equal(ios?.title, "Urlaub");
  // No time zone for all-day events.
  assert.equal(ios && "timeZone" in ios, false);
});

test("timed events: ISO instants, the optional fields only when there", () => {
  const event = toSyncEvent(
    {
      id: "5",
      title: "Review",
      start: new Date("2026-12-10T09:00:00+01:00"),
      end: "2026-12-10T10:30:00+01:00",
      location: " Room 4 ",
      notes: "Agenda\n- one",
      url: "https://meet.example.com/x",
      timeZone: "Europe/Berlin",
    },
    "ios",
  );
  assert.deepEqual(event, {
    uid: "5@2026-12-10T08:00:00.000Z",
    title: "Review",
    start: "2026-12-10T08:00:00.000Z",
    end: "2026-12-10T09:30:00.000Z",
    allDay: false,
    location: "Room 4",
    notes: "Agenda\n- one",
    url: "https://meet.example.com/x",
    timeZone: "Europe/Berlin",
  });
  const bare = toSyncEvent({ id: "6", title: null, start: "2026-12-10T09:00:00Z", end: "2026-12-10T08:00:00Z", location: "", notes: "  ", url: "javascript:alert(1)", timeZone: "not a zone!" }, "android");
  assert.deepEqual(bare, { uid: "6@2026-12-10T09:00:00.000Z", title: "", start: "2026-12-10T09:00:00.000Z", end: "2026-12-10T09:00:00.000Z", allDay: false });
  // Unreadable dates or no id: left out.
  assert.equal(toSyncEvent({ id: "7", start: "nonsense", end: "2026-12-10T08:00:00Z" }, "ios"), null);
  assert.equal(toSyncEvent({ id: "", start: "2026-12-10T08:00:00Z", end: "2026-12-10T08:00:00Z" }, "ios"), null);
  // Long texts are clipped.
  const long = toSyncEvent({ id: "8", title: "x".repeat(600), notes: "y".repeat(20_000), start: "2026-12-10T08:00:00Z", end: "2026-12-10T09:00:00Z" }, "ios");
  assert.equal(long?.title.length, 500);
  assert.equal(long?.notes?.length, 10_000);
});

test("the range: 30 days back, a year ahead", () => {
  const now = Date.parse("2026-12-20T12:00:00.000Z");
  assert.deepEqual(syncRange(now), { start: "2026-11-20T12:00:00.000Z", end: "2027-12-20T12:00:00.000Z" });
});

const timed = (id: number, start: number): SyncEvent => ({
  uid: `${id}@${new Date(start).toISOString()}`,
  title: `E${id}`,
  start: new Date(start).toISOString(),
  end: new Date(start + 3_600_000).toISOString(),
  allDay: false,
});

test("more than 5000 events: the range in halves, again and again", () => {
  const range = syncRange(Date.parse("2026-12-20T12:00:00.000Z"));
  const from = Date.parse(range.start),
    to = Date.parse(range.end);
  const few = [timed(1, from + 1000)];
  assert.deepEqual(splitRequests(range, few), [{ range, events: few }]);
  assert.equal(MAX_EVENTS, 5000);

  // 12 000 events spread evenly: four quarters of 3000.
  const many = Array.from({ length: 12_000 }, (_, i) => timed(i, from + Math.floor(((to - from - 7_200_000) * i) / 12_000)));
  const parts = splitRequests(range, many);
  assert.equal(parts.length, 4);
  for (const part of parts) assert.ok(part.events.length <= MAX_EVENTS);
  // The parts cover the range without gaps.
  assert.equal(parts[0].range.start, range.start);
  assert.equal(parts.at(-1)?.range.end, range.end);
  for (let i = 1; i < parts.length; i++) assert.equal(parts[i].range.start, parts[i - 1].range.end);
  // Each event in the part its time falls in; none lost.
  const sent = new Set(parts.flatMap((part) => part.events.map((e) => e.uid)));
  assert.equal(sent.size, many.length);
  for (const part of parts)
    for (const event of part.events) assert.ok(Date.parse(event.start) < Date.parse(part.range.end) && Date.parse(event.end) > Date.parse(part.range.start));

  // An event across the middle goes in both halves.
  const middle = from + Math.floor((to - from) / 2);
  const across = { ...timed(99_999, middle - 1_800_000) };
  const halves = splitRequests(range, [...many.slice(0, 5000), across].sort((a, b) => a.start.localeCompare(b.start)), 5000);
  assert.ok(halves.length >= 2);
  assert.equal(halves.filter((part) => part.events.some((e) => e.uid === across.uid)).length, 2);

  // Events that all span the whole range: one request, cut to the limit.
  const spanning = Array.from({ length: 6 }, (_, i) => ({ ...timed(i, from - 1000), end: new Date(to + 1000).toISOString() }));
  assert.deepEqual(
    splitRequests(range, spanning, 4).map((part) => [part.range, part.events.length]),
    [[range, 4]],
  );
  // All-day events (days) are placed by their days.
  const days: SyncEvent[] = Array.from({ length: 6 }, (_, i) => ({ uid: `d${i}`, title: "", allDay: true, start: i < 3 ? "2026-12-01" : "2027-10-01", end: i < 3 ? "2026-12-02" : "2027-10-02" }));
  assert.deepEqual(
    splitRequests(range, days, 3).map((part) => part.events.map((e) => e.uid)),
    [
      ["d0", "d1", "d2"],
      ["d3", "d4", "d5"],
    ],
  );
});

test("the request body: workspace, source, range and events as the instance takes them", () => {
  const range = syncRange(Date.parse("2026-12-20T12:00:00.000Z"));
  const events = toSyncEvents([{ id: "1", title: "A", start: "2026-12-21T09:00:00Z", end: "2026-12-21T10:00:00Z" }], "android");
  const body = syncBody({
    workspaceId: WS,
    deviceId: "6c3e1a1e-1111-4c8e-9a51-3f1d2b7c9e10",
    deviceName: "Pixel 8",
    platform: "android",
    calendar: { id: "12", title: "Work", color: "#FF3B82F6", account: "me@example.com", local: false },
    range,
    events,
  });
  assert.deepEqual(body, {
    workspaceId: WS,
    source: { deviceId: "6c3e1a1e-1111-4c8e-9a51-3f1d2b7c9e10", deviceName: "Pixel 8", platform: "android", calendarId: "12", title: "Work", color: "#3b82f6", account: "me@example.com" },
    range,
    events: [{ uid: "1@2026-12-21T09:00:00.000Z", title: "A", start: "2026-12-21T09:00:00.000Z", end: "2026-12-21T10:00:00.000Z", allDay: false }],
  });
  // No colour, no account: left out.
  const local = syncBody({ workspaceId: WS, deviceId: "d", deviceName: "", platform: "ios", calendar: { id: "X", title: "", color: "red", account: "", local: true }, range, events: [] });
  assert.deepEqual(local.source, { deviceId: "d", deviceName: "iPhone", platform: "ios", calendarId: "X", title: "X" });
  assert.equal(normalColor("#abc"), "#aabbcc");
  // Switched on again after it was off: the instance connects it anew, in the chosen space.
  const again = { workspaceId: WS, deviceId: "d", deviceName: "", platform: "ios" as const, calendar: { id: "X", title: "Home", color: null, account: "", local: true }, range, events: [] };
  assert.equal("restart" in syncBody(again), false);
  assert.deepEqual({ ...syncBody({ ...again, connect: { spaceId: null } }), source: null, range: null }, { workspaceId: WS, source: null, range: null, events: [], restart: true });
  assert.equal(syncBody({ ...again, connect: { spaceId: "s1" } }).spaceId, "s1");
  assert.equal(normalColor("#1E88E5"), "#1e88e5");
  assert.equal(normalColor(null), undefined);
});

test("sync, unlink and workspaces against the instance (device token, 404 = too old)", async () => {
  const range = syncRange(Date.parse("2026-12-20T12:00:00.000Z"));
  const body = syncBody({ workspaceId: WS, deviceId: "d", deviceName: "iPhone", platform: "ios", calendar: { id: "X", title: "Home", color: null, account: "iCloud", local: false }, range, events: [] });
  const seen: Seen[] = [];
  const ok = await postSync(connection, body, fake(200, { databaseId: "db1", created: 3, updated: 1, removed: 2 }, seen));
  assert.deepEqual(ok, { ok: true, value: { databaseId: "db1", created: 3, updated: 1, removed: 2 } });
  assert.equal(seen[0].url, "https://flowplan.example.com/api/device-calendars/sync?lang=de");
  assert.equal(seen[0].method, "POST");
  assert.equal(seen[0].headers.Authorization, "Bearer fpd_test");
  assert.deepEqual(seen[0].body, body);
  assert.deepEqual(await postSync(connection, body, fake(404, null)), { ok: false, unsupported: true });
  assert.deepEqual(await postSync(connection, body, fake(401, null)), { ok: false, signedOut: true });
  const refused = await postSync(connection, body, fake(400, { error: "Zu viele Termine" }));
  assert.equal(!refused.ok && "status" in refused && refused.status, 400);
  assert.equal(!refused.ok && "error" in refused && refused.error, "Zu viele Termine");

  const deletes: Seen[] = [];
  assert.equal(await deleteLink(connection, "d", "X", fake(200, { ok: true }, deletes)), "done");
  assert.deepEqual(deletes[0].body, { deviceId: "d", calendarId: "X" });
  assert.equal(deletes[0].method, "DELETE");
  assert.equal(deletes[0].url, "https://flowplan.example.com/api/device-calendars?lang=de");
  assert.equal(await deleteLink(connection, "d", "X", fake(404, null)), "done");
  assert.equal(await deleteLink(connection, "d", "X", fake(503, null)), "failed");
  assert.equal(await deleteLink(connection, "d", "X", fake(401, null)), "signedOut");

  const workspaces = await fetchWorkspaces(connection, fake(200, { workspaces: [{ id: WS.toUpperCase(), name: "Team" }, { id: "nope", name: "x" }, { id: "1b6f1c1e-6a9e-4c8e-9a51-3f1d2b7c9e10", name: " " }] }));
  assert.deepEqual(workspaces, {
    ok: true,
    value: [
      { id: WS, name: "Team" },
      { id: "1b6f1c1e-6a9e-4c8e-9a51-3f1d2b7c9e10", name: "1b6f1c1e-6a9e-4c8e-9a51-3f1d2b7c9e10" },
    ],
  });
});

test("the spaces of a workspace; an older instance has none to offer", async () => {
  const seen: Seen[] = [];
  const spaces = await fetchSpaces(connection, WS, fake(200, { spaces: [{ id: WS.toUpperCase(), name: "Team / Events", private: false }, { id: "nope", name: "x" }] }, seen));
  assert.deepEqual(spaces, { ok: true, value: [{ id: WS, name: "Team / Events" }] });
  assert.match(seen[0].url, new RegExp(`/api/device-calendars/spaces\\?workspaceId=${WS}`));
  assert.equal((await fetchSpaces(connection, WS, fake(404, null))).ok, false);
  assert.equal(parseState(JSON.stringify({ workspaceId: WS, spaceId: WS })).spaceId, WS);
  assert.equal(parseState(JSON.stringify({ workspaceId: WS, spaceId: "x" })).spaceId, null);
});

test("what the app keeps: chosen calendars, calendars to unlink, every 15 minutes", () => {
  assert.deepEqual(parseState(null), emptyState());
  assert.deepEqual(parseState("{not json"), emptyState());
  assert.equal(serializeState(emptyState()), null);
  let state: DeviceCalendarState = { ...emptyState(), workspaceId: WS };
  state = withCalendar(state, { id: "A", title: "Work" }, true);
  state = withCalendar(state, { id: "B", title: "Home" }, true);
  assert.deepEqual(Object.keys(state.calendars), ["A", "B"]);
  // Off: waits to be unlinked; on again before that: simply chosen.
  state = withCalendar(state, { id: "B", title: "Home" }, false);
  assert.deepEqual(state.unlink, ["B"]);
  assert.deepEqual(withCalendar(state, { id: "B", title: "Home" }, true).unlink, []);
  // Off for one never chosen: nothing to unlink.
  assert.deepEqual(withCalendar(state, { id: "C", title: "" }, false).unlink, ["B"]);
  const stored = parseState(serializeState({ ...state, calendars: { A: { title: "Work", databaseId: "db1" } }, lastSync: 5, lastAttempt: 6, error: { kind: "unsupported", at: 6 } }));
  assert.deepEqual(stored, { workspaceId: WS, spaceId: null, calendars: { A: { title: "Work", databaseId: "db1" } }, unlink: ["B"], lastSync: 5, lastAttempt: 6, error: { kind: "unsupported", at: 6 } });
  // Unknown error kinds and a bad workspace are dropped.
  assert.equal(parseState(JSON.stringify({ workspaceId: "x", error: { kind: "weird", at: 1 } })).workspaceId, null);
  assert.equal(parseState(JSON.stringify({ error: { kind: "weird", at: 1 } })).error, null);

  const now = Date.parse("2026-12-20T12:00:00.000Z");
  assert.equal(syncDue({ ...state, lastAttempt: null }, now), true);
  assert.equal(syncDue({ ...state, lastAttempt: now - 14 * 60_000 }, now), false);
  assert.equal(syncDue({ ...state, lastAttempt: now - 15 * 60_000 }, now), true);
  // Nothing chosen, or no workspace: nothing to do.
  assert.equal(syncDue({ ...emptyState(), workspaceId: WS }, now), false);
  assert.equal(syncDue({ ...state, workspaceId: null }, now), false);
  // A clock set back: due.
  assert.equal(syncDue({ ...state, lastAttempt: now + 60_000 }, now), true);
  // Kept per profile like the device token: not only while it is active.
  assert.ok((PROFILE_KEYS as readonly string[]).includes("deviceCalendars"));
  assert.ok(!(ACTIVE_ONLY_KEYS as readonly string[]).includes("deviceCalendars"));
});

test("calendars grouped by account, the device's own last", () => {
  const groups = groupByAccount([
    { id: "1", title: "work", color: null, account: "me@example.com", local: false },
    { id: "2", title: "Birthdays", color: null, account: "Other", local: false },
    { id: "3", title: "Calendar", color: null, account: "Default", local: true },
    { id: "4", title: "Alpha", color: null, account: "me@example.com", local: false },
  ]);
  assert.deepEqual(
    groups.map((g) => [g.account, g.local, g.calendars.map((c) => c.title)]),
    [
      ["me@example.com", false, ["Alpha", "work"]],
      ["Other", false, ["Birthdays"]],
      ["Default", true, ["Calendar"]],
    ],
  );
});

test("read only: READ_CALENDAR, no WRITE_CALENDAR, no reminders; the permission text in every language", () => {
  assert.ok(config.android?.permissions?.includes("android.permission.READ_CALENDAR"));
  assert.ok(!config.android?.permissions?.includes("android.permission.WRITE_CALENDAR"));
  assert.ok(config.android?.blockedPermissions?.includes("android.permission.WRITE_CALENDAR"));
  const plist = config.ios?.infoPlist as Record<string, string>;
  assert.ok(plist.NSCalendarsFullAccessUsageDescription.includes("never changes"));
  assert.equal(plist.NSCalendarsUsageDescription, plist.NSCalendarsFullAccessUsageDescription);
  // This plugin runs after expo-calendar's (listed before it) and takes out
  // the reminder and write-only texts.
  const names = (config.plugins ?? []).map((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin));
  assert.ok(names.indexOf("./plugins/with-device-calendars") >= 0);
  assert.ok(names.indexOf("./plugins/with-device-calendars") < names.indexOf("expo-calendar"));
  const { readOnlyCalendars } = require("../plugins/with-device-calendars") as { readOnlyCalendars: (plist: Record<string, string>) => Record<string, string> };
  assert.deepEqual(
    readOnlyCalendars({
      NSCalendarsFullAccessUsageDescription: "a",
      NSCalendarsUsageDescription: "a",
      NSRemindersUsageDescription: "r",
      NSRemindersFullAccessUsageDescription: "r",
      NSCalendarsWriteOnlyAccessUsageDescription: "w",
    }),
    { NSCalendarsFullAccessUsageDescription: "a", NSCalendarsUsageDescription: "a" },
  );
  for (const lang of ["de", "en", "es", "fr", "hi", "pl", "pt", "pt-BR", "ru", "zh", "zh-Hant"]) {
    const native = JSON.parse(readFileSync(join(root, `locales/${lang}.json`), "utf8")) as { ios: Record<string, string> };
    const ui = JSON.parse(readFileSync(join(root, `locales/ui/${lang}.json`), "utf8")) as Record<string, string>;
    assert.ok(native.ios.NSCalendarsFullAccessUsageDescription, lang);
    assert.equal(native.ios.NSCalendarsUsageDescription, native.ios.NSCalendarsFullAccessUsageDescription, lang);
    // The prompt says what the settings say.
    assert.equal(native.ios.NSCalendarsFullAccessUsageDescription, ui.deviceCalendarsText, lang);
  }
});
