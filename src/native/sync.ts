// Brings widgets, the badge and the running timer up to date with the
// instance: in the app (after changes the page reports, on returning to the
// foreground), in the background (background-task.ts) and for Android's
// widget requests (widget-task.ts).
import { Platform } from "react-native";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { forgetMailWatches, watchedMailUnread } from "./mail-watch";
import { requestWidgetUpdate } from "react-native-android-widget";
import { addTimerStopListener, hideTimer, setTimerStopTexts, setTimerTile, showTimer } from "../../modules/flowplan-native/src";
import { locale, t } from "../i18n";
import { timeoutSignal } from "../server";
import { instanceFetch } from "../custom-headers";
import { store } from "../store";
import { inboxWidget, isSummary, localDay, studyOf, tasksWidget, timerProps, widgetProps, type Summary, type TimerProps } from "../summary";
import { adminLiveWidget, adminStatusWidget, adminStorageWidget, isAdminSummary, nextAdminState, type AdminState } from "../admin";
import { renderAdminLive, renderAdminStatus, renderAdminStorage, renderInbox, renderTasks } from "../widgets/android";
import { parseTheme, widgetAccent, type Accent } from "../widgets/suite";
import { setQuickActions } from "./actions";
import { syncShortcuts } from "../android/shortcuts";
import type * as IosWidgets from "../widgets/ios";
import { clearSuiteAnswers, connection, refreshSuite, timeZone } from "./suite";
import { stopOutcome, tileStart, timerActivityProps, timerNotification, timerTile, type StopOutcome, type TileAction, type TileState, type TimerState } from "../timer-stop";
import { widgetAction, widgetData } from "../widgets/api";
import { http } from "./push";
import { leaveWidgetPush, syncWidgetPush } from "./widget-push";
import { setDevicePush } from "../push-relay";
import { syncSpotlight } from "./spotlight";
import { syncLocalReminders } from "./local-reminders";
import { endLiveActivity, watchLiveActivity, type PushTokenActivity } from "./live-push";
import { watchCopies } from "./wear";

// expo-widgets only on iOS: Android draws its widgets with
// react-native-android-widget, the timer as notification.
// A personal test build may come without the widget extension (app.config.ts).
const withWidgets = (Constants.expoConfig?.extra as { widgets?: boolean } | undefined)?.widgets !== false;
const ios: typeof IosWidgets | null = Platform.OS === "ios" && withWidgets ? require("../widgets/ios") : null;

export type FetchResult = { summary: Summary } | { signedOut: true } | { failed: true };

