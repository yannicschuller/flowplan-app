import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { device, disk, insets, openWindow, SERVER } from "./window";
import { load, phone, show } from "./screen";
import { ANSWERS_MS, fileName, madeAt, QUIET_MS, type Downloads } from "../src/downloads";

const NOW = Date.UTC(2026, 10, 3, 9);
beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: NOW });
  Object.assign(device, { answers: true, copy: null, call: "idle" });
  Object.assign(disk, { free: 1e12, broken: false, shared: [], shareWorks: true, sheet: null });
  disk.files.clear();
});
afterEach(() => mock.timers.reset());

const FILE = `${SERVER}/api/files/f1`;
const bytes = (length: number) => Buffer.from(Array.from({ length }, (_, i) => (i * 31 + (i >> 8)) & 255));
const answer = (content: Buffer | ReadableStream, headers: Record<string, string> = {}, status = 200) =>
  new Response(content as unknown as BodyInit, { status, headers: { "content-type": "application/pdf", "content-disposition": "attachment; filename*=UTF-8''Pr%C3%BCfung.pdf", ...headers } });

// The window with a page in it that runs the app's scripts and answers
// fetch() as the test says.
async function open(os: "ios" | "android", respond: (url: string, init: { signal: AbortSignal }) => Promise<Response> | Response) {
  const window = openWindow(os);
  await window.arrives(`${SERVER}/`);
  const posted: { type: string; step?: string; base64?: string }[] = [];
  const asked: string[] = [];
  let listeners: ((event: unknown) => void)[] = [];
  const page: Record<string, unknown> = {
    addEventListener: (_: string, listener: (event: unknown) => void) => listeners.push(listener),
    removeEventListener: (_: string, listener: unknown) => (listeners = listeners.filter((each) => each !== listener)),
    dispatchEvent: (event: unknown) => listeners.forEach((listener) => listener(event)),
    CustomEvent: class {
      detail: unknown;
      constructor(_: string, { detail }: { detail: unknown }) {
        this.detail = detail;
      }
    },
    FileReader: class {
      result = "";
      onload = () => {};
      readAsDataURL = (blob: Blob) => void blob.arrayBuffer().then((data) => ((this.result = `data:;base64,${Buffer.from(data).toString("base64")}`), this.onload()));
    },
    fetch: async (url: string, init: { signal: AbortSignal }) => (asked.push(url), respond(url, init)),
    AbortController,
    Blob,
    Date,
    ReactNativeWebView: {
      postMessage(data: string) {
        posted.push(JSON.parse(data));
        window.web()?.onMessage({ nativeEvent: { data, url: `${SERVER}/` } });
      },
    },
  };
  page.window = page;
  let there = true;
  window.ran.push = (script: string) => (there && script.includes("flowplan:download") && vm.runInNewContext(script, page), 0);
  const { DownloadProgress } = load("../src/screens/DownloadProgress", os) as { DownloadProgress: unknown };
  const { downloads } = window.elements().find((each) => each.props.downloads)!.props as { downloads: Downloads };
  const card = show(DownloadProgress, { downloads, bottom: 0, padding: { left: 0, right: 0, bottom: 0 } });
  const state = () => downloads.snapshot();
  return {
    window,
    posted,
    asked,
    state,
    // The page is replaced: nothing in it runs any more.
    goes: () => void ((there = false), (listeners = [])),
    comes: () => void (there = true),
    // Until it is so (streams take their own time).
    async until(what: () => unknown) {
      for (let i = 0; i < 200 && !what(); i++) await window.settle();
      assert.ok(what(), `waited for: ${what}`);
      await window.settle();
    },
    // What is on the card: its title and lines, and its buttons.
    async card() {
      await card.give({});
      const progress = card.elements().find((each) => "received" in each.props)?.props as { title: string; received: number | null; total: number } | undefined;
      return { progress, texts: card.texts(), buttons: card.elements().flatMap((each) => (each.props.title && each.props.onPress ? [each.props.title] : [])) };
    },
    press: (title: string) => card.give({}).then(() => card.press(title)),
  };
}
const front = () => mock.timers.tick(700);

