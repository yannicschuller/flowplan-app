// The whole native configuration of the app: `expo prebuild` generates the
// Xcode and Gradle projects from it (ios/ and android/ are not kept in the
// repository). See README → How it works.
import type { ExpoConfig } from "expo/config";
import { existsSync, readFileSync } from "node:fs";
import { buildNumber } from "./src/version";
import { appLinkHosts, APP_LINK_PATHS } from "./src/app-link-hosts";

// The native texts of the widgets, controls and App Shortcuts (German,
// English, Spanish, French, Hindi, Polish, European and Brazilian Portuguese, Russian,
// Simplified and Traditional Chinese): Localizable.strings of the app and the
// widget extension.
type Lang = "de" | "en" | "es" | "fr" | "hi" | "pl" | "pt" | "pt-BR" | "ru" | "zh" | "zh-Hant";
const nativeStrings = require("./plugins/widget-suite/strings") as {
  strings: Record<string, Record<Lang, string>>;
  gallery: Record<string, { label: string[]; description: string[] }>;
  localizable: (table: Record<string, Record<Lang, string>>, lang: string) => Record<string, string>;
  galleryStrings: (lang: string) => Record<string, string>;
};
// Siri, Shortcuts, Focus filter and the controls of plugins/intents.
const intentStrings = require("./plugins/intents/strings") as { localizable: (lang: string) => Record<string, string> };
// The push relay's placeholder (PROTOCOL.md §6.8 of flowplan-push): iOS
// shows it from the app's Localizable.strings when the Notification Service
// Extension cannot replace it (the extension says the same).
const PUSH_PLACEHOLDER = {
  de: { FP_PUSH_TITLE: "Flowplan", FP_PUSH_BODY: "Neue Mitteilung" },
  en: { FP_PUSH_TITLE: "Flowplan", FP_PUSH_BODY: "New notification" },
  es: { FP_PUSH_TITLE: "Flowplan", FP_PUSH_BODY: "Nueva notificación" },
  fr: { FP_PUSH_TITLE: "Flowplan", FP_PUSH_BODY: "Nouvelle notification" },
  hi: { FP_PUSH_TITLE: "Flowplan", FP_PUSH_BODY: "नई सूचना" },
  pl: { FP_PUSH_TITLE: "Flowplan", FP_PUSH_BODY: "Nowe powiadomienie" },
  pt: { FP_PUSH_TITLE: "Flowplan", FP_PUSH_BODY: "Nova notificação" },
  "pt-BR": { FP_PUSH_TITLE: "Flowplan", FP_PUSH_BODY: "Nova notificação" },
  ru: { FP_PUSH_TITLE: "Flowplan", FP_PUSH_BODY: "Новое уведомление" },
  zh: { FP_PUSH_TITLE: "Flowplan", FP_PUSH_BODY: "新通知" },
  "zh-Hant": { FP_PUSH_TITLE: "Flowplan", FP_PUSH_BODY: "新通知" },
} as const;
// The calendar permission's text (English; translations in locales/*.json).
const DEVICE_CALENDARS_TEXT = "Flowplan reads the calendars you choose and brings their events into your workspace. It never changes anything in your calendars.";
const locale = (lang: Lang) => {
  const json = JSON.parse(readFileSync(`./locales/${lang}.json`, "utf8")) as { ios: Record<string, string>; android: Record<string, string> };
  return {
    ...json,
    ios: {
      ...json.ios,
      "Localizable.strings": { ...nativeStrings.localizable(nativeStrings.strings, lang), ...intentStrings.localizable(lang), ...PUSH_PLACEHOLDER[lang] },
    },
    // The widget gallery (labels and descriptions) in the person's language.
    android: { ...json.android, ...nativeStrings.galleryStrings(lang) },
  };
};
// The configurable widgets on Android: their first size (cells) and the
// smallest they can be made (dp; plugins/with-android-widget-sizes.js) –
// lists down to one row, numbers down to a small square.
const SUITE_ANDROID: [string, [number, number], [number, number]][] = [
  ["FlowplanCapture", [4, 1], [110, 50]],
  ["FlowplanTaskList", [4, 2], [180, 110]],
  ["FlowplanAgenda", [4, 2], [180, 110]],
  ["FlowplanPinned", [4, 2], [180, 110]],
  ["FlowplanCounter", [2, 2], [110, 110]],
  ["FlowplanJournal", [4, 2], [180, 110]],
  ["FlowplanTime", [4, 2], [110, 110]],
  ["FlowplanMentions", [4, 2], [180, 110]],
  ["FlowplanForms", [2, 2], [110, 110]],
  // "Karten fällig" (#352): settings since it lets you choose the decks.
  ["FlowplanStudy", [2, 2], [110, 110]],
  // Old ones, hidden from the picker (HIDDEN_ANDROID below): next
  // appointment (now the small "Today"), continue reading (now "Pages").
  // Widgets 2026.
  ["FlowplanNextEvent", [4, 2], [110, 110]],
  ["FlowplanReading", [4, 2], [180, 110]],
  ["FlowplanMetric", [2, 2], [110, 110]],
  ["FlowplanDeadline", [2, 2], [110, 110]],
  // "My day" (medium and large, as on iOS): appointments, tasks and habits
  // need the width of a medium widget.
  ["FlowplanMyDay", [4, 2], [250, 110]],
  // flowplan#1147: the inbox and – for administrators – the instance's state.
  ["FlowplanInboxList", [4, 2], [180, 110]],
  ["FlowplanAdminStatus", [2, 2], [110, 110]],
  // flowplan#1158: the administrators' cockpit (small: the traffic light),
  // unread chats, the next call, on this day (medium and large: a title and
  // its excerpt need the width) and today's progress.
  ["FlowplanCockpit", [2, 2], [110, 110]],
  ["FlowplanChat", [4, 2], [180, 110]],
  ["FlowplanCall", [2, 2], [110, 110]],
  ["FlowplanOnThisDay", [4, 2], [250, 110]],
  ["FlowplanProgress", [2, 2], [110, 110]],
];
// Merged into others or given up (src/widgets/suite.ts): no longer in the
// picker, the ones on home screens keep working.
const HIDDEN_ANDROID = new Set(["FlowplanCounter", "FlowplanReading", "FlowplanNextEvent", "FlowplanMentions", "FlowplanForms"]);
// Android widgets: name, label and description from the gallery table.
const androidWidget = (name: string, size: Record<string, unknown>) => ({
  name,
  label: `@string/widget_label_${name.toLowerCase()}`,
  description: nativeStrings.gallery[name].description[1],
  updatePeriodMillis: 1800000,
  ...size,
});

