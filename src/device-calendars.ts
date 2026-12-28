// Device calendars (iOS EventKit, Android's calendar provider; every account
// on the device, also "On my iPhone" and Exchange): the person chooses
// calendars in the settings, and the app sends their events – read only,
// nothing is ever written to the device – to the instance, which keeps one
// calendar database per device calendar up to date (Flowplan 0.15.1+):
//
//   POST   /api/device-calendars/sync  { workspaceId, source, range, events, restart?, spaceId? }
//          → { databaseId, created, updated, removed }
//   DELETE /api/device-calendars       { deviceId, calendarId }  (switched off)
//   GET    /api/device-calendars/spaces?workspaceId=…  (Flowplan 0.17.1+, flowplan#1887)
//
// with the profile's device token, like the widgets. Only the chosen
// calendars leave the device. This file is the part without native modules
// (tested in test/device-calendars.test.ts); reading the calendars, the
// permission and when to sync live in src/native/device-calendars.ts.
import { call, type ApiResult, type Connection } from "./widgets/api";

export const SYNC_PATH = "/api/device-calendars/sync";
export const LINKS_PATH = "/api/device-calendars";
export const SPACES_PATH = "/api/device-calendars/spaces";
// From 30 days back to a year ahead.
export const PAST_DAYS = 30;
export const FUTURE_DAYS = 365;
// The instance takes at most this many events per request; more are sent
// in halves of the range.
export const MAX_EVENTS = 5000;
// In the foreground at most every 15 minutes ("Sync now" any time).
export const SYNC_EVERY_MS = 15 * 60_000;
const DAY = 86_400_000;

export type Platform = "ios" | "android";
export type Range = { start: string; end: string };

// A calendar as the device lists it (expo-calendar), reduced to what is shown
// and sent.
export type DeviceCalendar = { id: string; title: string; color: string | null; account: string; local: boolean };

// An event (or one occurrence of a repeating one) as read from the device.
export type DeviceEvent = {
  id: string;
  title?: string | null;
  start: string | Date;
  end: string | Date;
  allDay?: boolean;
  location?: string | null;
  notes?: string | null;
  url?: string | null;
  timeZone?: string | null;
};

// What goes to the instance for one event.
export type SyncEvent = {
  uid: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  notes?: string;
  url?: string;
  timeZone?: string;
};

export type SyncSource = {
  deviceId: string;
  deviceName: string;
  platform: Platform;
  calendarId: string;
  title: string;
  color?: string;
  account?: string;
};

export type SyncBody = { workspaceId: string; source: SyncSource; range: Range; events: SyncEvent[]; restart?: true; spaceId?: string };
export type SyncAnswer = { databaseId: string; created: number; updated: number; removed: number };

// The time window of a sync, from `now`.
export function syncRange(now: number): Range {
  return { start: new Date(now - PAST_DAYS * DAY).toISOString(), end: new Date(now + FUTURE_DAYS * DAY).toISOString() };
}

const toDate = (value: string | Date) => (value instanceof Date ? value : new Date(value));
const pad = (n: number) => String(n).padStart(2, "0");

// The calendar day of an instant: in UTC (Android keeps all-day events at
// UTC midnight) or in the device's zone (iOS keeps them at local midnight).
type Zone = "utc" | "local";
function dayParts(date: Date, zone: Zone) {
  return zone === "utc"
    ? { y: date.getUTCFullYear(), m: date.getUTCMonth(), d: date.getUTCDate(), midnight: date.getUTCHours() + date.getUTCMinutes() + date.getUTCSeconds() + date.getUTCMilliseconds() === 0 }
    : { y: date.getFullYear(), m: date.getMonth(), d: date.getDate(), midnight: date.getHours() + date.getMinutes() + date.getSeconds() + date.getMilliseconds() === 0 };
}
// YYYY-MM-DD of a calendar day, `plus` days later (by the calendar, not by
// 24 hours, so daylight saving does not shift it).
const isoDay = (y: number, m: number, d: number, plus = 0) => {
  const date = new Date(Date.UTC(y, m, d + plus));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
};

// An all-day event's days, the end exclusive: Android's end is the
// midnight after the last day, iOS's the last day's 23:59:59 – both become
// the day after the last day. At least one day.
export function allDayDates(start: string | Date, end: string | Date, zone: Zone): { start: string; end: string } {
  const s = dayParts(toDate(start), zone);
  const e = dayParts(toDate(end), zone);
  const first = isoDay(s.y, s.m, s.d);
  let after = e.midnight ? isoDay(e.y, e.m, e.d) : isoDay(e.y, e.m, e.d, 1);
  if (after <= first) after = isoDay(s.y, s.m, s.d, 1);
  return { start: first, end: after };
}