for (const os of ["ios", "android"] as const)
  test(`${os}: a file link comes in pieces and goes to the share sheet as one file`, async () => {
    const content = bytes(1_300_001);
    const page = await open(os, () => answer(content, { "content-length": String(content.length) }));
    front();
    assert.equal(await page.window.taps(FILE), false);
    await page.until(() => disk.shared.length);
    const [shared] = disk.shared;
    assert.ok(shared.content.equals(content));
    assert.match(shared.uri, /^cache:\/downloads\/[0-9a-z]+-\d+\/Prüfung\.pdf$/);
    // With a type, iOS would name "notes.md" of a text/plain "notes.md.txt".
    assert.equal(shared.mimeType, os === "ios" ? undefined : "application/pdf");
    // Never the whole file in one message, and one at a time.
    const pieces = page.posted.filter((message) => message.step === "piece");
    assert.equal(pieces.length, 4);
    assert.ok(Math.max(...pieces.map((piece) => piece.base64!.length)) <= 512 * 1024);
    assert.equal(page.state(), null);
    // iOS has handed it over; the app Android chose may still read it.
    assert.equal(disk.files.size, os === "ios" ? 0 : 1);
    mock.timers.tick(61 * 60 * 1000);
    openWindow(os);
    assert.equal(disk.files.size, 0);
  });

for (const os of ["ios", "android"] as const)
  test(`${os}: the card lies above the keyboard, which a tap on a file opens`, async (t) => {
    const BAR = 24;
    insets.bottom = BAR;
    t.after(() => void (insets.bottom = 0));
    const window = openWindow(os);
    await window.arrives(`${SERVER}/`);
    const shown = { name: "a.pdf", received: 1, total: 2 };
    const place = () => {
      const { type, props } = window.elements().find((each) => each.props.downloads)!;
      const card = show(type, { ...props, downloads: { subscribe: () => () => {}, snapshot: () => shown } });
      const { bottom, paddingBottom } = Object.assign({}, ...(card.elements()[0].props.style as object[])) as Record<string, number>;
      card.leave();
      return [bottom, paddingBottom - 16];
    };
    assert.deepEqual(place(), [0, BAR]);
    phone.showKeyboard(300);
    await window.settle();
    assert.deepEqual(place(), [os === "ios" ? 300 : 300 + BAR, 0]);
    phone.showKeyboard(0);
    await window.settle();
    assert.deepEqual(place(), [0, BAR]);
  });

test("the window says from the tap on what happens, and Cancel ends it", async () => {
  let more: ReadableStreamDefaultController<Uint8Array>;
  let signal: AbortSignal;
  let respond = (_: Response) => {};
  const page = await open("ios", (_, init) => ((signal = init.signal), new Promise((resolve) => (respond = resolve))));
  front();
  assert.deepEqual((await page.card()).texts, []);
  await page.window.taps(FILE);
  assert.deepEqual(await page.card(), { progress: { title: "Preparing file …", received: null, total: 0 }, texts: [], buttons: ["Cancel"] });
  assert.equal(phone.said.at(-1), "Preparing file …");
  const total = 3 * 1024 * 1024;
  respond(answer(new ReadableStream({ start: (controller) => void (more = controller) }), { "content-length": String(total) }));
  await page.until(() => page.state()?.name);
  more!.enqueue(bytes(400_000));
  await page.until(() => page.state()!.received === 400_000);
  // A slow connection: what has come within a second counts as well.
  mock.timers.tick(1000);
  more!.enqueue(bytes(1000));
  await page.until(() => page.state()!.received === 401_000);
  assert.deepEqual((await page.card()).progress, { title: "Prüfung.pdf", received: 401_000, total });
  const { Progress } = load("../src/screens/Progress") as { Progress: unknown };
  assert.deepEqual(show(Progress, { title: "Prüfung.pdf", received: 1.5 * 1024 * 1024, total }).texts(), ["Prüfung.pdf", "1.5 of 3.0 MB"]);
  await page.press("Cancel");
  assert.deepEqual((await page.card()).buttons, []);
  assert.equal(signal!.aborted, true);
  await page.window.settle();
  assert.equal(disk.files.size, 0);
  assert.deepEqual(disk.shared, []);
  assert.equal(page.state(), null);
});

test("compressed on the way, the length says nothing about the file", async () => {
  const page = await open("ios", () => answer(new ReadableStream({}), { "content-length": "10", "content-encoding": "gzip" }));
  await page.window.taps(FILE);
  await page.until(() => page.state()?.name);
  assert.equal(page.state()!.total, 0);
});

