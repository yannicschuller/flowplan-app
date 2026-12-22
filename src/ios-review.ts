// iPhone and iPad: Apple's own "Rate this app" prompt (StoreKit
// requestReview, through expo-store-review), at a good moment and rarely –
// the rules are in src/ios/review.ts. App.tsx counts the days the live page
// was used (reviewUse) and, after two minutes of working in it (in front,
// signed in, no lock, no error, no other question), calls askForReview.
// Nothing leaves the device; Apple decides whether the prompt shows (at most
// three times a year, never in TestFlight).
//
// Android has no store here (the APK from flowplan.org): nothing happens, and
// expo-store-review is not linked there (package.json → expo.autolinking.
// android.exclude), so it is only loaded on iOS.
import { Linking, Platform } from "react-native";
import * as Application from "expo-application";
import { store } from "./store";
import { markAsked, parseReviewState, recordUse, reviewDue, WRITE_REVIEW_URL, WRITE_REVIEW_WEB_URL } from "./ios/review";

/* eslint-disable @typescript-eslint/no-require-imports */
const storeReview = () => require("expo-store-review") as typeof import("expo-store-review");
const network = () => require("expo-network") as typeof import("expo-network");

// The live page is used today.
export function reviewUse(now = Date.now()) {
  if (Platform.OS !== "ios") return;
  const state = parseReviewState(store.review());
  const next = recordUse(state, now);
  if (next !== state) store.setReview(JSON.stringify(next));
}

let running = false;
// `stillGood`: the moment is still right after the checks (nothing came over
// the page meanwhile).
export async function askForReview(stillGood: () => boolean, now = Date.now()) {
  if (Platform.OS !== "ios" || running) return;
  const version = Application.nativeApplicationVersion;
  const state = parseReviewState(store.review());
  if (!version || !reviewDue(state, now, version)) return;
  running = true;
  try {
    const net = await network().getNetworkStateAsync();
    if (!net.isConnected || net.isInternetReachable === false) return;
    const StoreReview = storeReview();
    // False in TestFlight: asking there would use up this version.
    if (!(await StoreReview.isAvailableAsync()) || !(await StoreReview.hasAction())) return;
    if (!stillGood()) return;
    await StoreReview.requestReview();
    // Asked, whether Apple showed the prompt or not (it never says).
    store.setReview(JSON.stringify(markAsked(state, now, version)));
  } catch {
    // No window scene in front, no StoreKit: not asked, next time.
  } finally {
    running = false;
  }
}

// Settings → "Rate Flowplan": the App Store's review page of the app.
export function openWriteReview() {
  if (Platform.OS !== "ios") return;
  void Linking.openURL(WRITE_REVIEW_URL).catch(() => Linking.openURL(WRITE_REVIEW_WEB_URL).catch(() => {}));
}
