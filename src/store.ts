// What the app remembers: the profiles (instances, profiles.ts), this
// installation's id, per profile the device token for widgets
// (lib/mobile-devices.ts in Flowplan) and the last summary, and the app lock.
// In the keychain / Keystore, readable after the first unlock so that
// background refreshes work while the phone is locked.
import * as SecureStore from "expo-secure-store";
import { parsePushServiceSetting, type PushServiceSetting } from "./unifiedpush";
import { getRandomBytes, randomUUID } from "expo-crypto";
import {
  ACTIVE_ONLY_KEYS,
  activeProfile,
  LASTING_KEYS,
  lastingKey,
  loadProfiles,
  PROFILE_KEYS,
  PROFILES_KEY,
  parseSignedIn,
  profileKey,
  serializeProfiles,
  SIGNED_IN_KEY,
  withSignedIn,
  type ProfileKey,
  type ProfileState,
} from "./profiles";
import type { Summary } from "./summary";
import { parseAdminState, type AdminState } from "./admin";
import { parseLiveRecords, parseRecord, parseWidgetPushRecord, type LiveRecords, type PushRecord, type WidgetPushRecord } from "./push-relay";
import { appDeviceEntry, appDeviceFor, type AppDeviceKey } from "./app-device";
import { parseMotion, type Motion } from "./motion";
import { parseCopyInfo, type CopyInfo } from "./offline-offer";
import { CERTIFICATE_PINS_KEY, parsePins, serializePins, type CertificatePin } from "./certs/pins";
import { readHeaders, setHeaderSource, writeHeaders, type CustomHeader } from "./custom-headers";
import { parseRememberedTarget, serializeTarget, type RememberedTarget } from "./capture-draft";
import { parseClockRecord, serializeClockRecord, type ClockRecord } from "./clock";
import { parseWatchRecord, serializeWatchRecord, type WatchRecord } from "./watch";
import { parseState as parseCalendarState, serializeState as serializeCalendarState, type DeviceCalendarState } from "./device-calendars";

const options: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };
const KEYS = {
  installation: "flowplan.installation",
  appLock: "flowplan.appLock",
  pushAsked: "flowplan.pushAsked",
  updateCheck: "flowplan.updateCheck",
  storeCheck: "flowplan.storeCheck",
  storeUpdatesOff: "flowplan.storeUpdatesOff",
  // iPhone and iPad: the days the app was used and when it last asked for a
  // rating (src/ios/review.ts); only on this device.
  review: "flowplan.review",
  // Android (flowplan#955, src/unifiedpush.ts): "auto", "fcm" or "unifiedpush".
  pushService: "flowplan.pushService",
  // When the person said "Not now" to Android 14's full-screen setting.
  fullScreenHintAt: "flowplan.fullScreenHintAt",
  // The capture sheets' text field left open on this device (flowplan#1119, src/capture-text.ts).
  captureTextOpen: "flowplan.captureTextOpen",
  // The random id the instances know this device's calendars by
  // (device-calendars.ts), made once.
  calendarDevice: "flowplan.calendarDevice",
} as const;

