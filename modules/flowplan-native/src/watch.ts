// The Apple Watch app's bridge on the iPhone (Swift: ios/FlowplanWatchModule.swift
// and FlowplanWatchBridge.swift; the messages: ios/WatchProtocol.swift).
// Android and iPad have none of it: every call answers "not there".
import { Platform } from "react-native";
import { requireOptionalNativeModule, type EventSubscription } from "expo";

// What WatchConnectivity says, and what the watch app last reported of itself.
export type WatchState = {
  supported: boolean;
  activated?: boolean;
  paired?: boolean;
  installed?: boolean;
  reachable?: boolean;
  // Pairings and removals on their way to the watch.
  pending?: number;
  watch?: { installation: string; name: string; model: string; appVersion: string; profiles: string[] };
};

// A profile's watch token for the watch (POST /api/watch/token's answer).
export type WatchPairing = {
  profile: string;
  server: string;
  lang: string;
  headers?: Record<string, string>;
  token: string;
  // The watch entry's id on the instance (for "Disconnect").
  entry: string;
  // The secret behind the watch's "Approve" (its SHA-256 is the approvalKey).
  approvalSecret?: string;
};

export type WatchProfile = { id: string; name: string; color: string; colorDark: string; active: boolean; server: string; lang: string; headers?: Record<string, string> };

type NativeModule = {
  state(): WatchState;
  pair(entry: WatchPairing): boolean;
  unpair(profile: string): boolean;
  setProfiles(profiles: WatchProfile[]): boolean;
  setDecrypted(profile: string, items: { id: string; title: string; page: string }[]): void;
  addListener(event: "onWatchState", listener: () => void): EventSubscription;
};

const native = Platform.OS === "ios" ? requireOptionalNativeModule<NativeModule>("FlowplanWatch") : null;

export function watchState(): WatchState {
  try {
    return native?.state() ?? { supported: false };
  } catch {
    return { supported: false };
  }
}

export function pairWatch(entry: WatchPairing): boolean {
  try {
    return native?.pair(entry) ?? false;
  } catch {
    return false;
  }
}

export function unpairWatch(profile: string): boolean {
  try {
    return native?.unpair(profile) ?? false;
  } catch {
    return false;
  }
}

export function setWatchProfiles(profiles: WatchProfile[]): boolean {
  try {
    return native?.setProfiles(profiles) ?? false;
  } catch {
    return false;
  }
}

export function setWatchDecrypted(profile: string, items: { id: string; title: string; page: string }[]) {
  try {
    native?.setDecrypted(profile, items);
  } catch {}
}

export function addWatchStateListener(listener: () => void) {
  return native ? native.addListener("onWatchState", listener) : { remove() {} };
}
