// Device calendars (src/native/device-calendars.ts), read only: expo-calendar's
// own config plugin (applied by Expo automatically) declares more than the
// app uses – reminders and write-only access on iOS, WRITE_CALENDAR on
// Android. This plugin takes those out again:
//
// - iOS: only NSCalendarsFullAccessUsageDescription (iOS 17+; EventKit lets
//   an app read events only with full access) and NSCalendarsUsageDescription
//   (iOS 16) stay, with the texts of app.config.ts and locales/*.json; the
//   reminder and write-only texts go.
// - Android: READ_CALENDAR is declared in app.config.ts; WRITE_CALENDAR is in
//   its blockedPermissions (removed from the merged manifest).
//
// Listed before "expo-calendar" in app.config.ts: mods run last-added first,
// so this one runs after expo-calendar's and sees its keys.
const { withInfoPlist } = require("expo/config-plugins");

const UNUSED_IOS_KEYS = ["NSRemindersUsageDescription", "NSRemindersFullAccessUsageDescription", "NSCalendarsWriteOnlyAccessUsageDescription"];

function readOnlyCalendars(plist) {
  for (const key of UNUSED_IOS_KEYS) delete plist[key];
  return plist;
}

const withDeviceCalendars = (config) =>
  withInfoPlist(config, (mod) => {
    mod.modResults = readOnlyCalendars(mod.modResults);
    return mod;
  });

module.exports = withDeviceCalendars;
module.exports.readOnlyCalendars = readOnlyCalendars;
module.exports.UNUSED_IOS_KEYS = UNUSED_IOS_KEYS;
