import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { followSheets, NO_SHEETS, sheetGone, type AskedSheets, type SheetName, type Sheets } from "../src/sheets";
import { load, phone, show, stubs } from "./screen";

const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");
const NONE: AskedSheets = { call: false, settings: false, switcher: false, capture: null, share: null, scan: null, voice: null };

// iOS as UIKit does it: a sheet on its way out is gone a moment later.
function screen() {
  let state: Sheets = NO_SHEETS;
  let asked = NONE;
  let locked = false;
  const follow = () => {
    state = followSheets(state, asked, locked);
    assert.equal(followSheets(state, { ...asked }, locked), state, "the same while nothing changes");
    return state.on;
  };
  return {
    ask: (change: Partial<AskedSheets>) => ((asked = { ...asked, ...change }), follow()),
    lock: (on: boolean) => ((locked = on), follow()),
    gone: (name: SheetName) => ((state = sheetGone(state, name)), follow()),
  };
}

test("a second sheet waits until the first is gone, and the first comes back after it", () => {
  const s = screen();
  assert.equal(s.ask({ settings: true }), "settings");
  // Quick capture from a widget while the settings are open.
  const note = { mode: "note" };
  assert.equal(s.ask({ capture: note }), null);
  assert.equal(s.gone("capture"), null, "only the end of the one that leaves counts");
  assert.equal(s.gone("settings"), "capture");
  assert.equal(s.ask({ capture: null }), null);
  assert.equal(s.gone("capture"), "settings");
  // Closed and opened again before it is gone.
  assert.equal(s.ask({ settings: false }), null);
  assert.equal(s.ask({ settings: true }), null);
  assert.equal(s.gone("settings"), "settings");
});

test("the sheet asked for last is on top; closing one underneath changes nothing", () => {
  const s = screen();
  s.ask({ voice: { id: "1" } });
  s.ask({ scan: {} });
  s.gone("voice");
  assert.equal(s.ask({ voice: null }), "scan");
  assert.equal(s.ask({ capture: { mode: "note" } }), null);
  assert.equal(s.gone("scan"), "capture");
  // Another request for the one that is open: it stays.
  assert.equal(s.ask({ capture: { mode: "task" } }), "capture");
});

test("a call comes first, over the lock as well; behind the lock nothing else is on the screen", () => {
  const s = screen();
  s.ask({ capture: { mode: "voice" } });
  assert.equal(s.ask({ call: true }), null);
  assert.equal(s.gone("capture"), "call");
  assert.equal(s.lock(true), "call");
  assert.equal(s.ask({ call: false }), null);
  assert.equal(s.gone("call"), null, "locked: the capture waits");
  assert.equal(s.ask({ settings: true }), null);
  assert.equal(s.ask({ settings: false }), null);
  assert.equal(s.lock(false), "capture");
});

test("iOS shows one sheet at a time, also when the last never says that it is gone; Android stacks them", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const names = Object.keys(NONE) as SheetName[];
  const open = (os: "ios" | "android") => {
    const { useSheets } = load("../src/native/sheets.ts", os) as { useSheets: (asked: AskedSheets, locked: boolean) => { shows: (name: SheetName) => boolean; gone: (name: SheetName) => void } };
    const App = ({ asked, locked }: { asked: AskedSheets; locked: boolean }) => {
      const sheets = useSheets(asked, locked);
      return { type: "Sheets", props: { on: names.filter(sheets.shows), gone: sheets.gone } };
    };
    return show(App, { asked: { ...NONE, settings: true }, locked: false });
  };
  const on = (screen: ReturnType<typeof open>) => screen.find("Sheets").on;
  const both = { ...NONE, settings: true, capture: { mode: "note" } };
  const iphone = open("ios");
  assert.deepEqual(on(iphone), ["settings"]);
  await iphone.give({ asked: both });
  assert.deepEqual(on(iphone), []);
  (iphone.find("Sheets").gone as (name: SheetName) => void)("settings");
  await iphone.settle();
  assert.deepEqual(on(iphone), ["capture"]);
  await iphone.give({ asked: { ...both, capture: null } });
  t.mock.timers.tick(1500);
  await iphone.settle();
  assert.deepEqual(on(iphone), ["settings"]);
  const android = open("android");
  await android.give({ asked: { ...both, call: true } });
  assert.deepEqual(on(android), ["call", "settings", "capture"]);
  await android.give({ locked: true });
  assert.deepEqual(on(android), ["call"]);
});