const { version } = require("./package.json") as { version: string };
const build = buildNumber(version, process.env.FLOWPLAN_BUILD);
const BUNDLE_ID = "app.flowplan.mobile";
// Android outside the stores: the app looks for a newer APK on the website
// and installs it itself (src/android-update.ts); FLOWPLAN_ANDROID_UPDATES=0
// for a store build, which leaves updates to the store and has no right to
// install packages.
const ANDROID_UPDATES = process.env.FLOWPLAN_ANDROID_UPDATES !== "0";
// A test build for your own iPhone with a free Apple ID (Xcode "Personal
// Team", README → Testing on your iPhone): FLOWPLAN_PERSONAL=1. Apple gives
// free accounts no push, so the build leaves it out, uses a bundle ID of its
// own and – unless FLOWPLAN_WIDGETS=1 – no widgets (they need an App Group).
const PERSONAL = process.env.FLOWPLAN_PERSONAL === "1";
const WIDGETS = !PERSONAL || process.env.FLOWPLAN_WIDGETS === "1";
const IOS_BUNDLE_ID = process.env.FLOWPLAN_BUNDLE_ID || (PERSONAL ? `${BUNDLE_ID}.personal` : BUNDLE_ID);
const APP_GROUP = `group.${IOS_BUNDLE_ID}`;
// iOS screen sharing in calls (flowplan#955): the ReplayKit broadcast
// extension (plugins/with-broadcast.js) – a target and App ID of its own,
// in the App Group like the others. Not in personal builds (no App Group
// of their own); FLOWPLAN_IOS_BROADCAST=0 leaves it out.
const BROADCAST = WIDGETS && !PERSONAL && process.env.FLOWPLAN_IOS_BROADCAST !== "0";
// The Apple Watch app (flowplan#1471, plugins/with-watch.js): a watchOS
// target with its complications, App IDs of their own, embedded in the
// iPhone app. Not in personal builds (no App Group, no HealthKit with a free
// account); FLOWPLAN_WATCH=0 leaves it out.
const WATCH = WIDGETS && !PERSONAL && process.env.FLOWPLAN_WATCH !== "0";
const BACKGROUND = { light: "#fcfbf8", dark: "#16151b" };
const BRAND = "#4146e6";
// Android push needs a Firebase project (README → Push notifications); the
// release workflow writes the file from a secret.
const googleServices = process.env.GOOGLE_SERVICES_JSON || "./google-services.json";
// The push relay every instance sends through (README → Push notifications):
// push.flowplan.org unless the build names another (PUSH_RELAY_URL, an
// origin over HTTPS).
// The app checks it again (src/push-relay.ts → relayOrigin).
const PUSH_RELAY = (() => {
  const value = (process.env.PUSH_RELAY_URL || "https://push.flowplan.org").trim();
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]", "10.0.2.2"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && local)) || url.username || url.password || url.search || url.hash || url.pathname !== "/")
    throw new Error(`PUSH_RELAY_URL must be an https origin: ${value}`);
  return url.origin;
})();
// Universal Links / App Links (flowplan#972, src/app-link-hosts.js): links
// to pages of these instances open straight in the app.
const APP_LINK_HOSTS = appLinkHosts(process.env.FLOWPLAN_APP_LINK_HOSTS, PERSONAL);
// The APNs environment the build is signed for (expo-notifications' mode
// below); the app reads the provisioning profile first (modules/flowplan-push).
const APS_ENVIRONMENT = process.env.APS_ENVIRONMENT === "development" ? "development" : "production";

