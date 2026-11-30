// iPhone and iPad (flowplan#781): the App Store updates apps by itself, but
// only when automatic updates are on – so the app looks itself, at most once
// a day (on start and back in the foreground), whether the App Store has a
// newer version: Apple's public lookup
// (https://itunes.apple.com/lookup?bundleId=…&country=…) with nothing but the
// app's bundle id and the device's region as the store's country. A newer
// one is offered with "Update" (the App Store's page of the app) or "Later"
// (that version stays quiet; only a newer one is offered again).
//
// Only for App Store installs (the receipt, FlowplanNative.installSource):
// TestFlight and development builds are usually newer than the store's.
// Settings → App updates turns it off. Whatever fails stays silent: next
// time. Android has its own check (src/android-update.ts).
import { Alert, Linking, Platform } from "react-native";
import * as Application from "expo-application";
import { getLocales } from "expo-localization";
import { installSource } from "../modules/flowplan-native/src";
import { store } from "./store";
import { t } from "./i18n";
import { lookupUrl, offerRelease, parseLookup, parseStoreCheck, storeCheckDue, storeLink, type StoreRelease } from "./ios/update-check";

let running = false;
export async function checkStoreUpdate(now = Date.now()) {
  if (Platform.OS !== "ios" || running || !store.storeUpdates()) return;
  const bundleId = Application.applicationId;
  const installed = Application.nativeApplicationVersion;
  if (!bundleId || !installed || installSource() !== "appStore") return;
  const state = parseStoreCheck(store.storeCheck());
  if (!storeCheckDue(state, now)) return;
  running = true;
  try {
    let region: string | null = null;
    try {
      region = getLocales()[0]?.regionCode ?? null;
    } catch {}
    let release = await lookup(lookupUrl(bundleId, region), bundleId);
    // Not in this country's store (or the region is not a store): the default one.
    if (release === null && region) release = await lookup(lookupUrl(bundleId), bundleId);
    if (release === undefined) return;
    store.setStoreCheck(JSON.stringify({ ...state, at: now }));
    if (!release || !offerRelease(release, installed, state)) return;
    const found: StoreRelease = release;
    Alert.alert(t("updateTitle", { version: found.version }), t("appStoreUpdateText"), [
      {
        text: t("updateLater"),
        style: "cancel",
        onPress: () => store.setStoreCheck(JSON.stringify({ at: now, skipped: found.version })),
      },
      { text: t("updateNow"), onPress: () => void Linking.openURL(storeLink(found)).catch(() => Linking.openURL(found.url).catch(() => {})) },
    ]);
  } catch {
    // Offline or Apple's lookup is down: next time.
  } finally {
    running = false;
  }
}

// The app's release in that store; null: not there; undefined: no answer.
async function lookup(url: string, bundleId: string): Promise<StoreRelease | null | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, { cache: "no-store", signal: controller.signal, credentials: "omit" });
    if (!response.ok) return undefined;
    return parseLookup(await response.json(), bundleId);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}