test("iOS: under the camera or the photo library nothing is taken away; what was asked for comes once it has slid away", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { useSheets, systemScreen } = load("../src/native/sheets.ts") as {
    useSheets: (asked: AskedSheets, locked: boolean) => { shows: (name: SheetName) => boolean; gone: (name: SheetName) => void };
    systemScreen: <T>(open: () => Promise<T>) => Promise<T>;
  };
  let sheets: ReturnType<typeof useSheets>;
  const App = ({ asked, locked }: { asked: AskedSheets; locked: boolean }) => void (sheets = useSheets(asked, locked));
  const asked = { ...NONE, capture: { mode: "photo" } };
  const app = show(App, { asked: asked as AskedSheets, locked: false });
  const on = () => (["capture", "call"] as const).filter((name) => sheets.shows(name)).join();
  for (const [next, then] of [
    [{ asked, locked: true }, ""],
    [{ asked: { ...asked, call: true }, locked: false }, "call"],
  ] as const) {
    let close = () => {};
    const photo = systemScreen(() => new Promise<void>((_resolve, reject) => (close = () => reject(new Error("no camera")))));
    await app.give(next);
    assert.equal(on(), "capture");
    close();
    await assert.rejects(photo, /no camera/, "its answer is passed on");
    await app.settle();
    assert.equal(on(), "capture", "it is still sliding away");
    t.mock.timers.tick(700);
    await app.settle();
    assert.equal(on(), "");
    sheets!.gone("capture");
    await app.settle();
    assert.equal(on(), then);
    await app.give({ asked, locked: false });
    if (then) sheets!.gone("call");
    await app.settle();
    assert.equal(on(), "capture");
  }
  assert.match(read("src/screens/Capture.tsx"), /await systemScreen\(\(\) =>\s+camera \? ImagePicker\.launchCameraAsync/);
  assert.match(read("src/screens/Scan.tsx"), /await systemScreen\(\(\) => scanDocument\(/);
});

test("every sheet of the window goes through it and says when it is gone", () => {
  const app = read("src/App.tsx");
  for (const name of Object.keys(NONE)) {
    assert.ok(app.includes(`sheets.shows("${name}")`), `${name} opens`);
    assert.ok(app.includes(`sheets.gone("${name}")`), `${name} is gone`);
  }
  for (const file of ["Capture", "ShareCapture", "Scan", "VoiceNote", "Settings", "Call"]) assert.match(read(`src/screens/${file}.tsx`), /<Modal [^\n]*onDismiss=\{(props\.)?onDismiss\}/, file);
});

// ---- What a sheet holds stays while the app lock or a call hides it ----
const PLACES = [
  { id: "0f8fad5b-d9cb-469f-a165-70867728950e", name: "Inbox", kind: "database", inbox: true },
  { id: "1b6f1c1e-6a9e-4c8e-9a51-3f1d2b7c9e10", name: "Receipts", kind: "database" },
];
stubs["/native/suite"] = { connection: () => ({ server: "https://notes.example", token: "fpd_1" }), refreshSuite: async () => {}, timeZone: () => "Europe/Berlin" };
stubs["/native/chat-share"] = { loadShareChannels: async () => [], sendToChat: async () => ({ ok: false, error: "" }) };
stubs["/native/actions"] = { haptic: () => {} };
stubs["/modules/flowplan-android/src"] = { clearShare: () => {}, leaveApp: () => {} };
let scanned: { uri: string; name: string; text: string } | null = null;
stubs["/modules/flowplan-capture/src"] = { pickDocument: async () => null, scanDocument: async () => scanned, scannerAvailable: () => true, scannerModule: () => true };
stubs["/store"] = { store: { profiles: () => ({ active: "p1", profiles: [] }), customHeaders: () => [], captureTextOpen: () => false } };
stubs["expo-image-picker"] = { requestCameraPermissionsAsync: async () => ({ granted: true }), launchCameraAsync: async () => ({ canceled: true }), launchImageLibraryAsync: async () => ({ canceled: true }) };
globalThis.fetch = (async (url: string | URL | Request) =>
  String(url).includes("/widgets/data") ? Response.json({ widgets: [{ id: "0", kind: "capture", ok: true, data: { target: PLACES[0] } }] }) : Response.json({ targets: PLACES, share: true })) as typeof fetch;

test("shared content: the title typed is still there after the app lock; the next share starts with its own", async () => {
  const { ShareCapture } = load("../src/screens/ShareCapture.tsx");
  const share = (subject: string) => ({ kind: "share", content: { subject, text: "https://example.org", files: [], skipped: [] } });
  const request = share("Page");
  const screen = show(ShareCapture, { request: request as typeof request | null, onClose: () => {}, onDismiss: () => {}, onOpen: () => {} });
  await screen.settle();
  const title = () => screen.elements().find((each) => each.props.accessibilityLabel === "Title")?.props.value;
  await screen.type("Title", "Page to read");
  await screen.give({ request: null });
  await screen.give({ request });
  assert.equal(title(), "Page to read");
  await screen.give({ request: null });
  await screen.give({ request: share("Another") });
  assert.equal(title(), "Another");
});

// A search without a hit, or with more hits than the list shows, says so.
const notes = (screen: ReturnType<typeof show>) => screen.elements().filter((each) => (each.type as { name?: string }).name === "ListNote").map((each) => [each.props.text, !!each.props.said]);
const NOTHING = [["Nothing found.", true]];

test("searching a target: no empty box and no silent cut, in the share and the scan sheet", async (t) => {
  const many = Array.from({ length: 70 }, (_, i) => ({ id: `0f8fad5b-d9cb-469f-a165-7086772895${String(i + 10)}`, name: `Place ${i}`, kind: "database" }));
  PLACES.push(...(many as typeof PLACES));
  t.after(() => void PLACES.splice(2));
  const open = async (file: string, request: object) => {
    const screen = show(load(`../src/screens/${file}.tsx`)[file], { request, registrations: 0, onClose: () => {}, onDismiss: () => {}, onOpen: () => {} });
    await screen.settle();
    return screen;
  };
  const target = (screen: ReturnType<typeof show>) => screen.elements().find((each) => String(each.props.accessibilityLabel).startsWith("Save to: "))!.props;
  const expanded = (screen: ReturnType<typeof show>) => (target(screen).accessibilityState as { expanded: boolean }).expanded;

  const share = await open("ShareCapture", { kind: "share", content: { subject: "Page", text: "https://example.org", files: [], skipped: [] } });
  assert.equal(expanded(share), false);
  (target(share).onPress as () => void)();
  await share.settle();
  assert.equal(expanded(share), true);
  assert.deepEqual(notes(share), [["22 more – type more to find them.", false]]);
  await share.type("Search pages and databases", "nowhere");
  assert.deepEqual(notes(share), NOTHING);

  const scan = await open("Scan", {});
  assert.deepEqual(notes(scan), [["12 more – type more to find them.", false]]);
  await scan.type("Search for a page or database", "nowhere");
  assert.deepEqual(notes(scan), NOTHING);
});

test("scanning: Cancel until something is saved, then Done; the next one does not say again what was saved", async () => {
  const { Scan } = load("../src/screens/Scan.tsx");
  const screen = show(Scan, { request: {} as object | null, onClose: () => {}, onDismiss: () => {}, onOpen: () => {} });
  await screen.settle();
  assert.ok(screen.button("Cancel"));
  assert.equal(screen.button("Done"), undefined);
  scanned = { uri: "file:///scan.pdf", name: "scan.pdf", text: "" };
  phone.said = [];
  await screen.press("Scan");
  assert.equal(phone.said.at(-1), "Saved to Inbox");
  assert.ok(screen.button("Done"));
  assert.equal(screen.button("Cancel"), undefined);
  phone.said = [];
  await screen.give({ request: null });
  await screen.give({ request: {} });
  assert.deepEqual(phone.said, []);
  assert.ok(screen.button("Cancel"));
});

test("scanning: the target chosen stays after the app lock", async () => {
  const { Scan } = load("../src/screens/Scan.tsx");
  const request = {};
  const screen = show(Scan, { request: request as object | null, onClose: () => {}, onDismiss: () => {}, onOpen: () => {} });
  await screen.settle();
  const chosen = () => screen.elements().filter((each) => each.props.accessibilityRole === "radio").map((each) => (each.props.accessibilityState as { checked: boolean }).checked);
  assert.deepEqual(chosen(), [true, false]);
  (screen.elements().filter((each) => each.props.accessibilityRole === "radio")[1].props.onPress as () => void)();
  await screen.settle();
  await screen.give({ request: null });
  await screen.give({ request });
  assert.deepEqual(chosen(), [false, true]);
});
