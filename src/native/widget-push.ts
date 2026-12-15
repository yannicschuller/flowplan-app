// iOS 26: the widgets are reloaded by a push when something they show changes
// (WidgetKit push, README → Widgets). WidgetKit hands the app one token for
// all its widgets (WidgetCenter.currentPushInfo; the extension's push
// handler also keeps it in the App Group, modules/flowplan-native). Every
// signed-in profile whose instance sends through the relay registers it
// there as "ios-widgets" – also profiles that are not active, whose widgets
// are on the screen too – and hands the relay token to its instance with its
// own device token (POST /api/mobile/widget-push). The push has no content;
// the widgets ask their instances themselves, as on every reload.
//
// Older instances (no endpoint: 404) and phones before iOS 26 keep the
// timeline refreshes; nothing else changes for them. Nothing here logs a
// token.
//
// Android (flowplan#1147): the widgets refresh by push too. The instance
// sends a relay "background" message for the widgets through the
// installation's notification registration (FCM or UnifiedPush; the push
// module updates the widgets, modules/flowplan-push WidgetPush.kt); every
// signed-in profile tells its instance it wants it (sendAndroidWidgetPush).
// Without push (no Google services, push off) the widgets keep Android's
// 30-minute updates.
import { Platform } from "react-native";
import { widgetPushToken } from "../../modules/flowplan-native/src";
import {
  isDeviceToken,
  needsWidgetRegistration,
  registerWithRelay,
  sendAndroidWidgetPush,
  sendWidgetPushToken,
  unregisterFromRelay,
  type WidgetPushRecord,
} from "../push-relay";
import { store } from "../store";
import { bundleId, http, pushEnvironment, RELAY, sha256, supportOf } from "./push";

// Instances without the endpoint, asked again after a day.
const missing = new Map<string, number>();
let running: Promise<void> | null = null;

export function syncWidgetPush(): Promise<void> {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return Promise.resolve();
  running ??= (Platform.OS === "android" ? syncAndroid() : sync()).finally(() => {
    running = null;
  });
  return running;
}

async function sync() {
  const token = await widgetPushToken();
  if (!token || !isDeviceToken("ios-widgets", token)) return;
  const tokenHash = await sha256(token);
  const environment = pushEnvironment();
  const now = Date.now();
  for (const profile of store.profiles().profiles) {
    const deviceToken = store.deviceTokenOf(profile.id);
    const record = store.widgetPushRecord(profile.id);
    if (!deviceToken) continue;
    if (!needsWidgetRegistration(record, { relay: RELAY, instance: profile.server, tokenHash, environment }, now)) continue;
    if ((missing.get(profile.server) ?? 0) > now - 86_400_000) continue;
    if ((await supportOf(profile.server)) !== "yes") continue;
    let relayToken: string;
    let expiresAt: string;
    try {
      ({ relayToken, expiresAt } = await registerWithRelay(RELAY, { platform: "ios-widgets", token, environment, bundleId: bundleId(), instance: profile.server }, http, now));
    } catch {
      // An older relay without "ios-widgets", or not reachable: next time.
      continue;
    }
    const sent = await sendWidgetPushToken(profile.server, deviceToken, { relayToken, relayUrl: RELAY }, http);
    // Signed out or removed meanwhile, or the instance cannot use it.
    if (sent !== "ok" || store.deviceTokenOf(profile.id) !== deviceToken || !store.profiles().profiles.some((p) => p.id === profile.id)) {
      void unregisterFromRelay(RELAY, relayToken, http);
      if (sent === "missing") missing.set(profile.server, now);
      if (sent === "signedOut") store.setWidgetPushRecord(profile.id, null);
      continue;
    }
    if (record) void unregisterFromRelay(record.relay, record.relayToken, http);
    const next: WidgetPushRecord = { v: 1, relay: RELAY, instance: profile.server, environment, tokenHash, relayToken, expiresAt, registeredAt: now };
    store.setWidgetPushRecord(profile.id, next);
  }
}

// Android: the profiles whose instance has the widgets' push on for this
// device token (asked again after a day, or when it could not yet).
const androidOn = new Map<string, { token: string; at: number }>();

async function syncAndroid() {
  const now = Date.now();
  for (const profile of store.profiles().profiles) {
    const deviceToken = store.deviceTokenOf(profile.id);
    if (!deviceToken) continue;
    const known = androidOn.get(profile.id);
    if (known && known.token === deviceToken && now - known.at < 86_400_000) continue;
    if ((missing.get(profile.server) ?? 0) > now - 86_400_000) continue;
    const sent = await sendAndroidWidgetPush(profile.server, deviceToken, true, http);
    if (sent === "ok") androidOn.set(profile.id, { token: deviceToken, at: now });
    else androidOn.delete(profile.id);
    if (sent === "missing") missing.set(profile.server, now);
  }
}

// A profile signed out or removed: its widget push registration goes at the
// relay (the instance's entry goes with the device's).
export function leaveWidgetPush(profileId: string) {
  if (Platform.OS === "android") {
    const known = androidOn.get(profileId);
    androidOn.delete(profileId);
    const profile = store.profiles().profiles.find((p) => p.id === profileId);
    if (known && profile) void sendAndroidWidgetPush(profile.server, known.token, false, http);
    return;
  }
  const record = store.widgetPushRecord(profileId);
  store.setWidgetPushRecord(profileId, null);
  if (record) void unregisterFromRelay(record.relay, record.relayToken, http);
}