// The event's id on the instance: the device's event id and this
// occurrence's start, so every occurrence of a repeating event is its own
// row and stays the same row from sync to sync.
export function eventUid(id: string, start: string | Date) {
  return `${id}@${toDate(start).toISOString()}`;
}

const clip = (value: string | null | undefined, max: number) => {
  const text = (value ?? "").trim();
  return text ? text.slice(0, max) : undefined;
};
const webUrl = (value: string | null | undefined) => {
  const text = (value ?? "").trim();
  return /^https?:\/\/\S+$/i.test(text) && text.length <= 2000 ? text : undefined;
};
const IANA = /^[A-Za-z][A-Za-z0-9_+\-]*(\/[A-Za-z0-9_+\-]+)*$/;

// One device event as sent; null for one that cannot be read (no valid
// start or end).
export function toSyncEvent(event: DeviceEvent, platform: Platform): SyncEvent | null {
  const start = toDate(event.start),
    end = toDate(event.end);
  if (!event.id || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  const allDay = event.allDay === true;
  const when = allDay
    ? allDayDates(start, end, platform === "android" ? "utc" : "local")
    : { start: start.toISOString(), end: (end.getTime() < start.getTime() ? start : end).toISOString() };
  const location = clip(event.location, 500);
  const notes = clip(event.notes, 10_000);
  const url = webUrl(event.url);
  const zone = !allDay && event.timeZone && IANA.test(event.timeZone) && event.timeZone.length <= 64 ? event.timeZone : undefined;
  return {
    uid: eventUid(event.id, start),
    title: clip(event.title, 500) ?? "",
    start: when.start,
    end: when.end,
    allDay,
    ...(location ? { location } : {}),
    ...(notes ? { notes } : {}),
    ...(url ? { url } : {}),
    ...(zone ? { timeZone: zone } : {}),
  };
}

// The device's events as sent: unreadable ones left out, each uid once.
export function toSyncEvents(events: readonly DeviceEvent[], platform: Platform): SyncEvent[] {
  const seen = new Set<string>();
  const out: SyncEvent[] = [];
  for (const event of events) {
    const sync = toSyncEvent(event, platform);
    if (!sync || seen.has(sync.uid)) continue;
    seen.add(sync.uid);
    out.push(sync);
  }
  return out;
}

// Comparable instants of an event (all-day days at UTC midnight).
const instant = (value: string) => Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value);

// The requests for one calendar: the whole range, or – with more than
// MAX_EVENTS events – its halves, again and again. An event that spans the
// middle goes in both halves (same uid: the instance keeps one row). A
// half of less than an hour that still has too many (or events that all
// span the middle) keeps the first ones.
export function splitRequests(range: Range, events: readonly SyncEvent[], max = MAX_EVENTS): { range: Range; events: SyncEvent[] }[] {
  if (events.length <= max) return [{ range, events: [...events] }];
  const from = Date.parse(range.start),
    to = Date.parse(range.end);
  if (!(to - from > 3_600_000)) return [{ range, events: events.slice(0, max) }];
  const middle = new Date(from + Math.floor((to - from) / 2)).toISOString();
  const overlaps = (event: SyncEvent, start: string, end: string) => {
    const s = instant(event.start),
      e = instant(event.end);
    const a = Date.parse(start),
      b = Date.parse(end);
    // An event of no length at the middle belongs to the second half.
    return s < b && (e > a || (e === s && s >= a));
  };
  const first = { start: range.start, end: middle },
    second = { start: middle, end: range.end };
  const before = events.filter((event) => overlaps(event, first.start, first.end));
  const after = events.filter((event) => overlaps(event, second.start, second.end));
  // Events that all span the middle: halving does not help.
  if (before.length === events.length && after.length === events.length) return [{ range, events: events.slice(0, max) }];
  return [...splitRequests(first, before, max), ...splitRequests(second, after, max)];
}