test("what fails is said, leaves nothing behind and can be tried again", async () => {
  const content = bytes(500_000);
  const breaks = () => answer(new ReadableStream({ start: (controller) => (controller.enqueue(bytes(450_000)), void setImmediate(() => controller.error(new Error("connection lost")))) }));
  const cases: [string, () => void, () => Response, string[]][] = [
    ["refused", () => {}, () => answer(bytes(3), {}, 403), ["The file couldn’t be saved"]],
    ["connection lost", () => {}, breaks, ["The file couldn’t be saved", "Prüfung.pdf"]],
    ["not written", () => (disk.broken = true), () => answer(content), ["The file couldn’t be saved", "Prüfung.pdf"]],
    ["too large", () => (disk.free = 100e6), () => answer(content, { "content-length": "90000000" }), ["The file couldn’t be saved", "Prüfung.pdf", "There isn’t enough free storage on this device."]],
    ["full on the way", () => (disk.free = 32e6), () => answer(content), ["The file couldn’t be saved", "Prüfung.pdf", "There isn’t enough free storage on this device."]],
  ];
  for (const [name, breakIt, response, texts] of cases) {
    Object.assign(disk, { free: 1e12, broken: false, shared: [] });
    let respond = response;
    const page = await open("ios", () => respond());
    front();
    breakIt();
    await page.window.taps(FILE);
    await page.until(() => page.state()?.failed);
    const { texts: written, buttons } = await page.card();
    assert.deepEqual(written, texts, name);
    assert.deepEqual(buttons, ["Try again", "Close"], name);
    assert.equal(phone.said.at(-1)!.startsWith("The file couldn’t be saved"), true, name);
    assert.equal(disk.files.size, 0, name);
    Object.assign(disk, { free: 1e12, broken: false });
    respond = () => answer(content);
    await page.press("Try again");
    await page.until(() => disk.shared.length);
    assert.ok(disk.shared[0].content.equals(content), name);
  }
});

test("a page that is gone takes its download with it, a slow one does not", async () => {
  const page = await open("android", () => new Promise(() => {}));
  await page.window.taps(FILE);
  // The answer takes minutes: the page says that it is still there.
  for (let i = 0; i < 20; i++) {
    mock.timers.tick(QUIET_MS);
    await page.window.settle();
  }
  assert.equal(page.state()?.failed, false);
  page.goes();
  mock.timers.tick(QUIET_MS);
  await page.window.settle();
  assert.equal(page.state()?.failed, false);
  mock.timers.tick(ANSWERS_MS);
  await page.window.settle();
  assert.equal(page.state()?.failed, "failed");
  // Closed, once more, and the system ends the page's process.
  await page.press("Close");
  assert.equal(page.state(), null);
  page.comes();
  await page.window.taps(FILE);
  assert.equal(page.state()?.failed, false);
  page.goes();
  await page.window.processEnds();
  assert.equal(page.state()?.failed, "failed");
});

test("a second tap changes nothing; another file waits for its turn", async () => {
  const waiting: ((response: Response) => void)[] = [];
  const page = await open("ios", () => new Promise((resolve) => waiting.push(resolve)));
  front();
  await page.window.taps(FILE);
  await page.window.taps(FILE);
  await page.window.taps(`${SERVER}/api/files/f2`);
  assert.deepEqual(page.asked, [FILE]);
  waiting[0](answer(bytes(10)));
  await page.until(() => waiting[1]);
  assert.equal(disk.shared.length, 1);
  assert.deepEqual(page.asked, [FILE, `${SERVER}/api/files/f2`]);
  waiting[1](answer(bytes(20)));
  await page.until(() => disk.shared.length === 2);
  assert.deepEqual(disk.shared.map(({ content }) => content.length), [10, 20]);
});

