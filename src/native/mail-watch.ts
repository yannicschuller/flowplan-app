// The background mail check on the device (src/mail-watch.ts): its keychain
// / Keystore items, the TLS socket (modules/flowplan-mail), the local
// notifications with their taps, the badge, and the page's calls over the
// bridge (window.FlowplanApp.mailWatch, answered in Shell.tsx).
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { closeMailSocket, mailSocketAvailable, openMailSocket, readMailSocket, writeMailSocket } from "../../modules/flowplan-mail/src";
import { fromBase64, toBase64, type MailTransport } from "../mail-imap";
import { mailUnread, statusFor, type MailNotice, type MailWatchCall } from "../mail-watch";
import { secretStore, WatchStore } from "../mail-watch-store";
import { runMailCheck } from "../mail-watch-run";
import { appLink, PROFILE_ID, withProfile } from "../navigation";
import { t } from "../i18n";
import { store } from "../store";
import { reportedPushState } from "../push-permission";
import { askForPush, pushPermission } from "./notifications";

const CHANNEL = "mail";
// Readable after the first unlock (a background task cannot ask for Face ID
// or a fingerprint), never in a backup or on another device; Android: the
// Keystore without user authentication. Not the biometric items of the app
// lock (approvals, Face ID unlock).
const options: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, requireAuthentication: false };

export const mailWatches = new WatchStore(
  secretStore({
    get: (key) => SecureStore.getItem(key, options),
    set: (key, value) => SecureStore.setItem(key, value, options),
    remove: (key) => SecureStore.deleteItemAsync(key, options),
  }),
);

export const mailWatchAvailable = () => mailSocketAvailable();
// Throws when the list cannot be read now (native/background.ts then leaves
// the task as it is).
export const hasMailWatches = () => mailWatches.entries().length > 0;
export function watchedMailUnread() {
  try {
    return mailUnread(mailWatches.entries());
  } catch {
    return 0;
  }
}
// The instance's unread plus the watched inboxes'.
const showBadge = () => Notifications.setBadgeCountAsync((store.summary()?.unread ?? 0) + watchedMailUnread()).then(() => undefined);

const TIMEOUT = 15_000;
async function connect(host: string, port: number): Promise<MailTransport> {
  const id = await openMailSocket(host, port, TIMEOUT);
  return {
    write: (data) => writeMailSocket(id, toBase64(data)),
    read: async () => {
      const chunk = await readMailSocket(id, TIMEOUT);
      return chunk === null ? null : fromBase64(chunk);
    },
    close: () => closeMailSocket(id),
  };
}

async function ensureChannel() {
  if (Platform.OS !== "android") return;
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: t("channelMail"),
    description: t("channelMailText"),
    importance: Notifications.AndroidImportance.HIGH,
    showBadge: true,
  });
}

async function showNotice(notice: MailNotice) {
  await Notifications.scheduleNotificationAsync({
    identifier: notice.id,
    content: {
      title: notice.title,
      ...(notice.subtitle && Platform.OS === "ios" ? { subtitle: notice.subtitle } : {}),
      body: notice.subtitle && Platform.OS !== "ios" ? `${notice.body} · ${notice.subtitle}` : notice.body,
      // A tap opens the mail in its profile (App.tsx → appLink).
      data: { mailLink: withProfile(appLink(notice.path), notice.profile) },
      ...(Platform.OS === "ios" ? { threadIdentifier: `mail-${notice.profile}` } : {}),
    },
    trigger: Platform.OS === "android" ? { channelId: CHANNEL } : null,
  });
}

// One run (the background task, native/background.ts; notify false when
// the app comes to the front: only state and badge).
export async function checkWatchedMail(notify = true) {
  if (!mailSocketAvailable() || !hasMailWatches()) return;
  const servers = new Map(store.profiles().profiles.map((p) => [p.id, p.server]));
  let mayNotify = false;
  try {
    mayNotify = (await pushPermission()) === "granted";
    // Also for a quiet run: one that wants notifications may join it.
    if (mayNotify) await ensureChannel();
  } catch {}
  await runMailCheck(
    {
      store: mailWatches,
      servers,
      connect,
      // No cookies of the web views to the provider.
      fetch: (url, init) => fetch(url, { ...init, credentials: "omit" }),
      now: () => Date.now(),
      texts: { noSubject: t("mailNoSubject"), more: (count) => t("mailMore", { count }), unknownSender: t("mailUnknownSender") },
      mayNotify,
      notify: showNotice,
      setBadge: showBadge,
    },
    { notify },
  );
}

