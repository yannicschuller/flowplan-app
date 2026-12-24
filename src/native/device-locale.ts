// The device's language and clock for the app's own texts: the language
// from the system list (pickLocale), and whether times of day read with 24
// or 12 hours (#959) – Android's "Use 24-hour format"
// (DateFormat.is24HourFormat), iOS's "24-Hour Time". Asked again wherever
// the app, a widget or a background task starts, so a changed setting
// shows with the next widget update. With the clock, the person's time
// format as the active profile's instance last said (native/clock.ts,
// flowplan#1276): their "12"/"24" wins over the device.
import { getCalendars, getLocales } from "expo-localization";
import { pickLocale, setClock, setLocale, speaksAmerican, type Locale } from "../i18n";
import { applyPersonClock } from "./clock";

export function applyDeviceLocale(): Locale {
  const languages = getLocales().map((l) => l.languageTag);
  const lang = pickLocale(languages);
  setLocale(lang, speaksAmerican(languages));
  applyDeviceClock();
  return lang;
}

// Only the clock: back in the foreground (switching it does not restart the
// app, unlike a new system language on Android).
export function applyDeviceClock() {
  let uses24: boolean | null = null;
  try {
    uses24 = getCalendars()[0]?.uses24hourClock ?? null;
  } catch {
    // Unknown: the language's own clock.
  }
  setClock(uses24);
  applyPersonClock();
}