test("one share sheet at a time: a file that is there meanwhile waits for it", async () => {
  const page = await open("ios", () => answer(bytes(10)));
  await page.window.taps(FILE);
  await page.window.taps(`${SERVER}/api/files/f2`);
  await page.until(() => page.asked.length === 2);
  // Both are complete before the app is in front.
  await page.until(() => disk.files.size === 2);
  let close = () => {};
  disk.sheet = new Promise((resolve) => (close = resolve));
  front();
  await page.window.settle();
  assert.equal(disk.shared.length, 1);
  // The app's state changes under the open sheet (the control centre).
  device.go("inactive");
  device.go("active");
  front();
  await page.window.settle();
  assert.equal(disk.shared.length, 1);
  assert.equal(page.state()?.failed, false);
  close();
  await page.until(() => disk.shared.length === 2);
  assert.notEqual(disk.shared[0].uri, disk.shared[1].uri);
  // One that never says it is closed holds nothing up: the person taps again.
  disk.sheet = new Promise(() => {});
  for (const id of ["f3", "f4"]) {
    await page.window.taps(`${SERVER}/api/files/${id}`);
    await page.until(() => disk.files.size === (id === "f3" ? 1 : 2));
  }
  await page.until(() => disk.shared.length === 4);
  // So does a button of the card, for the next export.
  for (const shared of [4, 5]) {
    await page.window.says({ type: "saveFile", name: "Budget.csv", base64: "AAAA", mime: "text/csv" });
    assert.equal(disk.shared.length, shared);
    if (shared === 4) await page.press("Cancel");
  }
});

test("the share sheet waits behind the lock and until the app is back", async () => {
  const page = await open("android", () => answer(bytes(10)));
  front();
  await page.window.give({ active: false });
  await page.window.taps(FILE);
  await page.until(() => page.state()?.received === 10);
  await page.window.give({ active: true });
  device.go("background");
  front();
  assert.equal(disk.shared.length, 0);
  device.go("active");
  assert.equal(disk.shared.length, 0, "the app's own sheet slides away first");
  front();
  await page.window.settle();
  assert.equal(disk.shared.length, 1);
  assert.equal(page.state(), null);
});

test("a share sheet that does not open is said; the file is not loaded again for it", async () => {
  const page = await open("ios", () => answer(bytes(10)));
  front();
  disk.shareWorks = false;
  await page.window.taps(FILE);
  await page.until(() => page.state()?.failed);
  disk.shareWorks = true;
  await page.press("Try again");
  await page.until(() => disk.shared.length);
  assert.equal(page.asked.length, 1);
  assert.equal(disk.files.size, 0);
});

test("an export the page has made goes the same way", async () => {
  const page = await open("ios", () => answer(bytes(1)));
  front();
  const hands = (name: string) => page.window.says({ type: "saveFile", name, base64: bytes(50).toString("base64"), mime: "text/csv" });
  await hands("Budget.csv");
  await page.until(() => disk.shared.length);
  assert.ok(disk.shared[0].content.equals(bytes(50)));
  assert.match(disk.shared[0].uri, /\/Budget\.csv$/);
  disk.broken = true;
  await hands("../a/b.csv");
  await page.until(() => page.state()?.failed);
  assert.deepEqual((await page.card()).texts, ["The file couldn’t be saved", ".._a_b.csv"]);
  disk.broken = false;
  await page.press("Try again");
  await page.until(() => disk.shared.length === 2);
  assert.deepEqual(page.asked, []);
});

test("another instance in the window: nothing of the last one goes on", async () => {
  const page = await open("ios", () => new Promise(() => {}));
  await page.window.taps(FILE);
  assert.ok(page.state());
  await page.window.give({ server: "https://other.example", profile: "p2" });
  assert.equal(page.state(), null);
});

test("names are names, never paths; a folder says when it was made", () => {
  assert.deepEqual(["a/b:c.pdf", "..", " ", "", undefined, "x".repeat(300)].map(fileName), ["a_b_c.pdf", "download", "download", "download", "download", "x".repeat(200)]);
  // Android's 255 bytes, whole characters, and the ending stays.
  for (const char of ["x", "ü", "計", "😀"]) {
    const long = fileName(`${char.repeat(300)}.pdf`);
    assert.ok(Buffer.byteLength(long) <= 200 && Buffer.byteLength(long) > 190, long);
    assert.match(long, new RegExp(`^(${char})+\\.pdf$`, "u"));
  }
  assert.equal(madeAt(`${NOW.toString(36)}-12`), NOW);
  for (const other of ["", "x", "Prüfung.pdf", ".DS_Store"]) assert.equal(madeAt(other), null);
});
