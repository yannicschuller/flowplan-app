import { test } from "node:test";
import assert from "node:assert/strict";
import { setLocale, strings, type Locale } from "../src/i18n";
import { load, phone, show, stubs } from "./screen";

// The one header of the app's sheets (screens/SheetHeader.tsx): the way out
// at the top left, its word says what leaving does.
type Props = Record<string, unknown>;
type Screen = ReturnType<typeof show>;
const INBOX = { id: "0f8fad5b-d9cb-469f-a165-70867728950e", name: "Inbox", kind: "database" };
const PROFILES = { profiles: [{ id: "a", server: "https://work.example", name: "Work" }], active: "a" };
const nothing = { remove: () => {} };
// What the screen reader was sent to, and whether what is saved arrives.
const focused: unknown[] = [];
let arrives: Promise<unknown> = Promise.resolve();
stubs["react-native-safe-area-context"] = { SafeAreaProvider: "SafeAreaProvider", useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
stubs["/store"] = { store: { profiles: () => PROFILES, appLock: () => false, deviceTokenOf: () => null, deviceCalendars: () => ({ calendars: {} }), captureTarget: () => INBOX, setCaptureTarget: () => {}, captureTextOpen: () => false, customHeaders: () => [], instanceAccent: () => null } };
stubs["/native/suite"] = { connection: () => ({ server: "https://work.example", token: "fpd_1" }), refreshSuite: async () => {}, timeZone: () => "Europe/Berlin" };
stubs["/native/actions"] = { haptic: () => {} };
stubs["/native/sheets"] = { systemScreen: (run: () => unknown) => run() };
stubs["/native/activities"] = { onStopRecording: () => {}, setRecording: () => {} };
stubs["/native/chat-share"] = { loadShareChannels: async () => [], sendToChat: async () => ({ ok: false, error: "" }) };
stubs["/native/capture-queue"] = {
  cachedTargets: () => ({ choices: [], fallback: null }),
  cacheTargets: () => {},
  captureQueue: {
    add: async () => true,
    items: async () => [],
    onChange: () => () => {},
    onProgress: () => () => {},
    flush: async () => {},
    sendNow: async () => {
      await arrives;
      return { ok: true, value: { url: "/#page=1" } };
    },
  },
  dropKept: () => {},
  keepCapture: () => {},
  keptCaptures: () => [],
  knownOffline: () => false,
};
stubs["/native/notifications"] = { askForPush: async () => "granted", pushPermission: async () => "granted" };
stubs["/native/watch"] = { onWatchState: () => nothing, profileWatchStatus: async () => "none", watchConnected: () => false, watchSupported: () => false };
stubs["/offline/native"] = { offlineCopy: () => null };
stubs["/modules/flowplan-android/src"] = { clearShare: () => {}, leaveApp: () => {} };
stubs["/modules/flowplan-capture/src"] = { pickDocument: async () => null, scanDocument: async () => ({ uri: "file:///scan.pdf", name: "scan.pdf", text: "" }), scannerAvailable: () => true, scannerModule: () => true };
stubs["/modules/flowplan-speech/src"] = { onDeviceSpeechLanguage: async () => "en-GB", transcribeOnDevice: () => new Promise(() => {}) };
stubs["/SettingsPages"] = Object.fromEntries(["AdvancedPage", "NotificationsPage", "OfflinePage", "UpdatesPage", "WidgetsPage"].map((name) => [name, name]));
stubs["/error-boundary"] = { ErrorBoundary: "ErrorBoundary" };
stubs["/DeviceCalendars"] = { DeviceCalendarsSection: "DeviceCalendarsSection" };
stubs["expo-application"] = { nativeApplicationVersion: "1", nativeBuildVersion: "1" };
stubs["expo-local-authentication"] = { SecurityLevel: { NONE: 0 }, getEnrolledLevelAsync: async () => 2, authenticateAsync: async () => ({ success: true }) };
stubs["expo-image-picker"] = {};
const recorder = { uri: "file:///rec.m4a", prepareToRecordAsync: async () => {}, record: () => {}, stop: async () => {} };
stubs["expo-audio"] = { AudioQuality: {}, IOSOutputFormat: {}, RecordingPresets: {}, requestRecordingPermissionsAsync: async () => ({ granted: true }), setAudioModeAsync: async () => {}, useAudioRecorder: () => recorder };
Object.assign(stubs["react-native"], { BackHandler: { addEventListener: () => nothing }, Animated: { View: "Animated.View", Value: class {} } });
Object.assign(stubs["react-native"].AccessibilityInfo as Props, { sendAccessibilityEvent: (view: unknown) => void focused.push(view) });
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  if (init?.body instanceof FormData) await arrives;
  return String(url).includes("/widgets/data")
    ? Response.json({ widgets: [{ id: "0", kind: "capture", ok: true, data: { target: INBOX } }] })
    : Response.json({ targets: [INBOX], share: true, ok: true, url: "/#page=1" });
}) as typeof fetch;

