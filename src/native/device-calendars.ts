// Device calendars, the native side (src/device-calendars.ts has the rest):
// the permission, the device's calendars and their events (expo-calendar,
// read only), and the sync of the chosen calendars of every profile – when
// the app comes to the foreground (at most every 15 minutes, App.tsx), in
// the background refresh the app already has (background.ts, as often as
// the system allows) and with "Sync now" in the settings.
//
// Android: only READ_CALENDAR is declared (app.config.ts blocks
// WRITE_CALENDAR), so the permission is asked with React Native's
// PermissionsAndroid – expo-calendar's own request asks for both, and its
// legacy API wants both for every read; the newer API used here reads with
// READ_CALENDAR alone. iOS: full access (iOS 17+), the only way EventKit
// lets an app read events; the app never writes.
import { PermissionsAndroid, Platform } from "react-native";
import * as Device from "expo-device";
import * as Calendar from "expo-calendar";
import { store } from "../store";
import { instanceFetch } from "../custom-headers";
import { deviceName } from "../device";
import {
  deleteLink,
  postSync,
  splitRequests,
  syncBody,
  syncDue,
  syncRange,
  toSyncEvents,
  type DeviceCalendar,
  type DeviceCalendarState,
  type DeviceEvent,
  type SyncError,
} from "../device-calendars";
import { connectionFor } from "./suite";

export type CalendarPermission = "granted" | "undetermined" | "denied";
const platform = Platform.OS === "ios" ? "ios" : "android";
const fetcher = (url: string, init: { method?: string; headers: Record<string, string>; body?: string | FormData; signal?: AbortSignal }) =>
  instanceFetch(url, init as RequestInit);

export async function calendarPermission(): Promise<CalendarPermission> {
  try {
    if (Platform.OS === "android") return (await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_CALENDAR)) ? "granted" : "undetermined";
    const answer = await Calendar.getCalendarPermissions();
    return answer.granted ? "granted" : answer.canAskAgain ? "undetermined" : "denied";
  } catch {
    return "denied";
  }
}

// Asked only from the settings, when the person turns to device calendars.
export async function askCalendarPermission(): Promise<CalendarPermission> {
  try {
    if (Platform.OS === "android") {
      const answer = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.READ_CALENDAR);
      return answer === PermissionsAndroid.RESULTS.GRANTED ? "granted" : "denied";
    }
    const answer = await Calendar.requestCalendarPermissions(false);
    return answer.granted ? "granted" : "denied";
  } catch {
    return "denied";
  }
}

// The device's event calendars (all accounts; iOS without reminder lists).
export async function deviceCalendars(): Promise<DeviceCalendar[]> {
  const list = Platform.OS === "ios" ? await Calendar.getCalendars(Calendar.EntityTypes.EVENT) : await Calendar.getCalendars();
  return list.map((calendar) => {
    const source = calendar.source as { name?: string; type?: string; isLocalAccount?: boolean } | undefined;
    const local = Platform.OS === "ios" ? source?.type === Calendar.SourceType.LOCAL : source?.isLocalAccount === true || source?.type === "LOCAL";
    return {
      id: String(calendar.id),
      title: calendar.title || "",
      color: typeof calendar.color === "string" ? calendar.color : null,
      account: (source?.name || calendar.ownerAccount || "").trim(),
      local,
    };
  });
}

// The occurrences of one calendar in the range, as plain values.
async function readEvents(calendarId: string, start: string, end: string): Promise<DeviceEvent[]> {
  const events = await Calendar.listEvents([calendarId], new Date(start), new Date(end));
  return events.map((event) => ({
    id: String(event.id),
    title: event.title,
    start: event.startDate,
    end: event.endDate,
    allDay: event.allDay,
    location: event.location,
    notes: event.notes,
    url: event.url ?? null,
    timeZone: event.timeZone,
  }));
}

const thisDevice = () => deviceName([Device.deviceName, Device.modelName], Platform.OS === "ios" ? (Platform.isPad ? "iPad" : "iPhone") : "Android");

export type SyncOutcome = "synced" | "nothing" | "signedOut" | "failed";

