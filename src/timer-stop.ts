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
