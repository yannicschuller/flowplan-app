// A Wear OS watch with the Android phone (flowplan#1471): Flowplan has no
// watch app there; the watch shows the phone's notifications. Their buttons
// are made for it in modules/flowplan-push (WearNotifications.kt); this
// gives them the quick replies in the app's language and keeps the person's
// choice for the running timer and focus:
//
// Wear OS does not bridge ongoing notifications (developer.android.com,
// "When notifications aren't bridged"), so by default the timer and focus
// stay on the phone, pinned, as a Live Update on Android 16. With "On the
// watch too" they are posted as ordinary, silent notifications instead:
// the watch shows them with "Stop" / "End", and they can be swiped away on
// the phone (Android 14 and newer allow that for ongoing ones as well).
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { setWearReplies } from "../../modules/flowplan-push/src";
import { t } from "../i18n";

const COPIES_KEY = "flowplan.wear.copies";

export const wearSupported = () => Platform.OS === "android";

export function watchCopies(): boolean {
  if (!wearSupported()) return false;
  try {
    return SecureStore.getItem(COPIES_KEY) === "on";
  } catch {
    return false;
  }
}

export function setWatchCopies(on: boolean) {
  try {
    if (on) SecureStore.setItem(COPIES_KEY, "on");
    else void SecureStore.deleteItemAsync(COPIES_KEY).catch(() => {});
  } catch {}
}

// The quick replies under "Reply" on the watch (with every start, in the
// app's language; notification-actions.ts → setUpNotificationButtons).
export function wearReplies(): string[] {
  return [t("wearReplyOk"), t("wearReplyThanks"), t("wearReplyOnIt"), t("wearReplyLater")];
}
export function setUpWearReplies() {
  if (wearSupported()) setWearReplies(wearReplies());
}
