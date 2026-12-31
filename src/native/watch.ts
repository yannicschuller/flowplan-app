// The Apple Watch app (flowplan#1471, README → Apple Watch): Settings →
// Widgets & Watch connects a profile to the watch (watch.ts → connectWatch:
// a watch token from the profile's instance, handed to the watch over
// WatchConnectivity) and disconnects it again; the profiles' names follow
// the phone's (syncWatch, after every summary and change of the profiles).
// The watch's own requests reach the phone without the JavaScript side
// (modules/flowplan-native/ios/FlowplanWatchBridge.swift).
import { Platform } from "react-native";
import { getRandomBytes } from "expo-crypto";
import { addWatchStateListener, pairWatch, setWatchProfiles, unpairWatch, watchState, type WatchState } from "../../modules/flowplan-native/src/watch";
import { locale, t } from "../i18n";
import type { ProfileState } from "../profiles";
import { store } from "../store";
import { sha256Base64, sha256Hex } from "../sha256";
import { call } from "../widgets/api";
import { instanceFetch } from "../custom-headers";
import { connectionFor, profileAccent } from "./suite";
import { connectWatch, listedWatches, parseWatchInfo, revokeWatch, watchProfiles, watchStatus, type PairOutcome, type WatchInfo, type WatchStatus } from "../watch";

const fetcher = (url: string, init: { method?: string; headers: Record<string, string>; body?: string | FormData; signal?: AbortSignal }) => instanceFetch(url, init as RequestInit);

export const watchSupported = () => Platform.OS === "ios" && watchState().supported;

// A watch with the app installed (WCSession: paired and installed).
export function watchAvailable(state: WatchState = watchState()) {
  return state.supported && state.paired === true && state.installed === true;
}

export function watchInfo(state: WatchState = watchState()): WatchInfo | null {
  return parseWatchInfo(state.watch);
}

// Whether the watch holds a signed-in profile, from what the phone knows (the
// instance not asked: profileWatchStatus does).
export function watchConnected(profiles: ProfileState): boolean {
  if (!watchSupported()) return false;
  const state = watchState();
  const args = { available: watchAvailable(state), info: watchInfo(state), listed: null };
  return profiles.profiles.some((p) => !!store.deviceTokenOf(p.id) && watchStatus({ ...args, record: store.watchRecord(p.id), profileId: p.id }) === "paired");
}

// The profiles' names and instances to the watch; a profile signed out on
// the phone is taken from the watch too (its watch token ended with the
// phone's session anyway).
export function syncWatch() {
  if (Platform.OS !== "ios" || !store.profilesRead()) return;
  const state = watchState();
  if (!watchAvailable(state)) return;
  const profiles = store.profiles();
  setWatchProfiles(watchProfiles(profiles, (id) => profileAccent(profiles, id), locale(), store.customHeaders));
  const info = watchInfo(state);
  for (const p of profiles.profiles) {
    if (store.deviceTokenOf(p.id)) continue;
    if (info?.profiles.includes(p.id) || store.watchRecord(p.id)) {
      unpairWatch(p.id);
      store.setWatchRecord(p.id, null);
    }
  }
}

// Where the profile's watch stands; asks the instance which watches it lists.
export async function profileWatchStatus(profileId: string): Promise<WatchStatus> {
  const state = watchState();
  const record = store.watchRecord(profileId);
  let listed: string[] | null = null;
  const connection = connectionFor(profileId);
  if (record && connection) {
    const answer = await call<unknown>(connection, "/api/watch/devices", {}, fetcher);
    if (answer.ok) listed = listedWatches(answer.value);
  }
  return watchStatus({ available: watchAvailable(state), info: watchInfo(state), record, profileId, listed });
}

export async function connectProfileWatch(profileId: string): Promise<PairOutcome> {
  const state = watchState();
  const info = watchInfo(state);
  const connection = connectionFor(profileId);
  if (!connection) return { ok: false, reason: "signedOut", status: 401, error: "" };
  if (!watchAvailable(state) || !info) return { ok: false, reason: "failed", status: 0, error: t("watchNotFound") };
  const outcome = await connectWatch({
    connection,
    profileId,
    info,
    fallbackName: "Apple Watch",
    call,
    fetcher,
    sha256Hex,
    sha256Base64,
    random: getRandomBytes,
  });
  if (!outcome.ok) return outcome;
  const headers = store.customHeaders(profileId);
  const handed = pairWatch({ ...outcome.pairing, ...(headers.length ? { headers: Object.fromEntries(headers.map((h) => [h.name, h.value])) } : {}) });
  if (!handed) {
    // Not delivered: the new token goes again at once.
    await revokeWatch(connection, outcome.record, call, fetcher);
    return { ok: false, reason: "failed", status: 0, error: t("watchNotFound") };
  }
  store.setWatchRecord(profileId, outcome.record);
  syncWatch();
  return outcome;
}

// Revokes the profile's watch token on its instance and takes the profile
// from the watch. true when both are done (or nothing was there).
export async function disconnectProfileWatch(profileId: string): Promise<boolean> {
  const record = store.watchRecord(profileId);
  const connection = connectionFor(profileId);
  let revoked = true;
  if (record && connection) revoked = await revokeWatch(connection, record, call, fetcher);
  unpairWatch(profileId);
  if (revoked) store.setWatchRecord(profileId, null);
  return revoked;
}

export const onWatchState = (listener: () => void) => addWatchStateListener(listener);