const style = (props: Props) => Object.assign({}, ...[typeof props.style === "function" ? props.style({ pressed: false }) : props.style].flat(3).filter(Boolean)) as Record<string, unknown>;
const header = (props: Props, os: "ios" | "android" = "ios") => show(load("../src/screens/SheetHeader.tsx", os).SheetHeader, { title: "Sheet", out: "done", onOut: () => {}, ...props } as Props);
const wayOut = (elements: ReturnType<Screen["elements"]>) => elements.find((each) => each.type === "Pressable")!.props;

test("the way out stands first, at least 44 pt, and says its word in every language", () => {
  for (const os of ["ios", "android"] as const)
    for (const [out, key] of [["cancel", "cancel"], ["done", "done"], ["close", "close"], ["back", "settingsBack"]] as const)
      for (const lang of Object.keys(strings) as Locale[]) {
        setLocale(lang);
        const screen = header({ out }, os);
        const [bar] = screen.elements();
        const [first, title] = bar.props.children as { type: string; props: Props }[];
        assert.equal(first.type, "Pressable");
        assert.equal(first.props.accessibilityLabel, strings[lang][key]);
        // Android's arrow has no word next to it.
        assert.equal(screen.texts()[0], out === "back" && os === "android" ? "Sheet" : strings[lang][key]);
        assert.deepEqual([title.props.accessibilityRole, title.props.children], ["header", "Sheet"]);
        const { minHeight, minWidth } = style(first.props) as Record<string, number>;
        assert.ok(minHeight >= 44 && minWidth >= 44);
      }
  setLocale("en");
});

test("the title is in the middle on iOS, balanced without a second way out; beside the word on Android", () => {
  const titled = (screen: Screen) => style(screen.elements().find((each) => each.props.accessibilityRole === "header")!.props);
  const ios = header({});
  assert.equal(titled(ios).textAlign, "center");
  const [bar] = ios.elements();
  const balance = (bar.props.children as { type: string; props: Props }[])[2];
  assert.deepEqual([balance.type, balance.props["aria-hidden"], style(balance.props).opacity], ["View", true, 0]);
  const android = header({}, "android");
  assert.equal(titled(android).textAlign, undefined);
  for (const screen of [ios, android]) assert.equal(screen.elements().filter((each) => each.type === "Pressable").length, 1);
});

test("with the largest text the title's words stay whole beside the word on a narrow phone", () => {
  // Measured on 320 points in all 11 languages: from 1.34 on "Abbrechen" and
  // "Sprachnotiz" no longer fit side by side, and the title breaks in a word.
  for (const os of ["ios", "android"] as const)
    for (const each of header({}, os).elements().filter((one) => one.type === "Text")) assert.ok(Number(each.props.maxFontSizeMultiplier) <= 1.3);
});

test("while something is handed over the way out waits", () => {
  assert.equal(wayOut(header({ disabled: true }).elements()).disabled, true);
  assert.equal(wayOut(header({}).elements()).disabled, false);
});

const none = { onClose: () => {}, onDismiss: () => {}, onOpen: () => {} };
const open = async (file: string, props: object, os: "ios" | "android" = "ios") => {
  const screen = show(load(`../src/screens/${file}.tsx`, os)[file], { ...none, ...props } as Props);
  await screen.settle();
  return screen;
};
const word = (screen: Screen) => wayOut(screen.header()).accessibilityLabel;
// One header above what scrolls, and nothing else that leaves the sheet.
const alone = (screen: Screen, name: string) => {
  const named = (type: unknown) => (typeof type === "string" ? type : (type as { name?: string }).name);
  const order = screen.elements().map((each) => named(each.type));
  assert.equal(order.filter((each) => each === "SheetHeader").length, 1, name);
  assert.ok(order.indexOf("SheetHeader") < order.indexOf("ScrollView"), name);
  const inside = screen.elements().find((each) => each.type === "ScrollView")!.props.children;
  assert.doesNotMatch(JSON.stringify(inside), /"accessibilityRole":"header"/, name);
  for (const leave of ["Cancel", "Done", "Close"]) assert.ok(!screen.elements().some((each) => each.props.title === leave), `${name}: ${leave}`);
};