// While the app is in front, at most every two minutes: every check signs in
// to every inbox.
const FRONT_PAUSE = 2 * 60_000;
let lastInFront = 0;
export async function checkMailInFront() {
  if (Math.abs(Date.now() - lastInFront) < FRONT_PAUSE) return;
  lastInFront = Date.now();
  await checkWatchedMail(false).catch(() => {});
}
// Leaving the app with unread mail on the badge: it was perhaps read in here,
// and on iOS the next check may be hours away.
export async function checkMailOnLeaving() {
  if (watchedMailUnread() > 0) await checkWatchedMail(false).catch(() => {});
}

// A tap on a mail notification: its link into the app (with the profile).
export function onMailNotificationOpened(open: (link: string) => void) {
  const take = (response: Notifications.NotificationResponse | null) => {
    const link = (response?.notification.request.content.data as { mailLink?: unknown } | undefined)?.mailLink;
    if (typeof link !== "string" || !link.startsWith("flowplan://open?path=")) return;
    // Taken once: this runs again when the profile changes, and would come
    // back to this mail then.
    Notifications.clearLastNotificationResponse();
    open(link);
  };
  take(Notifications.getLastNotificationResponse());
  return Notifications.addNotificationResponseReceivedListener(take);
}

// Signed out, the profile removed: its inboxes are no longer watched.
export function forgetMailWatches(profile: string) {
  try {
    mailWatches.forgetProfile(profile);
  } catch {}
}

// The page's calls (Shell.tsx has checked that they come from the live page
// of the active profile's instance). The answer goes back as the event
// "flowplan:mail-watch".
export async function answerMailWatch(call: MailWatchCall, profile: string, afterChange: () => void): Promise<Record<string, unknown>> {
  try {
    return await answer(call, profile, afterChange);
  } catch {
    return { id: call.id, ok: false, error: "failed" };
  }
}
async function answer(call: MailWatchCall, profile: string, afterChange: () => void): Promise<Record<string, unknown>> {
  if (!PROFILE_ID.test(profile)) return { id: call.id, ok: false, error: "profile" };
  switch (call.op) {
    case "status":
      return { id: call.id, ok: true, available: mailSocketAvailable(), permission: reportedPushState(await pushPermission(), store.pushAsked()), accounts: statusFor(mailWatches.entries(), profile) };
    case "watch": {
      if (!mailSocketAvailable()) return { id: call.id, ok: false, error: "unavailable" };
      let status = await pushPermission();
      // An inbox watched already is only handed over again by the page (a new
      // sign-in, mail-watch.ts): nobody tapped anything, no question.
      const renewed = mailWatches.entries().some((e) => e.profile === profile && e.accountId === call.account.accountId);
      if (status === "undetermined" && renewed) status = reportedPushState(status, store.pushAsked());
      else if (status === "undetermined") {
        store.setPushAsked();
        status = reportedPushState(await askForPush(), true);
      }
      const result = mailWatches.watch(profile, call.account);
      if (result !== "ok") return { id: call.id, ok: false, error: result };
      afterChange();
      // The first check takes the inbox's state (no notifications for what is
      // there already) – again when a run without this inbox was underway.
      const { accountId } = call.account;
      const unchecked = () => mailWatches.entries().some((e) => e.profile === profile && e.accountId === accountId && e.checkedAt === null);
      void checkWatchedMail(false)
        .then(() => (unchecked() ? checkWatchedMail(false) : undefined))
        .catch(() => {});
      return { id: call.id, ok: true, permission: status };
    }
    case "unwatch":
      mailWatches.unwatch(profile, call.accountId);
      afterChange();
      void showBadge().catch(() => {});
      return { id: call.id, ok: true };
    case "unwatchAll":
      mailWatches.forgetProfile(profile);
      afterChange();
      void showBadge().catch(() => {});
      return { id: call.id, ok: true };
    case "quiet":
      mailWatches.setQuiet(profile, call.quiet);
      return { id: call.id, ok: true };
  }
}