const config: ExpoConfig = {
  name: PERSONAL ? "Flowplan Test" : "Flowplan",
  slug: "flowplan",
  owner: process.env.EXPO_OWNER || undefined,
  version,
  scheme: "flowplan",
  orientation: "default",
  userInterfaceStyle: "automatic",
  icon: "./assets/icon.png",
  backgroundColor: BACKGROUND.light,
  primaryColor: BRAND,
  // Simplified Chinese as zh-Hans: iOS zh-Hans.lproj, Android
  // values-b+zh+Hans – used for zh-CN, zh-SG and zh-Hans. Traditional Chinese
  // (Taiwan's usage) as zh-Hant: iOS zh-Hant.lproj, Android values-b+zh+Hant –
  // used for zh-TW, zh-HK, zh-MO and zh-Hant, like the app's own texts
  // (src/i18n.ts → pickLocale). European Portuguese as
  // pt-PT: iOS pt-PT.lproj, Android values-b+pt+PT; Brazilian Portuguese as
  // pt-BR: pt-BR.lproj, values-b+pt+BR. Android gives the other regions
  // (pt-AO, pt-MZ …) the European texts, their parent locale, as pickLocale does.
  // Spanish as plain es (es.lproj, values-es): one neutral Spanish for Spain
  // and Latin America (es-ES, es-419, es-MX, es-AR …). Hindi as plain hi
  // (hi.lproj, values-hi), so hi-IN gets it too.
  locales: {
    de: locale("de"),
    en: locale("en"),
    es: locale("es"),
    fr: locale("fr"),
    hi: locale("hi"),
    pl: locale("pl"),
    "pt-PT": locale("pt"),
    "pt-BR": locale("pt-BR"),
    ru: locale("ru"),
    "zh-Hans": locale("zh"),
    "zh-Hant": locale("zh-Hant"),
  },
  ios: {
    bundleIdentifier: IOS_BUNDLE_ID,
    buildNumber: String(build),
    supportsTablet: true,
    appleTeamId: process.env.IOS_TEAM_ID || undefined,
    config: { usesNonExemptEncryption: false },
    infoPlist: {
      CFBundleAllowMixedLocalizations: true,
      CFBundleLocalizations: ["de", "en", "es", "fr", "hi", "pl", "pt-PT", "pt-BR", "ru", "zh-Hans", "zh-Hant"],
      // The web app records audio (voice notes: getUserMedia({ audio })) and
      // takes files with <input type=file accept="image/*"> (pages,
      // whiteboard), for which the web view offers "Take Photo or Video";
      // the app's own capture screen (widgets, Siri) records voice memos
      // (expo-audio) and takes photos (expo-image-picker, which on Android
      // brings the CAMERA permission); the document scanner (VisionKit,
      // modules/flowplan-capture) uses the camera too. That is the camera and microphone use
      // these texts describe (also in locales/*.json). Photos are chosen with
      // the system picker, which needs no photo library permission – but the
      // picker library references the photo library API, so App Store
      // Connect requires its purpose string anyway (ITMS-90683).
      NSCameraUsageDescription: "Flowplan uses the camera when you take a photo for a page or a whiteboard, scan a document or turn on your video in a call.",
      NSMicrophoneUsageDescription: "Flowplan uses the microphone when you record a voice note or a video for a page, or speak in a call.",
      NSPhotoLibraryUsageDescription: "Flowplan opens your photos when you choose pictures to add to a page.",
      NSPhotoLibraryAddUsageDescription: "Flowplan saves images to your photos when you ask it to.",
      NSFaceIDUsageDescription: "Flowplan uses Face ID to unlock the app when the app lock is on, and to confirm approvals of workflows.",
      // Voice notes, live captions and the own microphone of meeting
      // recordings become text on the phone itself (modules/flowplan-speech,
      // on-device only; src/speech-bridge.ts).
      NSSpeechRecognitionUsageDescription: "Flowplan turns your voice notes, and what you say in calls and meeting recordings, into text on this device.",
      // An instance in the local network (#62): iOS asks before the app
      // reaches it (local network privacy), over HTTPS or HTTP.
      NSLocalNetworkUsageDescription: "Flowplan connects to your Flowplan instance when it runs in your local network.",
      // Device calendars (src/native/device-calendars.ts): the chosen
      // calendars' events go to the instance, read only. iOS 17+ asks for
      // full access (the only access that can read events), iOS 16 for
      // calendars; plugins/with-device-calendars.js drops the reminder and
      // write-only texts expo-calendar's plugin adds.
      NSCalendarsFullAccessUsageDescription: DEVICE_CALENDARS_TEXT,
      NSCalendarsUsageDescription: DEVICE_CALENDARS_TEXT,
      // Plain HTTP only in the local network (src/server.ts → plainHttpAllowed):
      // App Transport Security lets IP addresses, names without a dot and
      // .local names through, nothing else (no NSAllowsArbitraryLoads).
      // Fully qualified names like nas.lan or nas.home.arpa stay HTTPS-only
      // on iOS – ATS has no exception for a whole suffix (an exception
      // domain names one domain and its subdomains, not a top-level domain
      // like "lan"), so the app refuses them with a clear message.
      NSAppTransportSecurity: { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: true },
      // The app's <StatusBar> decides (App.tsx, ui.tsx SheetBody, Shell.tsx):
      // with "true" iOS ignores it, and turns the clock white over a sheet.
      UIViewControllerBasedStatusBarAppearance: false,
    },
    privacyManifests: {
      NSPrivacyTracking: false,
      NSPrivacyTrackingDomains: [],
      NSPrivacyCollectedDataTypes: [],
      NSPrivacyAccessedAPITypes: [
        { NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryUserDefaults", NSPrivacyAccessedAPITypeReasons: ["CA92.1", "1C8F.1"] },
      ],
    },
    // aps-environment set here: expo-widgets (Live Activity push tokens)
    // would otherwise write "development" before expo-notifications' mode.
    // Universal Links (flowplan#972): needs the Associated Domains capability
    // on the App ID, and the instance's apple-app-site-association.
    ...(APP_LINK_HOSTS.length ? { associatedDomains: APP_LINK_HOSTS.map((host) => `applinks:${host}`) } : {}),
    entitlements: {
      ...(WIDGETS ? { "com.apple.security.application-groups": [APP_GROUP] } : {}),
      ...(!PERSONAL ? { "aps-environment": APS_ENVIRONMENT } : {}),
    },
  },
  android: {
    package: BUNDLE_ID,
    versionCode: build,
    allowBackup: false,
    adaptiveIcon: {
      foregroundImage: "./assets/adaptive-foreground.png",
      backgroundImage: "./assets/adaptive-background.png",
      monochromeImage: "./assets/adaptive-monochrome.png",
      backgroundColor: BRAND,
    },
    ...(existsSync(googleServices) ? { googleServicesFile: googleServices } : {}),
    permissions: [
      "android.permission.RECORD_AUDIO",
      "android.permission.MODIFY_AUDIO_SETTINGS",
      "android.permission.POST_NOTIFICATIONS",
      "android.permission.POST_PROMOTED_NOTIFICATIONS",
      "android.permission.USE_BIOMETRIC",
      "android.permission.VIBRATE",
      // Device calendars, read only (src/native/device-calendars.ts).
      "android.permission.READ_CALENDAR",
      // Hands the downloaded update to Android's installer (modules/flowplan-native AppUpdates.kt).
      ...(ANDROID_UPDATES ? ["android.permission.REQUEST_INSTALL_PACKAGES"] : []),
    ],
    blockedPermissions: [
      "android.permission.READ_EXTERNAL_STORAGE",
      "android.permission.WRITE_EXTERNAL_STORAGE",
      "android.permission.SYSTEM_ALERT_WINDOW",
      // expo-calendar's plugin declares it; the app never writes to a calendar.
      "android.permission.WRITE_CALENDAR",
      ...(ANDROID_UPDATES ? [] : ["android.permission.REQUEST_INSTALL_PACKAGES"]),
    ],
    intentFilters: [
      // "Teilen" from other apps: text and links (the capture screen; before
      // signing in the instance's share target).
      {
        action: "SEND",
        category: ["DEFAULT"],
        data: [{ mimeType: "text/plain" }],
      },
      // Photos and PDFs, one or several: the app's capture screen
      // (src/screens/ShareCapture.tsx, modules/flowplan-android).
      {
        action: "SEND",
        category: ["DEFAULT"],
        data: [{ mimeType: "image/*" }, { mimeType: "application/pdf" }],
      },
      {
        action: "SEND_MULTIPLE",
        category: ["DEFAULT"],
        data: [{ mimeType: "image/*" }, { mimeType: "application/pdf" }],
      },
      // Verified App Links (flowplan#972): pages of these instances open in
      // the app; Android checks the instance's assetlinks.json (the release
      // key's SHA-256) when the app is installed – also outside the Play
      // Store. The workspace path only (src/app-link-hosts.js).
      ...(APP_LINK_HOSTS.length
        ? [
            {
              action: "VIEW",
              autoVerify: true,
              category: ["BROWSABLE", "DEFAULT"],
              data: APP_LINK_HOSTS.flatMap((host) => APP_LINK_PATHS.map((path) => ({ scheme: "https", host, path }))),
            },
          ]
        : []),
    ],
    predictiveBackGestureEnabled: true,
  },
  plugins: [
    // Device calendars, read only: before expo-calendar (mods run
    // last-added first), so it takes out what expo-calendar adds.
    "./plugins/with-device-calendars",
    ["expo-calendar", { calendarPermission: DEVICE_CALENDARS_TEXT }],
    [
      "expo-build-properties",
      {
        ios: { deploymentTarget: "16.4" },
        // Plain HTTP (cleartext) is allowed for the app as a whole – a
        // network security config cannot name address ranges; the app
        // itself only accepts it for instances in the local network
        // (src/server.ts → plainHttpAllowed, #62), and the web view keeps
        // mixed content out of HTTPS pages.
        android: { minSdkVersion: 26, usesCleartextTraffic: true },
      },
    ],
    [
      "expo-splash-screen",
      {
        image: "./assets/splash-logo.png",
        imageWidth: 112,
        resizeMode: "contain",
        backgroundColor: BACKGROUND.light,
        dark: { image: "./assets/splash-logo.png", backgroundColor: BACKGROUND.dark },
      },
    ],
    [
      "expo-notifications",
      {
        icon: "./assets/notification-icon.png",
        color: BRAND,
        defaultChannel: "inbox",
        mode: APS_ENVIRONMENT,
        enableRemoteNotifications: !PERSONAL,
        enableBackgroundRemoteNotifications: !PERSONAL,
      },
    ],
    [
      "expo-local-authentication",
      { faceIDPermission: "Flowplan uses Face ID to unlock the app when the app lock is on, and to confirm approvals of workflows." },
    ],
    "expo-background-task",
    "expo-secure-store",
    "expo-web-browser",
    "expo-localization",
    "expo-quick-actions",
    // The capture screen: voice memos (recording goes on with the screen
    // locked, shown as Live Activity / ongoing notification) and photos.
    [
      "expo-audio",
      {
        microphonePermission: "Flowplan uses the microphone when you record a voice note or a video for a page, or speak in a call.",
        enableBackgroundRecording: true,
        enableBackgroundPlayback: false,
      },
    ],
    [
      "expo-image-picker",
      {
        photosPermission: "Flowplan opens your photos when you choose pictures to add to a page.",
        cameraPermission: "Flowplan uses the camera when you take a photo for a page or a whiteboard, scan a document or turn on your video in a call.",
        microphonePermission: "Flowplan uses the microphone when you record a voice note or a video for a page, or speak in a call.",
      },
    ],
    // iOS: the configurable widgets, controls and App Shortcuts in Swift,
    // added to expo-widgets' extension and the app. Before expo-widgets:
    // mods run last-added first (plugins/with-widget-suite.js).
    // iOS: Siri and Shortcuts, the Focus filter and two more controls, on
    // top of the suite (plugins/with-intents.js) – listed before it, so it
    // runs after it.
    // iOS: the Apple Watch app and its complications (plugins/with-watch.js) –
    // listed first of these, so it runs after the widget suite linked
    // AppIntents.framework.
    WATCH && ["./plugins/with-watch", { appGroup: APP_GROUP, bundleIdentifier: `${IOS_BUNDLE_ID}.watchkitapp` }],
    WIDGETS && "./plugins/with-intents",
    WIDGETS && ["./plugins/with-widget-suite", { apsEnvironment: PERSONAL ? null : APS_ENVIRONMENT }],
    // iOS: the share extension (links, text, images and PDFs from other apps
    // into the inbox, a page or a database), in the App Group like the
    // widgets, whose session it reads (plugins/with-capture.js).
    WIDGETS && ["./plugins/with-capture", { appGroup: APP_GROUP, bundleIdentifier: `${IOS_BUNDLE_ID}.share`, deploymentTarget: "17.0" }],
    // iOS: the Notification Service Extension that decrypts the push relay's
    // notifications on the device (plugins/with-notification-service.js), in
    // the App Group, whose keychain holds the keys. Not in personal builds
    // (no push).
    !PERSONAL && ["./plugins/with-notification-service", { appGroup: APP_GROUP, bundleIdentifier: `${IOS_BUNDLE_ID}.notifications` }],
    // iOS: screen sharing in calls – the broadcast upload extension
    // (plugins/with-broadcast.js), in the App Group.
    BROADCAST && ["./plugins/with-broadcast", { appGroup: APP_GROUP, bundleIdentifier: `${IOS_BUNDLE_ID}.broadcast`, deploymentTarget: "17.0" }],
    // iOS: home screen and lock screen widgets, and the running timer as Live
    // Activity (lock screen, Dynamic Island) – written with Expo UI (SwiftUI).
    // The extension also gets push (aps-environment) for WidgetKit pushes
    // (iOS 26) – plugins/with-widget-suite.js, which also needs its App ID's
    // Push Notifications capability (fastlane iOS setup).
    WIDGETS && [
      "expo-widgets",
      {
        bundleIdentifier: `${IOS_BUNDLE_ID}.widgets`,
        groupIdentifier: APP_GROUP,
        // Live Activities get a push token (registered with the push relay,
        // src/native/live-push.ts); not in personal builds.
        enablePushNotifications: !PERSONAL,
        widgets: [
          {
            name: "FlowplanTasks",
            displayName: nativeStrings.gallery.FlowplanTasks.label[1],
            description: nativeStrings.gallery.FlowplanTasks.description[1],
            ios: {
              // systemExtraLarge: the iPad's widest widget.
              supportedFamilies: ["systemSmall", "systemMedium", "systemLarge", "systemExtraLarge", "accessoryRectangular", "accessoryInline"],
              // Built into the extension: the widget has its layout and the
              // gallery its sample before the app has ever run.
              initialLayout: "./src/widgets/ios.tsx",
              // Settings (iOS 17): what else besides the tasks due.
              configuration: {
                title: "Flowplan",
                parameters: {
                  show: { title: "Show", type: "enum", values: [{ name: "Tasks and inbox", value: "all" }, { name: "Tasks only", value: "tasks" }], default: "all" },
                  timer: { title: "Running timer", type: "boolean", default: true },
                },
              },
            },
            android: null,
          },
          {
            name: "FlowplanInbox",
            displayName: nativeStrings.gallery.FlowplanInbox.label[1],
            description: nativeStrings.gallery.FlowplanInbox.description[1],
            ios: { supportedFamilies: ["systemSmall", "accessoryCircular", "accessoryInline"], initialLayout: "./src/widgets/ios.tsx" },
            android: null,
          },
          // Administrators of the instance (src/admin.ts); others see
          // "Administrators only". One thing each, chosen in the settings.
          {
            name: "FlowplanInstance",
            displayName: nativeStrings.gallery.FlowplanInstance.label[1],
            description: nativeStrings.gallery.FlowplanInstance.description[1],
            ios: {
              // "Admin status": health, errors in the last hour, backup age
              // and free disk with a traffic light (setting "State");
              // medium and large list all four.
              supportedFamilies: ["systemSmall", "systemMedium", "systemLarge", "accessoryCircular", "accessoryRectangular", "accessoryInline"],
              initialLayout: "./src/widgets/ios.tsx",
              configuration: {
                title: "Flowplan Instance",
                parameters: {
                  show: { title: "Show", type: "enum", values: [{ name: "State", value: "state" }, { name: "Last backup", value: "backup" }, { name: "Version", value: "version" }], default: "state" },
                },
              },
            },
            android: null,
          },
          {
            name: "FlowplanLive",
            displayName: nativeStrings.gallery.FlowplanLive.label[1],
            description: nativeStrings.gallery.FlowplanLive.description[1],
            ios: {
              supportedFamilies: ["systemSmall", "systemMedium", "systemLarge", "accessoryCircular", "accessoryRectangular", "accessoryInline"],
              initialLayout: "./src/widgets/ios.tsx",
              configuration: {
                title: "Flowplan Live",
                parameters: {
                  metric: {
                    title: "Metric",
                    type: "enum",
                    values: [
                      { name: "Active now", value: "active" },
                      { name: "Requests/min", value: "requests" },
                      { name: "Error rate (1 h)", value: "errors" },
                      { name: "Sign-ins today", value: "signins" },
                    ],
                    default: "active",
                  },
                },
              },
            },
            android: null,
          },
          {
            name: "FlowplanStorage",
            displayName: nativeStrings.gallery.FlowplanStorage.label[1],
            description: nativeStrings.gallery.FlowplanStorage.description[1],
            ios: {
              supportedFamilies: ["systemSmall", "systemMedium", "accessoryCircular", "accessoryRectangular"],
              initialLayout: "./src/widgets/ios.tsx",
              configuration: {
                title: "Flowplan Storage",
                parameters: {
                  metric: {
                    title: "Metric",
                    type: "enum",
                    values: [
                      { name: "Disk used", value: "disk" },
                      { name: "Database and files", value: "database" },
                      { name: "Fullest workspace", value: "quota" },
                    ],
                    default: "disk",
                  },
                },
              },
            },
            android: null,
          },
        ],
      },
    ],
    // Android: the gallery's English labels and descriptions (translations:
    // locales above); before react-native-android-widget so that its
    // untranslatable descriptions are replaced (mods run last-added first).
    "./plugins/with-widget-gallery",
    // Android: how small each configurable widget can be made, and the
    // density of its picture in the picker (its provider XML and picture, written by react-native-android-widget – listed after this).
    ["./plugins/with-android-widget-sizes", Object.fromEntries(SUITE_ANDROID.map(([name, , [width, height]]) => [name, { minResizeWidth: `${width}dp`, minResizeHeight: `${height}dp` }]))],
    // Android: home screen widgets (RemoteViews, rendered from React). The
    // configurable ones have settings per widget ("Configure" on the home
    // screen, src/screens/WidgetConfig.tsx) but work without them.
    [
      "react-native-android-widget",
      {
        widgets: [
          // The widgets from before the suite (flowplan#1147): rebuilt as
          // widgets of the suite (My day, Inbox, Instance status), kept for
          // the home screens they are on, no longer in the picker. With
          // widgetFeatures react-native-android-widget names the settings
          // screen: configuration_optional keeps it from ever opening for them.
          androidWidget("FlowplanTasks", { minWidth: "250dp", minHeight: "110dp", targetCellWidth: 4, targetCellHeight: 2, maxResizeWidth: "500dp", maxResizeHeight: "500dp", resizeMode: "horizontal|vertical", widgetFeatures: "configuration_optional|hide_from_picker" }),
          androidWidget("FlowplanInbox", { minWidth: "110dp", minHeight: "110dp", targetCellWidth: 2, targetCellHeight: 2, resizeMode: "none", widgetFeatures: "configuration_optional|hide_from_picker" }),
          androidWidget("FlowplanInstance", { minWidth: "110dp", minHeight: "110dp", targetCellWidth: 2, targetCellHeight: 2, maxResizeWidth: "400dp", maxResizeHeight: "250dp", resizeMode: "horizontal|vertical", widgetFeatures: "configuration_optional|hide_from_picker" }),
          androidWidget("FlowplanLive", { minWidth: "110dp", minHeight: "110dp", targetCellWidth: 2, targetCellHeight: 2, maxResizeWidth: "500dp", maxResizeHeight: "300dp", resizeMode: "horizontal|vertical", widgetFeatures: "configuration_optional|hide_from_picker" }),
          androidWidget("FlowplanStorage", { minWidth: "110dp", minHeight: "110dp", targetCellWidth: 2, targetCellHeight: 2, maxResizeWidth: "400dp", maxResizeHeight: "250dp", resizeMode: "horizontal|vertical", widgetFeatures: "configuration_optional|hide_from_picker" }),
          ...SUITE_ANDROID.map(([name, cells]) =>
            androidWidget(name, {
              minWidth: cells[0] > 2 ? "250dp" : "110dp",
              minHeight: cells[1] > 1 ? "110dp" : "50dp",
              targetCellWidth: cells[0],
              targetCellHeight: cells[1],
              maxResizeWidth: "500dp",
              maxResizeHeight: "500dp",
              resizeMode: "horizontal|vertical",
              // The widget picker's picture (Android 8 to 14; later ones
              // are drawn by the app): scripts/widget-previews.mts.
              ...(HIDDEN_ANDROID.has(name) ? {} : { previewImage: `./assets/widget-previews/${name}.webp` }),
              widgetFeatures: HIDDEN_ANDROID.has(name) ? "reconfigurable|configuration_optional|hide_from_picker" : "reconfigurable|configuration_optional",
            }),
          ),
        ],
      },
    ],
    "./plugins/with-managed-config",
    // Android: static app shortcuts with the App Actions of the Assistant,
    // the share sheet's name for several files.
    "./plugins/with-android-extras",
    // Android: trusts the CAs the person installed besides the system's
    // (self-hosted instances, #271); plain HTTP stays as it is.
    "./plugins/with-network-security",
    // iPad: several windows and Handoff of the open page (modules/flowplan-ipad).
    "./plugins/with-ipad",
    // Android tablets, foldables and ChromeOS: several windows and the
    // keyboard shortcut overlay (modules/flowplan-android's Windows.kt).
    "./plugins/with-android-windows",
    "./plugins/with-android-signing",
    // Android: the push relay's messages are decrypted by modules/flowplan-push
    // (the only FCM service).
    "./plugins/with-push-android",
    // Calls (flowplan#955): WebRTC from LiveKit's React Native packages (the
    // mesh now, LiveKit's media server later), with Android's audio in
    // communication mode and the MediaProjection service for sharing the
    // screen; the LiveKit pod source for iOS.
    ["@livekit/react-native-expo-plugin", { android: { audioType: "communication", enableScreenShareService: true } }],
    // iOS background modes voip and audio; Android picture in picture
    // (plugins/with-calls.js). CallKit, PushKit, the ConnectionService and
    // the call notification: modules/flowplan-calls.
    "./plugins/with-calls",
  ].filter((plugin) => plugin !== false) as ExpoConfig["plugins"],
  extra: {
    appGroup: APP_GROUP,
    // Without the widget extension (personal test build) the app leaves
    // widgets and Live Activity out.
    widgets: WIDGETS,
    // Push through the relay (src/native/push.ts).
    pushRelay: PUSH_RELAY,
    // iOS: the broadcast extension for screen sharing is built in (src/native/calls.ts).
    broadcast: BROADCAST,
    // iOS: the Apple Watch app is built in (src/native/watch.ts).
    watch: WATCH,
    // Android outside the stores: look for a newer APK on the website and
    // install it (src/android-update.ts); FLOWPLAN_ANDROID_UPDATES=0 for a store build.
    androidUpdates: ANDROID_UPDATES,
    androidUpdateFeed: (process.env.ANDROID_UPDATE_FEED || "https://flowplan.org/api/android").trim(),
    apsEnvironment: APS_ENVIRONMENT,
    // The hosts of Universal Links / App Links (src/open-links.ts).
    appLinkHosts: APP_LINK_HOSTS,
    // Expo's push service – only for instances without the relay (README →
    // Push) – needs the project of the app.
    ...(process.env.EXPO_PROJECT_ID ? { eas: { projectId: process.env.EXPO_PROJECT_ID } } : {}),
  },
};

export default config;
