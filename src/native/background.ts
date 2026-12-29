// Refreshes widgets, badge, timer and the chosen device calendars while the app is closed, as often as the
// system allows (at least 30 minutes apart – 15 while inboxes are watched for
// new mail, native/mail-watch.ts; iOS decides by usage and runs it as a
// processing task when it sees fit). Defined at start-up (index.ts), before
// the app's UI.
import * as BackgroundTask from "expo-background-task";
import * as TaskManager from "expo-task-manager";
import { applyDeviceLocale } from "./device-locale";
import { refresh } from "./sync";
import { refreshActivities } from "./activities";
import { requestOfflineRefresh } from "../offline/refresh-hook";
import { syncDeviceCalendars } from "./device-calendars";
import { checkWatchedMail, hasMailWatches } from "./mail-watch";
import * as SecureStore from "expo-secure-store";

const TASK = "flowplan-refresh";

export function defineBackgroundRefresh() {
  TaskManager.defineTask(TASK, async () => {
    let mail: Promise<void> | null = null;
    try {
      applyDeviceLocale();
      // Watched inboxes at the same time (up to 25 seconds): nothing below
      // waits for a slow mail server. The badge counts both, whoever is last.
      mail = checkWatchedMail().catch(() => {});
      const result = await refresh();
      // Running Live Activities and ongoing notifications follow (iOS does
      // not start new ones in the background).
      await refreshActivities().catch(() => {});
      // The open window's offline copy (iOS; only if iOS lets the web view
      // run now – otherwise at the next foreground).
      requestOfflineRefresh();
      // The chosen device calendars, if their 15 minutes are up (iOS gives
      // the task about 30 seconds; what is not done waits for the next run).
      await syncDeviceCalendars().catch(() => {});
      return "failed" in result ? BackgroundTask.BackgroundTaskResult.Failed : BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    } finally {
      // The task ends with its answer: not before the inboxes are done.
      await mail;
    }
  });
}

// The interval the task was registered with (expo-background-task keeps one
// for all of the app's tasks: a change registers it again).
const INTERVAL_KEY = "flowplan.backgroundInterval";
const intervalOptions: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };

// Signed in to the active profile or inboxes watched for new mail (of any
// profile): the task runs.
export async function scheduleBackgroundRefresh(signedIn: boolean) {
  try {
    const mail = hasMailWatches();
    const on = signedIn || mail;
    const minutes = mail ? 15 : 30;
    let registered = await TaskManager.isTaskRegisteredAsync(TASK);
    let before: string | null = null;
    try {
      before = SecureStore.getItem(INTERVAL_KEY, intervalOptions);
    } catch {}
    if (on && registered && before !== String(minutes)) {
      await BackgroundTask.unregisterTaskAsync(TASK);
      registered = false;
    }
    if (on && !registered) {
      await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: minutes });
      try {
        SecureStore.setItem(INTERVAL_KEY, String(minutes), intervalOptions);
      } catch {}
    }
    if (!on && registered) await BackgroundTask.unregisterTaskAsync(TASK);
  } catch {}
}