// A calendar's colour as #rrggbb (Android may give #aarrggbb), or none.
export function normalColor(value: string | null | undefined): string | undefined {
  const text = (value ?? "").trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(text)) return text;
  if (/^#[0-9a-f]{8}$/.test(text)) return `#${text.slice(3)}`;
  if (/^#[0-9a-f]{3}$/.test(text)) return `#${text[1]}${text[1]}${text[2]}${text[2]}${text[3]}${text[3]}`;
  return undefined;
}

// The body of one sync request.
export function syncBody(input: {
  workspaceId: string;
  deviceId: string;
  deviceName: string;
  platform: Platform;
  calendar: DeviceCalendar;
  range: Range;
  events: SyncEvent[];
  // Switched on here and not synced since: connects a calendar again that
  // was disconnected before (the instance answers 410 without `restart`),
  // its database in the chosen space.
  connect?: { spaceId: string | null };
}): SyncBody {
  const color = normalColor(input.calendar.color);
  const account = clip(input.calendar.account, 200);
  return {
    workspaceId: input.workspaceId,
    source: {
      deviceId: input.deviceId,
      deviceName: clip(input.deviceName, 100) ?? (input.platform === "ios" ? "iPhone" : "Android"),
      platform: input.platform,
      calendarId: input.calendar.id,
      title: clip(input.calendar.title, 200) ?? input.calendar.id,
      ...(color ? { color } : {}),
      ...(account ? { account } : {}),
    },
    range: input.range,
    events: input.events,
    ...(input.connect ? { restart: true as const, ...(input.connect.spaceId ? { spaceId: input.connect.spaceId } : {}) } : {}),
  };
}

// The device's calendars by account, accounts and calendars by name (the
// local account – "On my iPhone", Android's "Local" – last).
export function groupByAccount(calendars: readonly DeviceCalendar[]): { account: string; local: boolean; calendars: DeviceCalendar[] }[] {
  const groups = new Map<string, { account: string; local: boolean; calendars: DeviceCalendar[] }>();
  for (const calendar of calendars) {
    const key = `${calendar.local ? 1 : 0}\u0000${calendar.account}`;
    const group = groups.get(key) ?? { account: calendar.account, local: calendar.local, calendars: [] };
    group.calendars.push(calendar);
    groups.set(key, group);
  }
  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });
  return [...groups.values()]
    .map((group) => ({ ...group, calendars: group.calendars.sort((a, b) => byName(a.title, b.title)) }))
    .sort((a, b) => (a.local === b.local ? byName(a.account, b.account) : a.local ? 1 : -1));
}

// What the app keeps per profile (store → "deviceCalendars"): the
// workspace, the chosen calendars, calendars switched off whose unlinking
// the instance has not heard yet, and the last sync.
export type SyncError = { kind: "unsupported" | "unreachable" | "refused" | "permission" | "device"; status?: number; message?: string; at: number };
export type DeviceCalendarState = {
  workspaceId: string | null;
  // The space newly switched on calendars go into; null: the private one.
  spaceId: string | null;
  calendars: Record<string, { title: string; databaseId?: string }>;
  unlink: string[];
  lastSync: number | null;
  lastAttempt: number | null;
  error: SyncError | null;
};

export const emptyState = (): DeviceCalendarState => ({ workspaceId: null, spaceId: null, calendars: {}, unlink: [], lastSync: null, lastAttempt: null, error: null });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null);

export function parseState(raw: string | null): DeviceCalendarState {
  let data: Record<string, unknown> | null = null;
  try {
    data = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
  } catch {}
  if (!data || typeof data !== "object") return emptyState();
  const calendars: DeviceCalendarState["calendars"] = {};
  if (data.calendars && typeof data.calendars === "object")
    for (const [id, value] of Object.entries(data.calendars as Record<string, unknown>).slice(0, 200)) {
      const entry = value as { title?: unknown; databaseId?: unknown } | null;
      if (!id || id.length > 500 || !entry || typeof entry !== "object") continue;
      calendars[id] = {
        title: typeof entry.title === "string" ? entry.title.slice(0, 200) : "",
        ...(typeof entry.databaseId === "string" && entry.databaseId.length <= 100 ? { databaseId: entry.databaseId } : {}),
      };
    }
  const unlink = Array.isArray(data.unlink) ? data.unlink.filter((id): id is string => typeof id === "string" && !!id && id.length <= 500 && !(id in calendars)).slice(0, 200) : [];
  const e = data.error as Record<string, unknown> | null | undefined;
  const kinds = ["unsupported", "unreachable", "refused", "permission", "device"] as const;
  const error: SyncError | null =
    e && typeof e === "object" && kinds.includes(e.kind as SyncError["kind"]) && num(e.at)
      ? {
          kind: e.kind as SyncError["kind"],
          at: e.at as number,
          ...(typeof e.status === "number" ? { status: e.status } : {}),
          ...(typeof e.message === "string" && e.message ? { message: e.message.slice(0, 300) } : {}),
        }
      : null;
  return {
    workspaceId: typeof data.workspaceId === "string" && UUID.test(data.workspaceId) ? data.workspaceId.toLowerCase() : null,
    spaceId: typeof data.spaceId === "string" && UUID.test(data.spaceId) ? data.spaceId.toLowerCase() : null,
    calendars,
    unlink,
    lastSync: num(data.lastSync),
    lastAttempt: num(data.lastAttempt),
    error,
  };
}

export const serializeState = (state: DeviceCalendarState) =>
  Object.keys(state.calendars).length || state.unlink.length || state.workspaceId ? JSON.stringify(state) : null;

// Whether an automatic sync is due (foreground, background): something
// chosen, a workspace, and the last attempt at least 15 minutes ago.
export function syncDue(state: DeviceCalendarState, now: number, every = SYNC_EVERY_MS) {
  if (!state.workspaceId || (!Object.keys(state.calendars).length && !state.unlink.length)) return false;
  return !state.lastAttempt || now - state.lastAttempt >= every || now < state.lastAttempt;
}

