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
import { WatchStore, type SecretStore } from "../mail-watch-store";
import { runMailCheck } from "../mail-watch-run";
import { appLink, PROFILE_ID, withProfile } from "../navigation";
import { t } from "../i18n";
import { store } from "../store";

const CHANNEL = "mail";
// Readable after the first unlock (a background task cannot ask for Face ID
// or a fingerprint), never in a backup or on another device; Android: the
// Keystore without user authentication. Not the biometric items of the app
// lock (approvals, Face ID unlock).
const options: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, requireAuthentication: false };

const kv: SecretStore = {
  get(key) {
    try {
      return SecureStore.getItem(key, options);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      SecureStore.setItem(key, value, options);
      return true;
    } catch {
      return false;
    }
  },
  remove(key) {
    void SecureStore.deleteItemAsync(key, options).catch(() => {});
  },
};
export const mailWatches = new WatchStore(kv);

export const mailWatchAvailable = () => mailSocketAvailable();
export const hasMailWatches = () => mailWatches.entries().length > 0;
export const watchedMailUnread = () => mailUnread(mailWatches.entries());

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
    mayNotify = (await Notifications.getPermissionsAsync()).status === "granted";
    if (mayNotify && notify) await ensureChannel();
  } catch {}
  await runMailCheck(
    {
      store: mailWatches,
      servers,
      connect,
      fetch: (url, init) => fetch(url, init),
      now: () => Date.now(),
      texts: { noSubject: t("mailNoSubject"), more: (count) => t("mailMore", { count }), unknownSender: t("mailUnknownSender") },
      mayNotify,
      notify: showNotice,
      setBadge: (mail) => Notifications.setBadgeCountAsync((store.summary()?.unread ?? 0) + mail).then(() => undefined),
    },
    { notify },
  );
}

// A tap on a mail notification: its link into the app (with the profile).
export function onMailNotificationOpened(open: (link: string) => void) {
  const take = (response: Notifications.NotificationResponse | null) => {
    const link = (response?.notification.request.content.data as { mailLink?: unknown } | undefined)?.mailLink;
    if (typeof link !== "string" || !link.startsWith("flowplan://open?path=")) return false;
    open(link);
    return true;
  };
  if (take(Notifications.getLastNotificationResponse())) Notifications.clearLastNotificationResponse();
  return Notifications.addNotificationResponseReceivedListener((response) => void take(response));
}

// Signed out, the profile removed: its inboxes are no longer watched.
export function forgetMailWatches(profile: string) {
  mailWatches.forgetProfile(profile);
}

// The page's calls (Shell.tsx has checked that they come from the live page
// of the active profile's instance). The answer goes back as the event
// "flowplan:mail-watch".
export async function answerMailWatch(call: MailWatchCall, profile: string, afterChange: () => void): Promise<Record<string, unknown>> {
  if (!PROFILE_ID.test(profile)) return { id: call.id, ok: false, error: "profile" };
  const permission = async () => {
    try {
      return (await Notifications.getPermissionsAsync()).status;
    } catch {
      return "denied";
    }
  };
  switch (call.op) {
    case "status":
      return { id: call.id, ok: true, available: mailSocketAvailable(), permission: await permission(), accounts: statusFor(mailWatches.entries(), profile) };
    case "watch": {
      if (!mailSocketAvailable()) return { id: call.id, ok: false, error: "unavailable" };
      let status = await permission();
      if (status === "undetermined") {
        try {
          status = (await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: true, allowSound: true } })).status;
        } catch {}
      }
      const result = mailWatches.watch(profile, call.account);
      if (result !== "ok") return { id: call.id, ok: false, error: result };
      afterChange();
      // The first check takes the inbox's state (no notifications for what is
      // there already).
      void checkWatchedMail(false).catch(() => {});
      return { id: call.id, ok: true, permission: status };
    }
    case "unwatch":
      mailWatches.unwatch(profile, call.accountId);
      afterChange();
      void Notifications.setBadgeCountAsync((store.summary()?.unread ?? 0) + watchedMailUnread()).catch(() => {});
      return { id: call.id, ok: true };
    case "unwatchAll":
      mailWatches.forgetProfile(profile);
      afterChange();
      void Notifications.setBadgeCountAsync((store.summary()?.unread ?? 0) + watchedMailUnread()).catch(() => {});
      return { id: call.id, ok: true };
    case "quiet":
      mailWatches.setQuiet(profile, call.quiet);
      return { id: call.id, ok: true };
  }
}