function read(key: string) {
  try {
    return SecureStore.getItem(key, options);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null) {
  try {
    if (value === null) void SecureStore.deleteItemAsync(key, options);
    else SecureStore.setItem(key, value, options);
  } catch {}
}

// Read once (the first read moves a single address of an older version into
// the first profile), then kept here and written through. A keychain that
// cannot be read now (an iPhone not unlocked since it started, a Keystore
// error that passes) says nothing about the profiles: the list reads as empty,
// nothing is kept or written for it, and whoever asks next reads again.
let profiles: ProfileState | null = null;
const UNREAD: ProfileState = { profiles: [], active: null };
const state = () => {
  if (profiles) return profiles;
  try {
    return (profiles = loadProfiles((key) => SecureStore.getItem(key, options), write));
  } catch {
    return UNREAD;
  }
};
// The custom headers of each profile's instance (custom-headers.ts), read
// once per profile: every request to an instance asks for them.
const headerCache = new Map<string, CustomHeader[]>();
const headersOf = (id: string) => {
  let headers = headerCache.get(id);
  if (!headers) {
    headers = readHeaders(read, id);
    headerCache.set(id, headers);
  }
  return headers;
};
// Requests to an instance get the headers of the profile with exactly that
// address (one profile per address); any other address gets none.
setHeaderSource((origin) => {
  const profile = state().profiles.find((p) => p.server === origin);
  return profile ? headersOf(profile.id) : [];
});

// The active profile's own key: nothing of one instance reaches another.
const activeKey = (key: ProfileKey) => {
  const id = state().active;
  return id ? profileKey(id, key) : null;
};

export const store = {
  profiles: () => state(),
  // Whether the list is known. While it is not, nothing is cleaned up by it.
  profilesRead: () => state() !== UNREAD,
  setProfiles(next: ProfileState) {
    profiles = next;
    write(PROFILES_KEY, serializeProfiles(next));
  },
  // The active profile's instance.
  server: () => activeProfile(state())?.server ?? null,

  // A random id per installation; the instance keeps one entry per id.
  installationId() {
    let value = read(KEYS.installation);
    if (!value) {
      value = randomUUID();
      write(KEYS.installation, value);
    }
    return value;
  },

  // This device's id for its calendars on the instances (device-calendars.ts).
  calendarDeviceId() {
    let value = read(KEYS.calendarDevice);
    if (!value) {
      value = randomUUID();
      write(KEYS.calendarDevice, value);
    }
    return value;
  },
  // A profile's device calendars (chosen calendars, workspace, last sync).
  deviceCalendars: (id: string): DeviceCalendarState => parseCalendarState(read(profileKey(id, "deviceCalendars"))),
  setDeviceCalendars: (id: string, state: DeviceCalendarState) => write(profileKey(id, "deviceCalendars"), serializeCalendarState(state)),

  deviceToken() {
    const key = activeKey("deviceToken");
    return key ? read(key) : null;
  },
  setDeviceToken(token: string | null) {
    const key = activeKey("deviceToken");
    if (key) write(key, token);
  },
  // Any profile's device token: the widgets of a profile that is not active
  // keep reading with it (it only reads, and is bound to that sign-in).
  deviceTokenOf: (id: string) => read(profileKey(id, "deviceToken")),
  // The share token of the active profile (sharing into a chat, flowplan#955).
  shareToken() {
    const key = activeKey("shareToken");
    return key ? read(key) : null;
  },
  setShareToken(token: string | null) {
    const key = activeKey("shareToken");
    if (key) write(key, token);
  },
  shareTokenOf: (id: string) => read(profileKey(id, "shareToken")),
  setDeviceTokenOf: (id: string, token: string | null) => write(profileKey(id, "deviceToken"), token),

  // The Apple Watch a profile is connected to (watch.ts; the entry's id, no token).
  watchRecord: (id: string): WatchRecord | null => parseWatchRecord(read(profileKey(id, "watch"))),
  setWatchRecord: (id: string, record: WatchRecord | null) => write(profileKey(id, "watch"), record ? serializeWatchRecord(record) : null),

  // The widgets' WidgetKit push registration of a profile (iOS 26).
  widgetPushRecord: (id: string): WidgetPushRecord | null => parseWidgetPushRecord(read(profileKey(id, "widgetPush"))),
  setWidgetPushRecord: (id: string, record: WidgetPushRecord | null) => write(profileKey(id, "widgetPush"), record ? JSON.stringify(record) : null),
  // The instance has not yet heard that this phone, on another profile now,
  // wants no pushes from it.
  pushOffPending: (id: string) => read(profileKey(id, "pushOff")) === "1",
  setPushOffPending: (id: string, pending: boolean) => write(profileKey(id, "pushOff"), pending ? "1" : null),
  // The accent of a profile's instance as its widgets last saw it.
  instanceAccent: (id: string) => {
    const value = read(lastingKey(id, "accent"));
    return value && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
  },
  setInstanceAccent(id: string, accent: string) {
    if (!/^#[0-9a-f]{6}$/i.test(accent) || read(lastingKey(id, "accent")) === accent.toLowerCase()) return;
    write(lastingKey(id, "accent"), accent.toLowerCase());
  },

  summary(): Summary | null {
    const key = activeKey("summary");
    try {
      return JSON.parse((key && read(key)) || "null");
    } catch {
      return null;
    }
  },
  setSummary(summary: Summary | null) {
    const key = activeKey("summary");
    if (key) write(key, summary ? JSON.stringify(summary) : null);
  },

  // What the administrators' widgets show (admin.ts).
  adminState(): AdminState {
    const key = activeKey("adminSummary");
    return key ? parseAdminState(read(key)) : null;
  },
  setAdminState(state: AdminState) {
    const key = activeKey("adminSummary");
    if (key) write(key, state ? JSON.stringify(state) : null);
  },

  appLock: () => read(KEYS.appLock) === "1",
  setAppLock: (on: boolean) => write(KEYS.appLock, on ? "1" : null),

  // Whether the capture sheets open with their text field (flowplan#1119).
  captureTextOpen: () => read(KEYS.captureTextOpen) === "1",
  setCaptureTextOpen: (open: boolean) => write(KEYS.captureTextOpen, open ? "1" : null),

  pushAsked: () => read(KEYS.pushAsked) === "1",
  setPushAsked: () => write(KEYS.pushAsked, "1"),

  // Android outside the stores: when the app last looked for an update and
  // the version the person said "later" to (src/android-update.ts).
  updateCheck: () => read(KEYS.updateCheck),
  setUpdateCheck: (value: string) => write(KEYS.updateCheck, value),
  // iPhone and iPad: when the app last asked the App Store, the version the
  // person said "later" to (src/ios-update.ts), and whether the check is on
  // (Settings → App updates, on unless switched off).
  storeCheck: () => read(KEYS.storeCheck),
  setStoreCheck: (value: string) => write(KEYS.storeCheck, value),
  storeUpdates: () => read(KEYS.storeUpdatesOff) !== "1",
  setStoreUpdates: (on: boolean) => write(KEYS.storeUpdatesOff, on ? null : "1"),
  // iPhone and iPad: Apple's rating prompt (src/ios-review.ts).
  review: () => read(KEYS.review),
  setReview: (value: string) => write(KEYS.review, value),

  // Android: which push service delivers (src/unifiedpush.ts; automatic
  // unless chosen), and when the full-screen hint was put off (calls).
  pushService: () => parsePushServiceSetting(read(KEYS.pushService)),
  setPushService: (value: PushServiceSetting) => write(KEYS.pushService, value === "auto" ? null : value),
  fullScreenHintAt: () => {
    const value = Number(read(KEYS.fullScreenHintAt));
    return Number.isFinite(value) && value > 0 ? value : null;
  },
  setFullScreenHintAt: (at: number | null) => write(KEYS.fullScreenHintAt, at ? String(at) : null),

  // A profile's registration with the push relay (by id: also read while
  // leaving it). The device token itself is not kept, only its hash.
  pushRecord: (id: string): PushRecord | null => parseRecord(read(profileKey(id, "push"))),
  setPushRecord: (id: string, record: PushRecord | null) => write(profileKey(id, "push"), record ? JSON.stringify(record) : null),
  liveRecords: (id: string): LiveRecords => parseLiveRecords(read(profileKey(id, "livePush"))),
  setLiveRecords: (id: string, records: LiveRecords) => write(profileKey(id, "livePush"), Object.keys(records).length ? JSON.stringify(records) : null),

  // Whether a profile has been signed in on this phone at least once (#69:
  // one that never was can get another address from the profile screen).
  everSignedIn: (id: string) => parseSignedIn(read(SIGNED_IN_KEY)).includes(id),
  setEverSignedIn(id: string, signedIn: boolean) {
    const list = parseSignedIn(read(SIGNED_IN_KEY));
    const next = withSignedIn(list, id, signedIn);
    if (next.join() !== list.join()) write(SIGNED_IN_KEY, next.length ? JSON.stringify(next) : null);
  },

  // A profile's device key for its instance's page (app-device.ts), made
  // on its first launch.
  appDevice: (id: string): AppDeviceKey | null => appDeviceFor(id, { read, write }, getRandomBytes),
  // A profile that is gone takes its key along.
  forgetAppDevice(id: string) {
    try {
      write(appDeviceEntry(id), null);
    } catch {}
  },

  // The person's "Animations" in Flowplan as the profile's page last
  // reported it (motion.ts); null until it did.
  motion: (id: string): Motion | null => parseMotion(read(lastingKey(id, "motion"))),
  setMotion: (id: string, motion: Motion) => write(lastingKey(id, "motion"), motion),
  // The person's time format as the profile's instance last said (clock.ts,
  // flowplan#1276); null until it did.
  clockOf: (id: string): ClockRecord | null => parseClockRecord(read(lastingKey(id, "clock"))),
  setClockOf: (id: string, record: ClockRecord) => write(lastingKey(id, "clock"), serializeClockRecord(record)),
  // Whether offline use was offered on this profile (offline-offer.ts):
  // asked once, whatever the answer.
  offlineOffered: (id: string) => read(lastingKey(id, "offlineOffer")) === "1",
  setOfflineOffered: (id: string) => write(lastingKey(id, "offlineOffer"), "1"),
  // Android: what the page last reported of its copy (the service worker's).
  offlineInfo: (id: string): CopyInfo | null => parseCopyInfo(read(lastingKey(id, "offlineInfo"))),
  setOfflineInfo: (id: string, info: CopyInfo) => write(lastingKey(id, "offlineInfo"), JSON.stringify(info)),
  // Where the active profile's capture sheet saved last (flowplan#1042,
  // capture-draft.ts): it opens there again, also offline.
  captureTarget(): RememberedTarget | null {
    const id = activeProfile(state())?.id;
    return id ? parseRememberedTarget(read(lastingKey(id, "captureTarget"))) : null;
  },
  setCaptureTarget(target: RememberedTarget) {
    const id = activeProfile(state())?.id;
    if (id) write(lastingKey(id, "captureTarget"), serializeTarget(target));
  },
  // The custom HTTP headers for a profile's instance (custom-headers.ts,
  // flowplan#860): in the keychain / Keystore, never logged.
  customHeaders: (id: string): CustomHeader[] => headersOf(id),
  setCustomHeaders(id: string, headers: CustomHeader[]) {
    writeHeaders(write, id, headers);
    headerCache.delete(id);
  },
  // A profile that is gone: what was kept across switches goes too.
  forgetLasting(id: string) {
    try {
      for (const key of LASTING_KEYS) write(lastingKey(id, key), null);
    } catch {}
    headerCache.delete(id);
  },
  // The certificates the person trusted per instance (certs/pins.ts); not
  // a PROFILE_KEYS entry: they stay when the profile is switched or signed
  // out, and go with the profile (certs/review.ts → syncCertificatePins).
  certificatePins: (): CertificatePin[] => parsePins(read(CERTIFICATE_PINS_KEY)),
  setCertificatePins: (pins: CertificatePin[]) => write(CERTIFICATE_PINS_KEY, pins.length ? serializePins(pins) : null),

  // Another profile becomes active: what only the active profile has goes
  // (summary, push); the device token stays for the profile's widgets.
  leaveActive(id: string | null = state().active) {
    if (!id) return;
    for (const key of ACTIVE_ONLY_KEYS) write(profileKey(id, key), null);
  },

  // Leaving an instance (signing out, removing the profile, an instance too
  // old to keep a phone without push): nothing of it stays on the phone.
  forgetInstance(id: string | null = state().active) {
    if (!id) return;
    for (const key of PROFILE_KEYS) write(profileKey(id, key), null);
  },
};