test("quick capture closes and keeps the draft: Close", async () => {
  for (const mode of ["note", "task", "voice", "photo"]) {
    const screen = await open("Capture", { request: { mode }, registrations: 0 });
    assert.equal(word(screen), "Close");
    alone(screen, mode);
  }
});

test("a scan and a voice note are lost: Cancel", async () => {
  const scan = await open("Scan", { request: {} });
  const voice = await open("VoiceNote", { request: { id: "n1", serverTranscription: false, summarize: false }, onResult: () => {} });
  for (const [name, screen] of Object.entries({ scan, voice })) {
    assert.equal(word(screen), "Cancel");
    alone(screen, name);
  }
  // Not while the scan is sent, nor while the note is handed over.
  let through = () => {};
  arrives = new Promise<void>((resolve) => (through = resolve));
  await scan.press("Scan");
  assert.equal(scan.button("Cancel")!.disabled, true);
  through();
  await scan.settle();
  assert.equal(scan.button("Done")!.disabled, false);
  await voice.press("Start recording");
  await voice.press("Stop recording");
  assert.ok(!voice.button("Cancel")!.disabled);
  await voice.press("Insert");
  assert.equal(voice.button("Cancel")!.disabled, true);
});

test("shared content: Cancel until it is saved, then Done", async () => {
  const screen = await open("ShareCapture", { request: { kind: "share", content: { subject: "Page", text: "https://example.org", files: [], skipped: [] } } }, "android");
  assert.equal(word(screen), "Cancel");
  alone(screen, "share");
  await screen.press("Save");
  assert.equal(word(screen), "Done");
  alone(screen, "share, saved");
});

test("a search on a phone in landscape gets the header's room, and gives it back", async () => {
  const shows = (screen: Screen) => {
    const { type, props } = screen.elements().find((each) => (each.type as { name?: string }).name === "Heading")!;
    const heading = show(type, props);
    heading.leave();
    return heading.elements().length > 0;
  };
  for (const [height, keyboard, room] of [[411, 240, false], [411, 0, true], [844, 300, true]] as const) {
    Object.assign(phone, { height, keyboard });
    const at = `${height}, keyboard ${keyboard}`;
    assert.equal(shows(await open("Scan", { request: {} }, "android")), room, `scan ${at}`);
    const share = await open("ShareCapture", { request: { kind: "share", content: { subject: "Page", text: "", files: [], skipped: [] } } }, "android");
    // Not while one types the title.
    assert.ok(shows(share), `share ${at}`);
    (share.elements().find((each) => String(each.props.accessibilityLabel).startsWith("Save to: Inbox"))!.props.onPress as () => void)();
    await share.settle();
    assert.equal(shows(share), room, `share's search ${at}`);
  }
  Object.assign(phone, { height: 844, keyboard: 0 });
});

test("the settings and the profiles apply at once: Done; a page of the settings has only Back", async () => {
  const closed: string[] = [];
  const shared = { profiles: PROFILES, visible: true, onSwitch: () => {}, onRename: () => {}, onColor: () => {}, onRemove: () => {}, onClose: () => void closed.push("sheet") };
  const switcher = await open("ProfileSwitcher", { ...shared, onAdd: () => {}, onManage: () => {} });
  assert.equal(word(switcher), "Done");
  alone(switcher, "switcher");
  phone.os = "ios";
  const settings = await open("Settings", { ...shared, open: true, signedIn: true, pushAvailable: true, offlineInfo: null, onAskOffline: () => {} });
  const content = settings.elements().find((each) => (each.type as { name?: string }).name === "SettingsContent")!;
  const pages: unknown[] = [];
  const start = show(content.type, { ...content.props, onPage: (page: unknown) => void pages.push(page) } as Props);
  await start.settle();
  assert.equal(word(start), "Done");
  alone(start, "settings");
  // The screen reader goes to the page's title.
  const { titleRef } = start.elements().find((each) => (each.type as { name?: string }).name === "SheetHeader")!.props;
  Object.assign(titleRef as object, { current: "the title" });
  await start.give({ page: "offline" } as Props);
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.deepEqual(focused, ["the title"]);
  assert.equal(word(start), "Back");
  alone(start, "settings page");
  await start.press("Back");
  assert.deepEqual([pages, closed], [[null], []]);
  await start.give({ page: null } as Props);
  await start.press("Done");
  assert.deepEqual(closed, ["sheet"]);
});