// GET /api/mobile/summary with this installation's device token.
export async function fetchSummary(server: string | null = store.server(), token: string | null = store.deviceToken()): Promise<FetchResult> {
  if (!server || !token) return { signedOut: true };
  try {
    // The time zone: the study day of flashcards (summary.study).
    const response = await instanceFetch(`${server}/api/mobile/summary?today=${localDay()}&zone=${encodeURIComponent(timeZone())}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: timeoutSignal(15_000),
    });
    if (response.status === 401) return { signedOut: true };
    const data = await response.json().catch(() => null);
    return response.ok && isSummary(data) ? { summary: data } : { failed: true };
  } catch {
    return { failed: true };
  }
}

// GET /api/mobile/admin-summary (administrators only, lib/mobile-admin.ts in
// Flowplan). undefined: not reachable now – the last state stays.
export async function fetchAdminState(server: string | null = store.server(), token: string | null = store.deviceToken()): Promise<AdminState | undefined> {
  if (!server || !token) return null;
  try {
    const response = await instanceFetch(`${server}/api/mobile/admin-summary`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: timeoutSignal(15_000),
    });
    if (response.status === 401) return null;
    if (response.status === 403 || response.status === 404) return { kind: "notAdmin" };
    const data = await response.json().catch(() => null);
    return response.ok && isAdminSummary(data) ? { kind: "data", data } : undefined;
  } catch {
    return undefined;
  }
}

// What the administrators' widgets show after a summary: asked only when
// the summary says the person administers the instance.
// Unreachable or refused while the summary answered: the last numbers stay
// (never "sign in" next to a summary that just answered).
export async function adminStateFor(summary: Summary | null, server: string | null = store.server(), token: string | null = store.deviceToken()): Promise<AdminState> {
  if (!summary) return null;
  if (!summary.admin) return { kind: "notAdmin" };
  return nextAdminState(await fetchAdminState(server, token), store.adminState());
}

// The app leaves the instance: its entry there (device token, push) goes.
export async function leaveInstance(server: string, token: string | null) {
  if (!token) return;
  try {
    await instanceFetch(`${server}/api/mobile/unregister`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      signal: timeoutSignal(8000),
    });
  } catch {}
}

// Another profile became active: this one's instance keeps the phone for its
// widgets but sends it no notifications any more (POST /api/mobile/device
// { push: false }). An instance too old for that – or one whose session
// ended – is left as before: entry, token and answers go, its widgets ask
// to sign in. Not reachable now: told again later (retryPushOff).
export async function quietInstance(profileId: string, server: string, token: string): Promise<"kept" | "left" | "pending"> {
  const { result, widgetPush } = await setDevicePush(server, token, false, http);
  if (store.profiles().active === profileId) return "kept";
  if (result === "ok") {
    store.setPushOffPending(profileId, false);
    // The instance dropped the widgets' push registration (the relay
    // refused it): a new one.
    if (widgetPush === false && store.widgetPushRecord(profileId)) {
      store.setWidgetPushRecord(profileId, null);
      void syncWidgetPush();
    }
    return "kept";
  }
  if (result === "failed") {
    store.setPushOffPending(profileId, true);
    return "pending";
  }
  store.setPushOffPending(profileId, false);
  leaveWidgetPush(profileId);
  // The session ended there: its inboxes are no longer watched either.
  forgetMailWatches(profileId);
  store.forgetInstance(profileId);
  await clearSuiteAnswers(profileId);
  if (result === "missing") await leaveInstance(server, token);
  void refreshSuite({ force: true });
  return "left";
}

// Profiles that are not active and whose instance has not yet heard that
// the phone wants no pushes from it.
export async function retryPushOff() {
  const state = store.profiles();
  for (const profile of state.profiles) {
    if (profile.id === state.active || !store.pushOffPending(profile.id)) continue;
    const token = store.deviceTokenOf(profile.id);
    if (!token) {
      store.setPushOffPending(profile.id, false);
      continue;
    }
    await quietInstance(profile.id, profile.server, token);
  }
}

// Fetches and shows; offline the last summary stays.
// Every registration (each start of the app) renews the device token and
// ends the previous one. A refresh still underway with the previous token
// would otherwise show its 401 as "signed out" – and clear the new token –
// or overwrite what the newer refresh showed: it starts over with the
// current token instead.
export async function refresh(attempt = 0): Promise<FetchResult> {
  // The keychain cannot be read now: not signed out, widgets and badge stay.
  if (!store.profilesRead()) return { failed: true };
  const server = store.server(),
    token = store.deviceToken();
  const renewed = () => attempt < 2 && !!token && (store.server() !== server || store.deviceToken() !== token);
  const result = await fetchSummary(server, token);
  if (renewed()) return refresh(attempt + 1);
  if ("summary" in result) {
    const admin = await adminStateFor(result.summary, server, token);
    if (renewed()) return refresh(attempt + 1);
    await apply(result.summary, admin);
  } else if ("signedOut" in result) {
    // Only one that was refused: another may just not be readable now.
    if (token) store.setDeviceToken(null);
    await apply(null);
  }
  return result;
}

let lastTimer = "";

// Without a summary (signed out) the administrators' widgets are cleared too.
export async function apply(summary: Summary | null, admin: AdminState = null) {
  store.setSummary(summary);
  store.setAdminState(summary ? admin : null);
  await Promise.allSettled([
    updateWidgets(summary, summary ? admin : null),
    updateTimer(summary),
    // Plus the unread mail of inboxes watched on this device (mail-watch.ts).
    Notifications.setBadgeCountAsync((summary?.unread ?? 0) + watchedMailUnread()),
    // The configurable widgets: one batched request (Android) or a reload
    // of the extension (iOS); signed out they ask to sign in.
    refreshSuite(),
    // iOS: pages and open tasks in Spotlight; signed out it is emptied.
    syncSpotlight(summary),
    // Due tasks as the phone's own reminders, where the instance cannot push.
    syncLocalReminders(summary),
    studyActions(summary),
  ]);
}

// "Lernen" among the quick actions (iOS) and app shortcuts (Android) once
// the person has flashcards – and away again without.
let lastStudy: boolean | null = null;
async function studyActions(summary: Summary | null) {
  if (!summary) return;
  const study = !!studyOf(summary);
  if (study === lastStudy) return;
  lastStudy = study;
  if (Platform.OS === "android") await syncShortcuts(true, study);
  else setQuickActions(true, study);
}

// The old widgets' colour (flowplan#1147): the instance's branding from the
// summary's theme, else the workspace's accent; none (an older instance,
// signed out): Flowplan's.
export function legacyAccent(summary: Summary | null): Accent | null {
  const theme = parseTheme(summary?.theme);
  const accent = theme ? widgetAccent("instance", { theme }) : null;
  return accent && accent !== "system" ? accent : null;
}

export async function updateWidgets(summary: Summary | null = store.summary(), admin: AdminState = store.adminState()) {
  const lang = locale();
  const accent = legacyAccent(summary);
  const branded = <T extends object>(props: T) => (accent ? { ...props, accent } : props);
  const tasks = tasksWidget(summary, lang),
    inbox = inboxWidget(summary, lang),
    status = adminStatusWidget(admin, lang),
    live = adminLiveWidget(admin, lang),
    storage = adminStorageWidget(admin, lang);
  if (ios) {
    // Each widget on its own: one that fails does not keep the others
    // empty. widgetProps: no null reaches the App Group (summary.ts).
    try {
      ios.localizeSamples(lang);
    } catch {}
    const updates: [string, { updateSnapshot: (props: never) => void }, object][] = [
      ["tasks", ios.tasksWidget, branded(tasks)],
      ["inbox", ios.inboxWidget, branded(inbox)],
      ["instance", ios.adminStatusWidget, branded(status)],
      ["live", ios.adminLiveWidget, branded(live)],
      ["storage", ios.adminStorageWidget, branded(storage)],
    ];
    for (const [name, widget, props] of updates) {
      try {
        widget.updateSnapshot(widgetProps(props) as never);
      } catch (error) {
        if (__DEV__) console.warn(`Flowplan: ${name} widget not updated`, error);
      }
    }
    return;
  }
  await Promise.allSettled([
    requestWidgetUpdate({ widgetName: "FlowplanTasks", renderWidget: (info) => renderTasks(tasks, info.height, accent) }),
    requestWidgetUpdate({ widgetName: "FlowplanInbox", renderWidget: () => renderInbox(inbox, accent) }),
    requestWidgetUpdate({ widgetName: "FlowplanInstance", renderWidget: (info) => renderAdminStatus(status, info.height, info.width, accent) }),
    requestWidgetUpdate({ widgetName: "FlowplanLive", renderWidget: (info) => renderAdminLive(live, info.height, accent) }),
    requestWidgetUpdate({ widgetName: "FlowplanStorage", renderWidget: () => renderAdminStorage(storage, accent) }),
  ]);
}

// The timer's notification (Android): running with "Stop", while "Stop" is
// asked, or after it did not work (timer-stop.ts).
function drawTimer(props: TimerProps, state: TimerState) {
  showTimer({
    ...timerNotification(props, state, { stop: t("timerStop"), stopping: t("timerStopping"), failed: t("timerStopFailed") }),
    channelId: "timer",
    channelName: t("channelTimer"),
    channelDescription: t("channelTimerText"),
    // On a Wear OS watch too, if the person wants (flowplan#1471, wear.ts).
    bridge: watchCopies(),
  });
}

// The "Timer" tile in Quick Settings (Android, timer-stop.ts timerTile).
function drawTile(props: TimerProps | null, state: TileState) {
  setTimerTile(
    timerTile(props, state, {
      start: t("timerStart"),
      starting: t("timerStarting"),
      stopping: t("timerStopping"),
      startFailed: t("timerStartFailed"),
      stopFailed: t("timerStopFailed"),
      noRecent: t("noRecentTimer"),
    }),
  );
}

// The running timer: Live Activity on iOS, ongoing notification on Android.
export async function updateTimer(summary: Summary | null) {
  const props = timerProps(summary, locale());
  const key = props ? `${props.start}|${props.title}|${props.database}|${watchCopies()}` : "";
  if (Platform.OS === "android") {
    drawTile(props, props ? "running" : "idle");
    if (key === lastTimer) return;
    lastTimer = key;
    if (!props) return hideTimer();
    drawTimer(props, "running");
    return;
  }
  if (!ios) return;
  // What Swift says when "Stop" in the Live Activity did not work
  // (FlowplanTimerStop.swift), in the app's language.
  if (props) setTimerStopTexts({ title: t("timerStopFailedTitle"), body: t("timerStopFailedBody") });
  const live = props ? timerActivityProps(props, t("timerStop")) : null;
  try {
    const running = ios.timerActivity.getInstances();
    if (!live) {
      endLiveActivity("timer");
      await Promise.allSettled(running.map((activity) => activity.end("immediate")));
      lastTimer = "";
      return;
    }
    if (key === lastTimer && running.length) return;
    if (running.length) {
      await running[0].update(live);
      watchLiveActivity("timer", running[0] as PushTokenActivity);
      await Promise.allSettled(running.slice(1).map((activity) => activity.end("immediate")));
    } else {
      // iOS starts Live Activities only while the app is in the foreground;
      // in the background this fails and the next foreground refresh starts it.
      watchLiveActivity("timer", ios.timerActivity.start(live, live.url) as PushTokenActivity);
    }
    lastTimer = key;
  } catch {}
}

// The timer stopped without the app (flowplan#1165): gone at once – also when
// the instance cannot be asked right now, whose last summary would bring it
// back – then everything fresh (widgets, badge, the "Time" widget).
async function timerStopped() {
  const summary = store.summary();
  if (summary?.timer) store.setSummary({ ...summary, timer: null });
  lastTimer = "";
  await refresh();
}

// "Stop" on the timer's notification (Android; widget-task.ts runs it in the
// background, also while the app is closed): asks the instance like the
// "Time" widget's "Stop" (POST /api/mobile/widgets/action, timer.stop, with an
// Idempotency-Key). Not taken – offline, an error, signed out – the timer
// keeps running and the notification stays with "Not stopped" and the button
// to try again; the next refresh shows it as before.
let stopping = false;
export async function stopTimerFromNotification(): Promise<StopOutcome | null> {
  if (stopping) return null;
  stopping = true;
  try {
    const props = timerProps(store.summary(), locale());
    if (props) drawTimer(props, "stopping");
    // Drawn again by the next refresh, whatever happens here.
    lastTimer = "";
    const target = connection();
    const outcome = target ? stopOutcome(await widgetAction(target, "timer.stop")) : "signedOut";
    if (outcome === "stopped") {
      hideTimer();
      await timerStopped();
      return outcome;
    }
    if (__DEV__) console.warn(`Flowplan: timer not stopped from the notification (${outcome})`);
    if (props) drawTimer(props, "failed");
    return outcome;
  } finally {
    stopping = false;
  }
}

// A tap on the "Timer" tile in Quick Settings (Android, flowplan#1467;
// widget-task.ts runs it in the background): "stop" as the notification's
// button, "start" with the most recent timer of the "Time" widget's answer
// (one request, one Idempotency-Key). A timer that already runs (started
// elsewhere) is only drawn; what does not work is said on the tile, which
// the next refresh draws as the instance says.
let toggling = false;
export async function toggleTimerFromTile(action: TileAction) {
  if (toggling) return;
  toggling = true;
  try {
    if (action === "timer.stop") {
      const outcome = await stopTimerFromNotification();
      if (outcome === "stopped") drawTile(null, "idle");
      else if (outcome) drawTile(timerProps(store.summary(), locale()), "stopFailed");
      return;
    }
    const target = connection();
    if (!target) return drawTile(null, "startFailed");
    const answer = await widgetData(target, [{ id: "tile", kind: "time", config: {} }], { today: localDay(), zone: timeZone() });
    const result = answer.ok ? answer.value.get("tile") : undefined;
    const next = result?.ok ? tileStart(result.data) : undefined;
    if (next === undefined) return drawTile(null, "startFailed");
    if (next === null) return drawTile(null, "noRecent");
    if ("start" in next && !(await widgetAction(target, "timer.start", next.start)).ok) return drawTile(null, "startFailed");
    // Running now: the notification, the widgets and the tile from the summary.
    lastTimer = "";
    // The summary did not come (the connection went): the timer runs all the
    // same, so the tile is on and the next tap stops it.
    if ("failed" in (await refresh())) drawTile(timerProps(store.summary(), locale()), "started");
  } finally {
    toggling = false;
  }
}

// iOS: Swift answered "Stop" in the timer's Live Activity (FlowplanTimerStop.swift
// ends it itself): the app follows while it runs.
export function listenToTimerStop() {
  return addTimerStopListener(({ ok }) => {
    if (ok) void timerStopped();
    else void refresh();
  });
}
