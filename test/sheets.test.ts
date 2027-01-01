import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { followSheets, NO_SHEETS, sheetGone, type AskedSheets, type SheetName, type Sheets } from "../src/sheets";
import { CaptureQueue, sendCapture, type Answer, type QueuedCapture, type Sender } from "../src/capture-queue";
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
stubs["react-native-safe-area-context"] = { useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 24, left: 0 }) };
stubs["/native/suite"] = { connection: () => ({ server: "https://notes.example", token: "fpd_1" }), refreshSuite: async () => {}, timeZone: () => "Europe/Berlin" };
stubs["/native/chat-share"] = { loadShareChannels: async () => [], sendToChat: async () => ({ ok: false, error: "" }) };
stubs["/native/actions"] = { haptic: () => {} };
stubs["/modules/flowplan-android/src"] = { clearShare: () => {}, leaveApp: () => {} };
let scanned: { uri: string; name: string; text: string } | null = null;
// The scanner: its pages are taken, their text is read, then the file is there.
let scans = 0;
let reads: Promise<void> | null = null;
let refusal: Error | null = null;
stubs["/modules/flowplan-capture/src"] = {
  pickDocument: async () => null,
  scanDocument: async (_title: string, _languages: string[], reading: () => void) => {
    scans++;
    if (refusal) throw refusal;
    if (scanned) reading();
    await reads;
    return scanned;
  },
  scannerAvailable: () => true,
  scannerModule: () => true,
};
const INSTANCE = { server: "https://notes.example", token: "fpd_1", lang: "en" };
let deliver: Sender = (_profile, item, onProgress) => sendCapture(INSTANCE, item, onProgress);
const captureQueue = new CaptureQueue({ read: async () => null, write: async () => {}, keep: async (_profile, _key, file) => ({ ...file, uri: `kept:${file.name}` }), drop: async () => {} }, (...sent) => deliver(...sent));
stubs["/native/capture-queue"] = { captureQueue };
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

