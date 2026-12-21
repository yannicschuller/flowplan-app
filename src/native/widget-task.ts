// Android asks for its widgets in the background (added, every 30 minutes,
// resized). Registered at start-up (index.ts); runs without the app's UI.
import type { WidgetTaskHandlerProps } from "react-native-android-widget";
import { applyDeviceLocale } from "./device-locale";
import { store } from "../store";
import { inboxWidget, tasksWidget } from "../summary";
import { adminLiveWidget, adminStatusWidget, adminStorageWidget } from "../admin";
import { renderAdminLive, renderAdminStatus, renderAdminStorage, renderInbox, renderTasks } from "../widgets/android";
import { kindOfWidget } from "../widgets/suite";
import { adminStateFor, apply, fetchSummary, legacyAccent, stopTimerFromNotification, toggleTimerFromTile } from "./sync";
import { handleSuiteClick, refreshAndroidSuite, suiteRender, widgetRemoved } from "./suite";
import { TIMER_STOP_CLICK, TIMER_TILE_CLICK, tileAction } from "../timer-stop";
import { FOCUS_STOP_CLICK, stopFocusFromNotification } from "./activities";

export async function widgetTaskHandler({ widgetInfo, widgetAction, renderWidget, clickAction, clickActionData }: WidgetTaskHandlerProps) {
  const lang = applyDeviceLocale();
  // "Stop" on the timer's notification (flowplan#1165): sent here by
  // FlowplanNativeModule.kt through one of the widget providers, whichever
  // (widget id -1).
  if (widgetAction === "WIDGET_CLICK" && clickAction === TIMER_STOP_CLICK) return void (await stopTimerFromNotification());
  // "End" on the focus notification (flowplan#1471), the same way – also tapped on a watch.
  if (widgetAction === "WIDGET_CLICK" && clickAction === FOCUS_STOP_CLICK) return stopFocusFromNotification();
  // The "Timer" tile in Quick Settings (flowplan#1467, TimerTileService.kt):
  // start or stop, as the tile asked.
  if (widgetAction === "WIDGET_CLICK" && clickAction === TIMER_TILE_CLICK) {
    const action = tileAction(clickActionData);
    return action ? toggleTimerFromTile(action) : undefined;
  }
  // The configurable widgets (native/suite.ts): their own requests – also
  // "Karten fällig" (FlowplanStudy, #352).
  const kind = kindOfWidget(widgetInfo.widgetName);
  if (kind) {
    if (widgetAction === "WIDGET_DELETED") return widgetRemoved(widgetInfo.widgetId);
    if (widgetAction === "WIDGET_CLICK") return clickAction ? handleSuiteClick(clickAction, clickActionData ?? {}) : undefined;
    // Drawn at once from what is known, then fresh for the regular update.
    renderWidget(suiteRender(kind, widgetInfo.widgetId, widgetInfo));
    if (widgetAction === "WIDGET_UPDATE" || widgetAction === "WIDGET_ADDED") await refreshAndroidSuite({ fetch: true });
    return;
  }
  if (widgetAction === "WIDGET_DELETED" || widgetAction === "WIDGET_CLICK") return;
  let summary = store.summary(),
    admin = store.adminState();
  // Fresh data for the regular update; added and resized widgets show at once.
  if (widgetAction === "WIDGET_UPDATE") {
    const result = await fetchSummary();
    if ("summary" in result) {
      summary = result.summary;
      admin = await adminStateFor(summary);
    }
    if ("signedOut" in result) {
      summary = null;
      admin = null;
    }
    if (!("failed" in result)) await apply(summary, admin);
  }
  const name = widgetInfo.widgetName;
  // The old widgets in the suite's look, in the instance's colour.
  const accent = legacyAccent(summary);
  renderWidget(
    name === "FlowplanInbox"
      ? renderInbox(inboxWidget(summary, lang), accent)
      : name === "FlowplanInstance"
        ? renderAdminStatus(adminStatusWidget(admin, lang), widgetInfo.height, widgetInfo.width, accent)
        : name === "FlowplanLive"
          ? renderAdminLive(adminLiveWidget(admin, lang), widgetInfo.height, accent)
          : name === "FlowplanStorage"
            ? renderAdminStorage(adminStorageWidget(admin, lang), accent)
            : renderTasks(tasksWidget(summary, lang), widgetInfo.height, accent),
  );
}
