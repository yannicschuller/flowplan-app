// Refreshes widgets, badge, timer and the chosen device calendars while the app is closed, as often as the
// system allows (at least 30 minutes apart; iOS decides by usage). Defined at
// start-up (index.ts), before the app's UI.
import * as BackgroundTask from "expo-background-task";
import * as TaskManager from "expo-task-manager";
import { applyDeviceLocale } from "./device-locale";
import { refresh } from "./sync";
import { refreshActivities } from "./activities";
import { requestOfflineRefresh } from "../offline/refresh-hook";
import { syncDeviceCalendars } from "./device-calendars";

const TASK = "flowplan-refresh";

export function defineBackgroundRefresh() {
  TaskManager.defineTask(TASK, async () => {
    try {
      applyDeviceLocale();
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
    }
  });
}

export async function scheduleBackgroundRefresh(on: boolean) {
  try {
    const registered = await TaskManager.isTaskRegisteredAsync(TASK);
    if (on && !registered) await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 30 });
    if (!on && registered) await BackgroundTask.unregisterTaskAsync(TASK);
  } catch {}
}