test("shared content: the target loads with a spinner; without an answer it can be tried again, and nothing typed is lost", async (t) => {
  const { ShareCapture } = load("../src/screens/ShareCapture.tsx");
  const answering = globalThis.fetch;
  t.after(() => void (globalThis.fetch = answering));
  let silent: ((reason: Error) => void)[] = [];
  globalThis.fetch = (() => new Promise((_resolve, reject) => silent.push(reject))) as typeof fetch;
  const request = { kind: "share", content: { subject: "Page", text: "https://example.org", files: [], skipped: [] } };
  const screen = show(ShareCapture, { request, onClose: () => {}, onDismiss: () => {}, onOpen: () => {} });
  await screen.settle();
  const spins = () => screen.elements().some((each) => each.type === "ActivityIndicator");
  const target = () => screen.elements().find((each) => String(each.props.accessibilityLabel).startsWith("Save to: "))!.props.accessibilityLabel;
  const button = () => screen.button("Try again");
  assert.deepEqual([spins(), target(), button()], [true, "Save to: Loading …. Change", undefined]);
  await screen.type("Title", "Page to read");
  for (const end of silent.splice(0)) end(new TypeError("Network request failed"));
  for (let i = 0; i < 40 && spins(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    await screen.settle();
  }
  assert.deepEqual([spins(), target()], [false, "Save to: –. Change"]);
  assert.ok(screen.texts().includes("Can’t be reached right now"));
  globalThis.fetch = answering;
  await screen.press("Try again");
  assert.deepEqual([target(), button()], ["Save to: Inbox. Change", undefined]);
  assert.ok(!screen.texts().includes("Can’t be reached right now"));
  assert.equal(screen.elements().find((each) => each.props.accessibilityLabel === "Title")?.props.value, "Page to read");
});

test("shared files: the bar moves over all of them", async (t) => {
  const file = (name: string) => ({ uri: `file:///${name}`, name, type: "application/pdf", size: 1 });
  const { ShareCapture } = load("../src/screens/ShareCapture.tsx");
  // The files go through React Native's networking (src/form-request.ts).
  let upload = { upload: { onprogress: null as ((event: object) => void) | null }, onload: () => {}, status: 0, responseText: "" };
  const globals = globalThis as unknown as Record<string, unknown>;
  const before = { fetch: globals.fetch, FormData: globals.FormData, XMLHttpRequest: globals.XMLHttpRequest };
  t.after(() => void Object.assign(globals, before));
  globals.FormData = class {
    append() {}
    getParts = () => [];
  };
  globals.XMLHttpRequest = class {
    upload = { onprogress: null };
    open() {}
    setRequestHeader() {}
    send() {
      upload = this as unknown as typeof upload;
    }
  };
  globals.fetch = (url: string) => (url.includes("/capture/targets") ? Promise.resolve(Response.json({ targets: [], spaces: [{ id: "2c7a2d2f-7baf-4d9d-9b62-4a2e3c8daf21", name: "Team" }] })) : (before.fetch as typeof fetch)(url));
  const request = { kind: "share", content: { subject: "", text: "", files: [file("a.pdf"), file("b.pdf")], skipped: [] } };
  const screen = show(ShareCapture, { request, onClose: () => {}, onDismiss: () => {}, onOpen: () => {} });
  await screen.settle();
  const bar = () => screen.elements().find((each) => (each.type as { name?: string }).name === "UploadBar")!.props.percent;
  const moves = async (loaded: number) => {
    upload.upload.onprogress!({ loaded, total: 200 });
    await screen.settle();
    return bar();
  };
  const answer = async (status: number, body: object) => {
    Object.assign(upload, { status, responseText: JSON.stringify(body) });
    upload.onload();
    await screen.settle();
  };
  // The bar and what comes of it stand below the files: brought into sight.
  let scrolls = 0;
  (screen.elements().find((each) => each.type === "ScrollView")!.props.ref as { current: unknown }).current = { scrollToEnd: () => void scrolls++ };
  const laidOut = () => new Promise((resolve) => setTimeout(resolve, 80));
  // One request with both.
  assert.equal(bar(), null);
  await screen.press("Save");
  await laidOut();
  assert.deepEqual([bar(), await moves(50), scrolls], [0, 25, 1]);
  await laidOut();
  assert.equal(scrolls, 1, "not with every step of the bar");
  await answer(413, { error: "The storage is full." });
  await laidOut();
  assert.deepEqual([bar(), scrolls], [null, 2]);
  // A page each: the first is half of it.
  (screen.elements().find((each) => String(each.props.accessibilityLabel).startsWith("Save to: "))!.props.onPress as () => void)();
  await screen.settle();
  (screen.elements().filter((each) => each.props.accessibilityRole === "radio").at(-1)!.props.onPress as () => void)();
  await screen.settle();
  await screen.press("Save");
  assert.deepEqual([bar(), await moves(100)], [0, 25]);
  assert.ok(screen.texts().includes("Uploading file 1 of 2 …"), screen.texts().join(" | "));
  await answer(200, { ok: true, pageId: PLACES[0].id, url: "/#page=1", title: "a" });
  assert.deepEqual([bar(), await moves(100)], [50, 75]);
  assert.ok(screen.texts().includes("Uploading file 2 of 2 …"));
  await answer(200, { ok: true, pageId: PLACES[0].id, url: "/#page=2", title: "b" });
  assert.ok(screen.button("Done"));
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

const PAGE = "3d1f0a52-4b6c-4e7d-8f90-1a2b3c4d5e6f";
// Uploads that wait for the test's answer.
function uploads(t: { after: (then: () => void) => void }) {
  const before = deliver;
  t.after(() => void (deliver = before));
  const sent: { item: QueuedCapture; move: (sent: number, total: number) => void; answer: (answer: Answer) => void }[] = [];
  deliver = (_profile, item, move) => new Promise((answer) => sent.push({ item, move: move!, answer }));
  return sent;
}
const TOO_LARGE: Answer = { ok: false, status: 413, error: "The storage is full." };

test("scanning from a page: a line over it says what happens, and a scan that is refused is sent again, not made again", async (t) => {
  await captureQueue.forget("p1");
  const { Scan } = load("../src/screens/Scan.tsx");
  const sent = uploads(t);
  let read = () => {};
  reads = new Promise((resolve) => (read = resolve));
  t.after(() => void (reads = null));
  scanned = { uri: "file:///scan.pdf", name: "scan.pdf", text: "Invoice" };
  phone.deleted = [];
  const screen = show(Scan, { request: null as object | null, hidden: false, onClose: () => void screen.give({ request: null }), onDismiss: () => {}, onOpen: () => {} });
  const line = () => {
    const under = screen.elements().find((each) => (each.type as { name?: string }).name === "Under")?.props;
    return under ? [under.text, under.percent] : null;
  };
  const made = scans;
  await screen.give({ request: { target: PAGE, start: true } });
  // No sheet: the page stays in sight.
  assert.deepEqual([line(), screen.find("Modal").visible], [["Recognising text …", null], false]);
  await screen.give({ hidden: true });
  assert.equal(line(), null, "not over the app lock");
  await screen.give({ hidden: false });
  read();
  await screen.settle();
  assert.deepEqual(line(), ["Uploading …", 0]);
  sent[0].move(50, 200);
  await screen.settle();
  assert.deepEqual(line(), ["Uploading …", 25]);
  // On the device before the instance has it.
  assert.deepEqual((await captureQueue.items("p1")).map((item) => [item.mode, item.text, item.target.id, item.file?.uri]), [["scan", "Invoice", PAGE, "kept:scan.pdf"]]);
  // The scanner's file goes then: the next scan may have the same name.
  assert.deepEqual(phone.deleted, ["file:///scan.pdf"]);
  sent[0].answer(TOO_LARGE);
  await screen.settle();
  assert.deepEqual([line(), screen.asked()], [null, "Scan document"]);
  assert.equal((await captureQueue.items("p1"))[0].failed?.status, 413);
  await screen.answer("Try again");
  assert.deepEqual(line(), ["Uploading …", 0]);
  assert.deepEqual(sent[1].item, sent[0].item);
  sent[1].answer({ ok: true, value: { url: "/#page=1" } });
  await screen.settle();
  assert.deepEqual([line(), screen.asked(), await captureQueue.items("p1")], [null, null, []]);
  assert.equal(scans, made + 1);
  assert.deepEqual([...new Set(phone.deleted)], ["file:///scan.pdf"]);

  // Without an answer it waits here.
  await screen.give({ request: { target: PAGE, start: true } });
  sent[2].answer({ ok: false, status: 0, error: "" });
  await screen.settle();
  assert.equal(screen.asked(), "Scan document");
  await assert.rejects(screen.answer("Try again"), /no answer/);
  assert.deepEqual((await captureQueue.items("p1")).map((item) => [item.key, item.failed]), [[sent[2].item.key, undefined]]);
});

for (const os of ["ios", "android"] as const)
  test(`${os}: the line over a page lies above the keyboard, also one that is open before it`, async (t) => {
    await captureQueue.forget("p1");
    const { Scan } = load("../src/screens/Scan.tsx", os);
    const sent = uploads(t);
    scanned = { uri: "file:///scan.pdf", name: "scan.pdf", text: "" };
    const screen = show(Scan, { request: null as object | null, hidden: false, onClose: () => void screen.give({ request: null }), onDismiss: () => {}, onOpen: () => {} });
    t.after(() => phone.showKeyboard(0));
    phone.showKeyboard(300);
    await screen.give({ request: { target: PAGE, start: true } });
    const under = screen.elements().find((each) => (each.type as { name?: string }).name === "Under")!;
    const line = show(under.type, under.props);
    t.after(line.leave);
    const bottom = () => (line.elements()[0].props.style as { bottom: number }).bottom;
    assert.equal(bottom(), (os === "android" ? 300 + 24 : 300) + 72);
    phone.showKeyboard(0);
    await line.give({});
    assert.equal(bottom(), 24 + 72);
    // Back from the file picker, Android opens it again without a word; nor
    // does one come once asked where React Native knew of it already.
    if (os === "android")
      for (const quiet of [false, true]) {
        Object.assign(phone, { quiet, keyboard: 300 });
        await new Promise((seen) => setTimeout(seen, 300));
        await line.give({});
        assert.equal(bottom(), 300 + 24 + 72, quiet ? "quiet" : "told");
        phone.quiet = false;
        phone.showKeyboard(0);
        await line.give({});
        assert.equal(bottom(), 24 + 72);
      }
    sent[0].answer({ ok: true, value: { url: "/#page=1" } });
    await screen.settle();
  });

test("scanning from one page after the other: each scan goes into its own, also while the one before is on its way", async (t) => {
  await captureQueue.forget("p1");
  const { Scan } = load("../src/screens/Scan.tsx");
  const sent = uploads(t);
  scanned = { uri: "file:///scan.pdf", name: "scan.pdf", text: "" };
  const screen = show(Scan, { request: null as object | null, hidden: false, onClose: () => void screen.give({ request: null }), onDismiss: () => {}, onOpen: () => {} });
  const NEXT = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
  for (const target of [PAGE, NEXT]) await screen.give({ request: { target, start: true } });
  assert.deepEqual(sent.map(({ item }) => item.target.id), [PAGE, NEXT]);
  for (const { answer } of sent) answer({ ok: true, value: { url: "/#page=1" } });
  await screen.settle();
  assert.deepEqual(await captureQueue.items("p1"), []);
});

test("scanning in the sheet: a refused scan is tried again, where to is free; Discard asks first", async (t) => {
  await captureQueue.forget("p1");
  const { Scan } = load("../src/screens/Scan.tsx");
  const sent = uploads(t);
  const screen = show(Scan, { request: {} as object | null, onClose: () => {}, onDismiss: () => {}, onOpen: () => {} });
  await screen.settle();
  scanned = { uri: "file:///scan.pdf", name: "scan.pdf", text: "" };
  const made = scans;
  const bar = () => screen.elements().find((each) => (each.type as { name?: string }).name === "UploadBar")?.props.percent;
  await screen.press("Scan");
  sent[0].move(1, 2);
  await screen.settle();
  assert.equal(bar(), 50);
  sent[0].answer(TOO_LARGE);
  await screen.settle();
  assert.equal(bar(), undefined);
  assert.ok(screen.texts().some((text) => text.startsWith("Not saved. The storage is full.") && text.includes("stays on this device")));
  assert.equal(screen.button("Scan"), undefined);
  // The app lock in between changes nothing.
  const request = {};
  await screen.give({ request });
  assert.ok(screen.button("Scan"), "the next request starts anew");
  await screen.press("Scan");
  sent[1].answer(TOO_LARGE);
  await screen.settle();
  await screen.give({ request: null });
  await screen.give({ request });
  (screen.elements().filter((each) => each.props.accessibilityRole === "radio")[1].props.onPress as () => void)();
  await screen.settle();
  await screen.press("Try again");
  assert.deepEqual([sent[2].item.key, sent[2].item.target.name, sent[2].item.file], [sent[1].item.key, "Receipts", sent[1].item.file]);
  sent[2].answer(TOO_LARGE);
  await screen.settle();
  assert.equal((await captureQueue.items("p1")).length, 2);
  await screen.press("Discard");
  assert.equal(screen.asked(), "Discard this capture? It hasn’t been saved anywhere yet.");
  await screen.answer("Discard");
  assert.deepEqual((await captureQueue.items("p1")).map((item) => item.key), [sent[0].item.key]);
  assert.ok(screen.button("Scan"));
  assert.equal(scans, made + 2);
});

test("iPhone, the camera off for Flowplan: why, a file instead or the settings", async (t) => {
  await captureQueue.forget("p1");
  const { File } = stubs["expo-file-system"] as { File: { pickFileAsync?: (options: object) => Promise<object> } };
  const picks: object[] = [];
  let picked: object = { canceled: true, result: null };
  File.pickFileAsync = async (options) => (picks.push(options), picked);
  refusal = Object.assign(new Error("AVFoundationErrorDomain -11852"), { code: "ERR_CAMERA_DENIED" });
  t.after(() => ((refusal = null), void delete File.pickFileAsync));
  const WHY = "Flowplan may not use the camera. Allow it in the system settings.";
  const { Scan } = load("../src/screens/Scan.tsx");
  const sent = uploads(t);
  let closed = 0;
  const screen = show(Scan, { request: null as object | null, hidden: false, onClose: () => (closed++, void screen.give({ request: null })), onDismiss: () => {}, onOpen: () => {} });
  const scan = async (request: object) => (await screen.give({ request }), await screen.settle());
  // From a page: as a question over it.
  await scan({ target: PAGE, start: true });
  assert.equal(screen.asked(), "Scan document");
  const settings = phone.settingsOpened;
  await screen.answer("Open system settings");
  assert.deepEqual([phone.settingsOpened, closed], [settings + 1, 1]);
  await scan({ target: PAGE, start: true });
  await screen.answer("Choose file");
  assert.deepEqual([picks.length, closed, sent.length], [1, 2, 0], "cancelled");
  picked = { canceled: false, result: { uri: "file:///invoice.pdf", name: "invoice.pdf", type: "application/pdf" } };
  await scan({ target: PAGE, start: true });
  await screen.answer("Choose file");
  assert.deepEqual([sent[0].item.mode, sent[0].item.title, sent[0].item.target.id], ["import", "invoice.pdf", PAGE]);
  sent[0].answer({ ok: true, value: { url: "/#page=1" } });
  await screen.settle();
  // In the sheet: in place of "Scan".
  await scan({});
  await screen.press("Scan");
  assert.ok(screen.texts().includes(WHY));
  assert.ok(!screen.texts().some((text) => text.includes("AVFoundation")));
  assert.equal(screen.button("Scan"), undefined);
  assert.ok(screen.button("Open system settings"));
  await screen.press("Choose file");
  assert.equal(sent[1].item.mode, "import");
  sent[1].answer({ ok: true, value: { url: "/#page=1" } });
  await screen.settle();
});

test("scanning without room on the device: it goes as it is, and is not thrown away by closing", async (t) => {
  const { sendNow } = captureQueue;
  t.after(() => void (captureQueue.sendNow = sendNow));
  captureQueue.sendNow = async () => null;
  const { Scan } = load("../src/screens/Scan.tsx");
  const before = globalThis.fetch;
  t.after(() => void (globalThis.fetch = before));
  const keys: string[] = [];
  let status = 413;
  globalThis.fetch = (async (url: string, init?: { headers: Record<string, string> }) => {
    if (!String(url).includes("/capture/save")) return before(url);
    keys.push(init!.headers["Idempotency-Key"]);
    return Response.json(status === 200 ? { ok: true, url: "/#page=1" } : { error: "The storage is full." }, { status });
  }) as typeof fetch;
  let closed = 0;
  const screen = show(Scan, { request: {} as object | null, onClose: () => void closed++, onDismiss: () => {}, onOpen: () => {} });
  await screen.settle();
  scanned = { uri: "file:///scan.pdf", name: "scan.pdf", text: "" };
  phone.deleted = [];
  await screen.press("Scan");
  assert.ok(screen.texts().includes("Not saved. The storage is full."), screen.texts().join(" | "));
  await screen.press("Cancel");
  assert.deepEqual([closed, screen.asked(), phone.deleted], [0, "Discard this capture? It hasn’t been saved anywhere yet.", []]);
  await screen.answer("Cancel");
  status = 200;
  await screen.press("Try again");
  assert.deepEqual([keys[1] === keys[0], phone.deleted], [true, ["file:///scan.pdf"]]);
  assert.ok(screen.texts().includes("Saved to Inbox"));
  await screen.press("Done");
  assert.equal(closed, 1);
});
