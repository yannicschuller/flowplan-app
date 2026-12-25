// The app settings as a short start page with a page for each area
// (flowplan#1756; screens/Settings.tsx): which rows the start page has under
// which conditions, the state each one shows at its right, and what "back"
// does. The app lock is no page: its switch is in the start page itself.
import { formatAge, type CopyInfo } from "./offline-offer";
import { pluralForm, t, type Locale, type TextKey } from "./i18n";

export type SettingsPage = "notifications" | "calendars" | "widgets" | "offline" | "updates" | "advanced";
export type SettingsRow = { page: SettingsPage; title: TextKey; value: string };

export type SettingsFacts = {
  platform: string;
  signedIn: boolean;
  // There is an active profile.
  hasProfile: boolean;
  pushAvailable: boolean;
  // null: not read yet.
  pushGranted: boolean | null;
  // The phone's calendars synced for the active profile.
  calendars: number;
  // An Apple Watch can be connected (iPhone); one holds a profile.
  watchSupported: boolean;
  watchConnected: boolean;
  // The active profile's offline copy; null or undefined: not known.
  copy: CopyInfo | null | undefined;
};

// The rows before the app lock's switch, and the rare ones after it.
export function settingsRows(facts: SettingsFacts, now: number, locale: Locale): { main: SettingsRow[]; more: SettingsRow[] } {
  const { platform, signedIn, hasProfile } = facts;
  const ios = platform === "ios";
  // As the Apple Watch section on the page: only where one can be connected.
  const watch = ios && signedIn && facts.watchSupported;
  const main: SettingsRow[] = [{ page: "notifications", title: "notifications", value: pushValue(facts, locale) }];
  if (signedIn && hasProfile) main.push({ page: "calendars", title: "settingsCalendars", value: calendarsValue(facts.calendars, locale) });
  main.push(
    {
      page: "widgets",
      title: watch ? "widgetsWatchTitle" : ios ? "widgetsTitle" : "widgetsWearTitle",
      value: watch && facts.watchConnected ? t("watchIsConnected", {}, locale) : "",
    },
    { page: "offline", title: "offlineCopyTitle", value: copyValue(facts.copy, now, locale) },
  );
  const more: SettingsRow[] = [];
  if (ios) more.push({ page: "updates", title: "updatesRatingTitle", value: "" });
  if (hasProfile) more.push({ page: "advanced", title: "advanced", value: "" });
  return { main, more };
}

// "On" only when notifications really arrive: signed in to an instance that
// sends them, and allowed. Where they cannot, the page says why.
export function pushValue({ signedIn, pushAvailable, pushGranted }: Pick<SettingsFacts, "signedIn" | "pushAvailable" | "pushGranted">, locale: Locale) {
  if (!signedIn || !pushAvailable || pushGranted === null) return "";
  return t(pushGranted ? "stateOn" : "stateOff", {}, locale);
}

function calendarsValue(count: number, locale: Locale) {
  return count ? t(`calendarCount${pluralForm(count, locale)}`, { count }, locale) : t("stateOff", {}, locale);
}

// The copy's age; nothing while it is not known or not complete (the page
// tells).
function copyValue(copy: CopyInfo | null | undefined, now: number, locale: Locale) {
  if (!copy) return "";
  if (!copy.enabled) return t("stateOff", {}, locale);
  return copy.lastRefresh ? formatAge(copy.lastRefresh, now, locale) : "";
}

// What the sheet's own "close" request does: on Android it is the back
// button and gesture, which leave a page first; on iOS the swipe down, which
// has already taken the sheet with it.
export function closeRequest(platform: string, page: SettingsPage | null): "start" | "close" {
  return platform === "android" && page ? "start" : "close";
}