// A calendar switched on or off: switched off, it waits to be unlinked on
// the instance (DELETE) – switched on again before that, it simply stays.
export function withCalendar(state: DeviceCalendarState, calendar: { id: string; title: string }, on: boolean): DeviceCalendarState {
  const calendars = { ...state.calendars };
  let unlink = state.unlink.filter((id) => id !== calendar.id);
  if (on) calendars[calendar.id] = { ...(calendars[calendar.id] ?? {}), title: calendar.title };
  else if (calendar.id in calendars) {
    delete calendars[calendar.id];
    unlink = [...unlink, calendar.id];
  }
  return { ...state, calendars, unlink };
}

// The instance's answer to a sync, or null.
export function parseSyncAnswer(value: unknown): SyncAnswer | null {
  const data = value as Record<string, unknown> | null;
  if (!data || typeof data !== "object" || typeof data.databaseId !== "string") return null;
  const count = (key: string) => (typeof data[key] === "number" && Number.isFinite(data[key]) ? (data[key] as number) : 0);
  return { databaseId: data.databaseId, created: count("created"), updated: count("updated"), removed: count("removed") };
}

// The workspaces to choose from (GET /api/mobile/intents/workspaces, the
// same list as the Focus filter's).
export function parseWorkspaces(value: unknown): { id: string; name: string }[] {
  const list = (value as { workspaces?: unknown } | null)?.workspaces;
  if (!Array.isArray(list)) return [];
  return list
    .filter((w): w is { id: string; name: unknown } => !!w && typeof w === "object" && typeof (w as { id?: unknown }).id === "string" && UUID.test((w as { id: string }).id))
    .map((w) => ({ id: w.id.toLowerCase(), name: typeof w.name === "string" && w.name.trim() ? w.name.trim().slice(0, 80) : w.id }));
}

// The spaces to choose from; none from an instance before 0.17.1.
export type CalendarSpace = { id: string; name: string };
export function parseSpaces(value: unknown): CalendarSpace[] {
  const list = (value as { spaces?: unknown } | null)?.spaces;
  if (!Array.isArray(list)) return [];
  return list
    .filter((s): s is { id: string; name: unknown } => !!s && typeof s === "object" && typeof (s as { id?: unknown }).id === "string" && UUID.test((s as { id: string }).id))
    .map((s) => ({ id: s.id.toLowerCase(), name: typeof s.name === "string" && s.name.trim() ? s.name.trim().slice(0, 200) : s.id }));
}

type Fetch = Parameters<typeof call>[3];

// One sync request. An instance without the endpoint (before 0.15.1)
// answers 404: "unsupported".
export async function postSync(connection: Connection, body: SyncBody, fetcher: Fetch): Promise<ApiResult<SyncAnswer> | { ok: false; unsupported: true }> {
  const answer = await call<Record<string, unknown>>(connection, SYNC_PATH, { method: "POST", body: JSON.stringify(body) }, fetcher);
  if (!answer.ok) return "status" in answer && answer.status === 404 ? { ok: false, unsupported: true } : answer;
  const parsed = parseSyncAnswer(answer.value);
  return parsed ? { ok: true, value: parsed } : { ok: false, status: 200, error: "", detail: "HTTP 200: no sync answer" };
}

// A calendar switched off: the instance stops updating its database. Done
// when the instance answers, also with 404 (nothing linked any more, or an
// instance without device calendars).
export async function deleteLink(connection: Connection, deviceId: string, calendarId: string, fetcher: Fetch): Promise<"done" | "signedOut" | "failed"> {
  const answer = await call<Record<string, unknown>>(connection, LINKS_PATH, { method: "DELETE", body: JSON.stringify({ deviceId, calendarId }) }, fetcher);
  if (answer.ok) return "done";
  if ("signedOut" in answer) return "signedOut";
  return answer.status === 404 ? "done" : "failed";
}

export async function fetchWorkspaces(connection: Connection, fetcher: Fetch): Promise<ApiResult<{ id: string; name: string }[]>> {
  const answer = await call<Record<string, unknown>>(connection, "/api/mobile/intents/workspaces", {}, fetcher);
  return answer.ok ? { ok: true, value: parseWorkspaces(answer.value) } : answer;
}

export async function fetchSpaces(connection: Connection, workspaceId: string, fetcher: Fetch): Promise<ApiResult<CalendarSpace[]>> {
  const answer = await call<Record<string, unknown>>(connection, `${SPACES_PATH}?workspaceId=${encodeURIComponent(workspaceId)}`, {}, fetcher);
  return answer.ok ? { ok: true, value: parseSpaces(answer.value) } : answer;
}