// One profile: calendars switched off are unlinked, the chosen ones sent.
async function syncProfile(profileId: string, now: number): Promise<SyncOutcome> {
  const connection = connectionFor(profileId);
  if (!connection) return "signedOut";
  let state: DeviceCalendarState = { ...store.deviceCalendars(profileId), lastAttempt: now };
  const save = (next: Partial<DeviceCalendarState>) => {
    // The person may have switched calendars meanwhile: their choice wins.
    const current = store.deviceCalendars(profileId);
    state = { ...state, ...next, calendars: current.calendars, unlink: next.unlink ?? current.unlink, workspaceId: current.workspaceId, spaceId: current.spaceId };
    for (const [id, value] of Object.entries(next.calendars ?? {}))
      if (state.calendars[id]) state.calendars = { ...state.calendars, [id]: { ...state.calendars[id], ...value } };
    store.setDeviceCalendars(profileId, state);
  };
  const fail = (error: Omit<SyncError, "at">) => {
    save({ error: { ...error, at: now } });
    return "failed" as const;
  };
  save({});
  const deviceId = store.calendarDeviceId();

  // Switched off: the instance stops updating their databases.
  for (const calendarId of state.unlink) {
    const result = await deleteLink(connection, deviceId, calendarId, fetcher);
    if (result === "signedOut") return "signedOut";
    if (result === "done") save({ unlink: store.deviceCalendars(profileId).unlink.filter((id) => id !== calendarId) });
  }
  const chosen = Object.keys(state.calendars);
  if (!state.workspaceId || !chosen.length) return "nothing";
  if ((await calendarPermission()) !== "granted") return fail({ kind: "permission" });

  let calendars: DeviceCalendar[];
  try {
    calendars = await deviceCalendars();
  } catch (error) {
    return fail({ kind: "device", message: error instanceof Error ? error.message : String(error) });
  }
  const range = syncRange(now);
  const databases: DeviceCalendarState["calendars"] = {};
  for (const calendarId of chosen) {
    // A calendar no longer on the device (its account removed) stays
    // chosen but is not sent: its database keeps the last events.
    const calendar = calendars.find((c) => c.id === calendarId);
    if (!calendar) continue;
    let events;
    try {
      events = toSyncEvents(await readEvents(calendarId, range.start, range.end), platform);
    } catch (error) {
      return fail({ kind: "device", message: error instanceof Error ? error.message : String(error) });
    }
    // Not synced since it was switched on (or moved to another workspace).
    const connect = state.calendars[calendarId]?.databaseId ? undefined : { spaceId: state.spaceId };
    for (const part of splitRequests(range, events)) {
      const body = syncBody({ workspaceId: state.workspaceId, deviceId, deviceName: thisDevice(), platform, calendar, range: part.range, events: part.events, connect });
      const answer = await postSync(connection, body, fetcher);
      if (answer.ok) {
        databases[calendarId] = { title: calendar.title, databaseId: answer.value.databaseId };
        continue;
      }
      if ("unsupported" in answer) return fail({ kind: "unsupported" });
      if ("signedOut" in answer) return "signedOut";
      save({ calendars: databases });
      return fail(answer.status ? { kind: "refused", status: answer.status, ...(answer.error ? { message: answer.error } : {}) } : { kind: "unreachable", ...(answer.detail ? { message: answer.detail } : {}) });
    }
  }
  save({ calendars: databases, lastSync: now, error: null });
  return "synced";
}

let running: Promise<SyncOutcome> | null = null;

// Every profile whose sync is due (or the one asked, with `force`). Never
// asks for the permission; one sync at a time.
export function syncDeviceCalendars(options: { force?: boolean; profileId?: string } = {}): Promise<SyncOutcome> {
  if (running) return options.force ? running.then(() => syncDeviceCalendars(options)) : running;
  running = (async () => {
    const now = Date.now();
    let outcome: SyncOutcome = "nothing";
    for (const profile of store.profiles().profiles) {
      if (options.profileId && profile.id !== options.profileId) continue;
      const state = store.deviceCalendars(profile.id);
      if (!(options.force ? state.workspaceId || state.unlink.length : syncDue(state, now))) continue;
      try {
        const result = await syncProfile(profile.id, now);
        if (result === "failed" || outcome === "nothing") outcome = result;
      } catch {
        outcome = "failed";
      }
    }
    return outcome;
  })().finally(() => {
    running = null;
  });
  return running;
}

// The workspace changes: the calendars' links in the old one end first
// (their databases stay there as they are). False if the instance could
// not be told; nothing is changed then.
export async function moveToWorkspace(profileId: string, workspaceId: string): Promise<boolean> {
  const connection = connectionFor(profileId);
  const state = store.deviceCalendars(profileId);
  if (!connection) return false;
  if (state.workspaceId && state.workspaceId !== workspaceId)
    for (const calendarId of Object.keys(state.calendars)) {
      const result = await deleteLink(connection, store.calendarDeviceId(), calendarId, fetcher);
      if (result !== "done") return false;
    }
  const calendars = Object.fromEntries(Object.entries(state.calendars).map(([id, value]) => [id, { title: value.title }]));
  store.setDeviceCalendars(profileId, { ...store.deviceCalendars(profileId), workspaceId, spaceId: null, calendars, lastAttempt: null, error: null });
  return true;
}
