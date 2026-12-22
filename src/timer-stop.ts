// "Stop" on the running timer without opening the app (flowplan#1165): the
// button of the ongoing notification (Android) and of the Live Activity
// (iOS). Pure functions – src/native/sync.ts shows the states and asks the
// instance, modules/flowplan-native draws the button and hands the tap on.
//
// - Android: the button sends the tap to the app's widget task, the same
//   background JavaScript that runs a widget's "Stop" (react-native-android-
//   widget's WorkManager task, src/native/widget-task.ts); it asks the
//   instance with POST /api/mobile/widgets/action { action: "timer.stop" }
//   and an Idempotency-Key, like the "Time" widget.
// - iOS: the button is the Live Activity's own App Intent (expo-widgets'
//   LiveActivityIntent, which iOS runs in the app's process); Swift answers
//   it at once with the widgets' session (FlowplanTimerStop.swift, the same
//   request as the widget's and the control's stop), even when the app's
//   JavaScript is not running.
//
// What the instance does not take (offline, an error, signed out) leaves the
// timer running and says so: Android keeps the notification with "Not
// stopped" and the button to try again; iOS keeps the Live Activity and
// sends a notification that opens the timer's page.
import type { ApiResult } from "./widgets/api";
import type { TimerProps } from "./summary";

// The notification button's click action (FlowplanNativeModule.kt sends it to
// the widget task as WIDGET_CLICK). Must stay the same on both sides.
export const TIMER_STOP_CLICK = "FLOWPLAN_TIMER_STOP";

export type StopOutcome = "stopped" | "signedOut" | "failed";

// The instance answers "timer.stop" with ok also when no timer ran any more
// (stopped elsewhere in the meantime): the notification goes either way.
export function stopOutcome(result: ApiResult<unknown>): StopOutcome {
  if (result.ok) return "stopped";
  return "signedOut" in result ? "signedOut" : "failed";
}

export type TimerState = "running" | "stopping" | "failed";
export type TimerTexts = { stop: string; stopping: string; failed: string };

// What the ongoing notification shows (Android): the label under the title
// says what happens, the button is there while stopping is possible.
export function timerNotification(props: TimerProps, state: TimerState, texts: TimerTexts) {
  return {
    title: props.title,
    text: props.database,
    label: state === "stopping" ? texts.stopping : state === "failed" ? texts.failed : props.label,
    start: props.start,
    url: props.url,
    // Empty: no button (while the instance is asked).
    stopLabel: state === "stopping" ? "" : texts.stop,
  };
}

// The Live Activity's props (iOS): the button's text is the app's own – an
// instance's push leaves it out (lib/live-activity-push.ts in Flowplan sends
// only what timerProps has), and the view then shows the button's icon only.
export function timerActivityProps(props: TimerProps, stop: string): TimerProps {
  return stop ? { ...props, stopLabel: stop } : props;
}

// ---- The "Timer" tile in Quick Settings (Android, flowplan#1467) ----
//
// TimerTileService.kt (modules/flowplan-native) shows what the app last knew
// and sends a tap to the widget task with the action it asks for – stop while
// a timer runs, else start – like the iPhone's Control Center control
// (FPToggleTimerIntent): "start" starts the most recent timer of the "Time"
// widget's answer. Each tap is one request with its own Idempotency-Key; the
// instance answers "timer.stop" with ok also when no timer ran any more, and
// a "start" while a timer already runs (started elsewhere) only draws it.

// The tap's click action (TimerTile.CLICK in TimerTileService.kt).
export const TIMER_TILE_CLICK = "FLOWPLAN_TIMER_TILE";

export type TileAction = "timer.start" | "timer.stop";
export type TileState = "running" | "started" | "idle" | "startFailed" | "stopFailed" | "noRecent";
export type TileTexts = { start: string; starting: string; stopping: string; startFailed: string; stopFailed: string; noRecent: string };

// The action a tap asked for (clickActionData.action); anything else: none.
export function tileAction(data: Record<string, unknown> | null | undefined): TileAction | null {
  const action = data?.action;
  return action === "timer.start" || action === "timer.stop" ? action : null;
}

// What the tile shows: on with the timer's title while one runs, off with
// "Start timer", or what went wrong with the last tap. "started": it runs, the
// summary with its title is still to come.
export function timerTile(props: TimerProps | null, state: TileState, texts: TileTexts) {
  const active = state === "stopFailed" || state === "started" ? true : state === "startFailed" || state === "noRecent" ? false : !!props;
  const subtitle =
    state === "startFailed"
      ? texts.startFailed
      : state === "stopFailed"
        ? texts.stopFailed
        : state === "noRecent"
          ? texts.noRecent
          : props
            ? props.title
            : state === "started"
              ? ""
              : texts.start;
  return { active, subtitle: subtitle.slice(0, 80), starting: texts.starting, stopping: texts.stopping };
}

export type TimerTarget = { pageId: string; rowId: string; fieldId: string };

// From the "Time" widget's answer (kind "time"): whether a timer runs, and
// the most recent one to start (the same pick as the iPhone's control).
export function tileStart(data: Record<string, unknown> | null | undefined): { running: true } | { start: TimerTarget } | null {
  if (!data) return null;
  const timer = data.timer as Record<string, unknown> | null | undefined;
  if (timer && typeof timer === "object" && typeof timer.start === "number") return { running: true };
  const recent = Array.isArray(data.recent) ? (data.recent[0] as Record<string, unknown> | undefined) : undefined;
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  if (!recent || !text(recent.pageId) || !text(recent.rowId) || !text(recent.fieldId)) return null;
  return { start: { pageId: text(recent.pageId), rowId: text(recent.rowId), fieldId: text(recent.fieldId) } };
}
