// Captures waiting on the device (src/capture-queue.ts, flowplan#1042):
// kept when Save gets no answer, sent in order once online with the key
// they got when captured, refused ones kept as failed.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CaptureQueue,
  MAX_QUEUE,
  failedOf,
  outcomeOf,
  parseQueue,
  parseTargetCache,
  queueable,
  queuedRequest,
  sendCapture,
  serializeQueue,
  serializeTargetCache,
  waitingOf,
  withCurrentToken,
  type QueuedCapture,
  type QueueFiles,
} from "../src/capture-queue";
import { captureRequest, widgetAction, type ApiResult } from "../src/widgets/api";
import { newIdempotencyKey } from "../src/idempotency";
import { load, stubs } from "./screen";

const TARGET = { id: "0f8fad5b-d9cb-469f-a165-70867728950e", name: "Inbox", kind: "database" };
const OTHER = { id: "7c9e6679-7425-40de-944b-e07fc1f90ae7", name: "Backlog", kind: "database" };
const capture = (title: string, extra: Partial<QueuedCapture> = {}): QueuedCapture => ({
  key: newIdempotencyKey(),
  at: 1,
  mode: "task",
  target: TARGET,
  title,
  text: "",
  dueToday: true,
  today: "2026-12-10",
  zone: "Europe/Berlin",
  locale: "de",
  ...extra,
});

// The queue's files in memory.
function memoryFiles() {
  const stored = new Map<string, string>();
  const kept: string[] = [];
  const dropped: string[] = [];
  const files: QueueFiles = {
    read: async (profile) => stored.get(profile) ?? null,
    write: async (profile, text) => {
      if (text === null) stored.delete(profile);
      else stored.set(profile, text);
    },
    keep: async (profile, key, file) => {
      const uri = `queue/${profile}/${key}-${file.name}`;
      kept.push(uri);
      return { ...file, uri };
    },
    drop: async (_profile, file) => {
      dropped.push(file.uri);
    },
  };
  return { files, stored, kept, dropped };
}

// The instance: answers in turn per call ("network": no answer).
type Answer = ApiResult<{ url?: string }> | "network";
function fakeSender(answers: Answer[]) {
  const calls: { profile: string; key: string; title: string; target: string }[] = [];
  const send = async (profile: string, item: QueuedCapture): Promise<ApiResult<{ url?: string }>> => {
    calls.push({ profile, key: item.key, title: item.title, target: item.target.id });
    const answer = answers[Math.min(calls.length - 1, answers.length - 1)];
    if (answer === "network") return { ok: false, status: 0, error: "", detail: "network" };
    return answer;
  };
  return { calls, send };
}
const ok = (url = "/#page=p"): Answer => ({ ok: true, value: { url } });
const refused = (status: number, error: string): Answer => ({ ok: false, status, error });

test("Save without an answer is kept; a refusal or a sign-out is not", () => {
  assert.equal(queueable({ ok: false, status: 0, error: "", detail: "Network request failed" }), true);
  for (const status of [502, 503, 504]) assert.equal(queueable({ ok: false, status, error: "" }), true, String(status));
  for (const status of [400, 403, 404, 409, 422, 500]) assert.equal(queueable({ ok: false, status, error: "x" }), false, String(status));
  assert.equal(queueable({ ok: false, signedOut: true }), false);
  assert.equal(queueable({ ok: true, value: {} }), false);
  // In the queue: a 4xx is a refusal, the rest waits.
  assert.equal(outcomeOf({ ok: true, value: {} }), "sent");
  assert.equal(outcomeOf({ ok: false, signedOut: true }), "signedOut");
  for (const status of [400, 403, 404, 410, 413, 422]) assert.equal(outcomeOf({ ok: false, status, error: "" }), "refused", String(status));
  for (const status of [0, 408, 409, 429, 500, 502, 503, 504]) assert.equal(outcomeOf({ ok: false, status, error: "" }), "wait", String(status));
});

test("queued when offline: kept per profile with its key, sent once online", async () => {
  const { files, stored } = memoryFiles();
  const instance = fakeSender(["network", ok("/#page=a")]);
  const queue = new CaptureQueue(files, instance.send);
  const item = capture("Call Anna tomorrow 3pm");
  assert.equal(await queue.add("p1", item), true);
  // Save again with the same draft: still one.
  assert.equal(await queue.add("p1", item), true);
  assert.equal((await queue.items("p1")).length, 1);
  assert.deepEqual(await queue.items("p2"), []);
  assert.equal(parseQueue(stored.get("p1"))[0].key, item.key);

  // Still offline: kept, the run stops.
  const offline = await queue.flush("p1");
  assert.equal(offline.stopped, "wait");
  assert.equal((await queue.items("p1")).length, 1);

  // Online: sent and gone, its address reported.
  const changes: string[][] = [];
  queue.onChange((_profile, _items, sent) => changes.push(sent.map((each) => each.key)));
  const online = await queue.flush("p1");
  assert.deepEqual(online, { sent: [{ key: item.key, url: "/#page=a" }], refused: [], stopped: null });
  assert.deepEqual(await queue.items("p1"), []);
  assert.equal(stored.has("p1"), false);
  assert.deepEqual(changes, [[item.key]]);
});

test("sent in order; no answer stops the run so nothing overtakes", async () => {
  const { files } = memoryFiles();
  const instance = fakeSender([ok(), "network", ok(), ok()]);
  const queue = new CaptureQueue(files, instance.send);
  const [a, b, c] = [capture("A"), capture("B"), capture("C")];
  for (const item of [a, b, c]) await queue.add("p1", item);
  const first = await queue.flush("p1");
  assert.deepEqual(first.sent.map((each) => each.key), [a.key]);
  assert.equal(first.stopped, "wait");
  // B had no answer: C was not tried.
  assert.deepEqual(instance.calls.map((call) => call.title), ["A", "B"]);
  assert.deepEqual((await queue.items("p1")).map((each) => each.title), ["B", "C"]);
  await queue.flush("p1");
  assert.deepEqual(instance.calls.map((call) => call.title), ["A", "B", "B", "C"]);
  assert.deepEqual(await queue.items("p1"), []);
});

test("the same Idempotency-Key on every retry, the one made at capture time", async () => {
  const { files } = memoryFiles();
  const instance = fakeSender(["network", "network", { ok: false, status: 503, error: "" }, ok()]);
  const queue = new CaptureQueue(files, instance.send);
  const item = capture("Buy milk");
  await queue.add("p1", item);
  for (let i = 0; i < 4; i++) await queue.flush("p1");
  assert.equal(instance.calls.length, 4);
  assert.deepEqual(new Set(instance.calls.map((call) => call.key)), new Set([item.key]));
  // Signed out meanwhile: kept, and the same key once signed in again.
  const again = fakeSender([{ ok: false, signedOut: true }, ok()]);
  const second = new CaptureQueue(memoryFiles().files, again.send);
  const other = capture("Later");
  await second.add("p1", other);
  assert.equal((await second.flush("p1")).stopped, "signedOut");
  assert.equal((await second.items("p1")).length, 1);
  await second.flush("p1");
  assert.deepEqual(
    again.calls.map((call) => call.key),
    [other.key, other.key],
  );
});

test("the request is the sheet's, with the day, zone and language of the capture", async () => {
  const item = capture("Call Anna tomorrow 3pm", { text: "about the price" });
  const sheet = captureRequest({
    mode: "task",
    targetId: TARGET.id,
    title: item.title,
    text: item.text,
    dueToday: true,
    today: "2026-12-10",
    shorthand: { locale: "de", zone: "Europe/Berlin" },
  });
  assert.deepEqual(queuedRequest(item), { action: sheet.action, body: sheet.body });
  assert.equal(queuedRequest(item).body.due, "2026-12-10");
  assert.equal(queuedRequest(item).body.today, "2026-12-10");
  assert.equal(queuedRequest(item).body.zone, "Europe/Berlin");
  assert.equal(queuedRequest({ ...item, mode: "note", dueToday: false }).action, "capture.note");
  // On the wire: the key as the Idempotency-Key header.
  const sent: Record<string, string>[] = [];
  const fetcher = async (_url: string, init: { headers: Record<string, string> }) => {
    sent.push(init.headers);
    return { status: 200, ok: true, json: async () => ({ ok: true, action: "capture.task", url: "/#page=x" }) };
  };
  const { action, body } = queuedRequest(item);
  await widgetAction({ server: "https://flowplan.example", token: "t", lang: "de" }, action, body, fetcher, item.key);
  assert.equal(sent[0]["Idempotency-Key"], item.key);
});

test("4xx kept as failed: the others go on; another target or discard", async () => {
  const { files, dropped } = memoryFiles();
  const instance = fakeSender([refused(404, "The page no longer exists."), ok(), ok()]);
  const queue = new CaptureQueue(files, instance.send);
  const [a, b] = [capture("A"), capture("B")];
  await queue.add("p1", a);
  await queue.add("p1", b);
  const result = await queue.flush("p1");
  assert.deepEqual(result.refused, [a.key]);
  assert.deepEqual(result.sent.map((each) => each.key), [b.key]);
  const items = await queue.items("p1");
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].failed, { status: 404, error: "The page no longer exists." });
  assert.deepEqual(failedOf(items).map((each) => each.key), [a.key]);
  assert.deepEqual(waitingOf(items), []);
  // A later run does not send it again.
  await queue.flush("p1");
  assert.equal(instance.calls.length, 2);
  // "Save elsewhere": waits again, same key, the new target.
  await queue.retarget("p1", a.key, OTHER);
  assert.equal((await queue.items("p1"))[0].failed, undefined);
  await queue.flush("p1");
  assert.deepEqual(instance.calls[2], { profile: "p1", key: a.key, title: "A", target: OTHER.id });
  assert.deepEqual(await queue.items("p1"), []);

  // "Discard": gone with its file.
  const photo = capture("", { mode: "photo", file: { uri: "file:///cache/ImagePicker/x.jpg", name: "x.jpg", type: "image/jpeg" } });
  const refusing = new CaptureQueue(files, fakeSender([refused(403, "No permission.")]).send);
  await refusing.add("p1", photo);
  await refusing.flush("p1");
  assert.equal(failedOf(await refusing.items("p1")).length, 1);
  await refusing.discard("p1", photo.key);
  assert.deepEqual(await refusing.items("p1"), []);
  assert.deepEqual(dropped, [`queue/p1/${photo.key}-x.jpg`]);
});

test("photos and voice memos wait as the queue's own copy", async () => {
  const { files, kept, dropped } = memoryFiles();
  const instance = fakeSender(["network", ok()]);
  const queue = new CaptureQueue(files, instance.send);
  const voice = capture("", { mode: "voice", dueToday: false, file: { uri: "file:///cache/rec.m4a", name: "voice-1.m4a", type: "audio/m4a" } });
  await queue.add("p1", voice);
  assert.deepEqual(kept, [`queue/p1/${voice.key}-voice-1.m4a`]);
  assert.equal((await queue.items("p1"))[0].file?.uri, kept[0]);
  await queue.flush("p1");
  await queue.flush("p1");
  assert.deepEqual(dropped, kept);
});

const memo = (name: string) => capture("", { mode: "voice", dueToday: false, file: { uri: `file:///cache/${name}`, name, type: "audio/m4a" } });

test("every kind of capture goes where it belongs, with the key it got when it was captured", async (t) => {
  const before = globalThis.fetch;
  t.after(() => void (globalThis.fetch = before));
  const calls: { path: string; key?: string; fields: Record<string, unknown> }[] = [];
  globalThis.fetch = (async (url: string, init: { headers: Record<string, string>; body: FormData | string }) => {
    const fields = typeof init.body === "string" ? JSON.parse(init.body) : Object.fromEntries([...init.body.entries()].filter(([name]) => name !== "file"));
    calls.push({ path: new URL(url).pathname, key: init.headers["Idempotency-Key"], fields });
    return Response.json({ ok: true, url: "/#page=p" });
  }) as unknown as typeof fetch;
  const connection = { server: "https://flowplan.example", token: "t", lang: "en" };
  const file = { uri: "file:///x", name: "Invoice.pdf", type: "application/pdf" };
  const row = "6c2d3e4f-1a2b-4c3d-8e9f-0a1b2c3d4e5f";
  const items = [
    capture("Note", { mode: "note" }),
    memo("voice.m4a"),
    capture("Scan 1", { mode: "scan", text: "recognised", target: { ...TARGET, kind: "entry", rowId: row }, file }),
    capture("Invoice", { mode: "import", file }),
  ];
  // As it is read back from the device: a scan for a record stays with it.
  for (const item of parseQueue(serializeQueue(items))) assert.deepEqual(await sendCapture(connection, item), { ok: true, value: { ok: true, url: "/#page=p" } });
  const [action, save] = ["/api/mobile/widgets/action", "/api/mobile/capture/save"];
  assert.deepEqual(calls.map((call) => [call.path, call.key]), [action, action, save, save].map((path, i) => [path, items[i].key]));
  assert.equal(calls[1].fields.type, "voice");
  assert.deepEqual(calls[2].fields, { targetId: TARGET.id, rowId: row, place: "append", scan: "1", title: "Scan 1", recognized: "recognised" });
  assert.deepEqual(calls[3].fields, { targetId: TARGET.id, place: "append", title: "Invoice" });
});

test("a file that breaks off halfway holds up nothing else, and goes last the next time", async () => {
  const slow: Answer = { ok: false, status: 0, error: "", detail: "timeout (120 s)", begun: true };
  // 500: the instance fails at this one, each time it is sent.
  for (const held of [slow, refused(409, ""), refused(500, "Error"), refused(504, "")]) {
    const { files } = memoryFiles();
    const instance = fakeSender([ok(), held, ok(), ok(), ok()]);
    const queue = new CaptureQueue(files, instance.send);
    const long = memo("long.m4a");
    for (const item of [capture("A"), long, capture("B")]) await queue.add("p1", item);
    const first = await queue.flush("p1");
    assert.deepEqual([first.sent.length, first.stopped], [2, null]);
    assert.deepEqual(instance.calls.map((call) => call.title), ["A", "", "B"]);
    // Not in the way of the next note; the same key when its turn comes.
    const left = await queue.items("p1");
    assert.deepEqual(left.map((item) => item.key), [long.key]);
    assert.equal(queue.behind(left), false);
    await queue.add("p1", capture("C"));
    await queue.flush("p1");
    assert.deepEqual(instance.calls.slice(3).map((call) => call.title || call.key), ["C", long.key]);
    assert.deepEqual(await queue.items("p1"), []);
  }
  // No connection at all, or the instance restarts: everything waits, in its
  // order.
  for (const answer of ["network", refused(502, ""), refused(503, "")] as Answer[]) {
    const offline = fakeSender([answer]);
    const queue = new CaptureQueue(memoryFiles().files, offline.send);
    for (const item of [memo("a.m4a"), capture("B")]) await queue.add("p1", item);
    assert.equal((await queue.flush("p1")).stopped, "wait");
    assert.equal(offline.calls.length, 1);
    assert.equal(queue.behind(await queue.items("p1")), true);
  }
});

test("discarded while it waits or is on its way: the upload ends, and the others go on", async () => {
  const { files, dropped } = memoryFiles();
  const titles: string[] = [];
  const ended: string[] = [];
  let begun = () => {};
  const queue = new CaptureQueue(files, (_profile, item, _onProgress, stop) => {
    titles.push(item.title || item.key);
    if (!item.file) return Promise.resolve({ ok: true, value: {} });
    return new Promise((resolve) => {
      stop!.addEventListener("abort", () => (ended.push(item.key), resolve({ ok: false, status: 0, error: "", begun: true })));
      begun();
    });
  });
  const outcomes: string[] = [];
  queue.onOutcome((_profile, outcome) => void outcomes.push(outcome));
  const long = memo("long.m4a"),
    never = capture("Never");
  for (const item of [long, never, capture("B")]) await queue.add("p1", item);
  await queue.discard("p1", never.key);
  const uploading = new Promise<void>((resolve) => (begun = resolve));
  const run = queue.flush("p1");
  await uploading;
  // A registration waits for it only as long as it is wanted.
  const settled = queue.settled("p1");
  await queue.discard("p1", long.key);
  const { sent, stopped } = await run;
  await settled;
  assert.deepEqual([ended, sent.length, stopped], [[long.key], 1, null]);
  assert.deepEqual(titles, [long.key, "B"]);
  assert.deepEqual(outcomes, ["sent"], "nothing is left to try again");
  assert.deepEqual(await queue.items("p1"), []);
  assert.equal(dropped.length, 1);
  assert.match(dropped[0], new RegExp(long.key));

  // It arrived all the same: nobody is told "Saved to".
  let arrive: (answer: ApiResult<{ url?: string }>) => void = () => {};
  const late = new CaptureQueue(memoryFiles().files, () => new Promise((resolve) => (arrive = resolve)));
  const told: unknown[] = [];
  await late.add("p1", never);
  late.onChange((_profile, _items, arrived) => void told.push(...arrived));
  const other = late.flush("p1");
  await new Promise((resolve) => setImmediate(resolve));
  await late.discard("p1", never.key);
  arrive({ ok: true, value: { url: "/#page=p" } });
  assert.deepEqual(await other, { sent: [], refused: [], stopped: null });
  assert.deepEqual(told, []);
});

test("a file goes only once the list without it is written: the app may end in between", async () => {
  for (const end of ["sent", "discarded", "gone"]) {
    const { files, stored } = memoryFiles();
    const listed: number[] = [];
    const queue = new CaptureQueue({ ...files, drop: async (profile) => void listed.push(parseQueue(stored.get(profile)).length) }, fakeSender([ok()]).send);
    const long = memo("long.m4a");
    await queue.add("p1", long);
    if (end === "sent") await queue.flush("p1");
    else if (end === "discarded") await queue.discard("p1", long.key);
    else await queue.forget("p1");
    assert.deepEqual(listed, [0], end);
  }
});

test("without room for the list a capture does not count as kept; one that arrived is not sent again", async () => {
  const { files, stored, kept, dropped } = memoryFiles();
  let room = true;
  const instance = fakeSender([ok()]);
  const queue = new CaptureQueue({ ...files, write: async (profile, text) => (room ? files.write(profile, text) : Promise.reject(new Error("No space left on device"))) }, instance.send);
  const first = memo("first.m4a");
  await queue.add("p1", first);
  room = false;
  // The sheet then sends it itself, or says that it was not saved.
  assert.equal(await queue.sendNow("p1", memo("second.m4a")), null);
  await assert.rejects(queue.add("p1", capture("Note")));
  assert.equal(instance.calls.length, 0);
  assert.deepEqual([(await queue.items("p1")).map((item) => item.key), dropped], [[first.key], [kept[1]]]);
  assert.deepEqual(parseQueue(stored.get("p1")).map((item) => item.key), [first.key]);
  assert.equal((await queue.flush("p1")).sent.length, 1);
  assert.equal((await queue.flush("p1")).sent.length, 0);
  assert.deepEqual([instance.calls.length, dropped.at(-1)], [1, kept[0]]);
});

// The queue's files as the app has them (src/native/capture-queue.ts).
test("on the device: the app's folder may move, and the list may break off while it is written", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "captures-"));
  const before = { fetch: globalThis.fetch, FormData: globalThis.FormData, files: stubs["expo-file-system"] };
  t.after(() => {
    globalThis.fetch = before.fetch;
    globalThis.FormData = before.FormData;
    stubs["expo-file-system"] = before.files;
    rmSync(root, { recursive: true });
  });
  let full = false;
  let locked = false;
  const path = (parts: (string | { uri: string })[]) => join(...parts.map((part) => (typeof part === "string" ? part : part.uri).replace("file://", "")));
  class Entry {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = `file://${path(parts)}`;
    }
    get at() {
      return path([this]);
    }
    get exists() {
      return existsSync(this.at);
    }
    delete = () => rmSync(this.at, { recursive: true });
  }
  class File extends Entry {
    create = () => writeFileSync(this.at, "");
    textSync = () => {
      if (locked) throw new Error("Operation not permitted");
      return readFileSync(this.at, "utf8");
    };
    // Without room: emptied, and not written.
    writeSync = (text: string) => {
      writeFileSync(this.at, full ? text.slice(0, 5) : text);
      if (full) throw new Error("No space left on device");
    };
    copy = async (to: Entry) => copyFileSync(this.at, to.at);
    moveSync = (to: Entry) => renameSync(this.at, to.at);
  }
  const Paths = { document: `file://${root}/one` };
  mkdirSync(join(root, "one"));
  writeFileSync(join(root, "rec.m4a"), "sound");
  stubs["expo-file-system"] = { File, Paths, Directory: class extends Entry {
    create = () => mkdirSync(this.at, { recursive: true });
  } };
  stubs["/network-changes"] = { onNetworkChange: () => () => {}, networkConnected: () => true };
  stubs["/store"] = { store: { profiles: () => ({ profiles: [{ id: "p1" }] }) } };
  stubs["/suite"] = { connectionFor: () => ({ server: "https://flowplan.example", token: "t", lang: "en" }), refreshSuite: async () => {} };
  const sent: unknown[] = [];
  let online = false;
  globalThis.FormData = class {
    append = (name: string, value: unknown) => void (name === "file" && sent.push((value as { uri: string }).uri));
  } as unknown as typeof FormData;
  globalThis.fetch = (async () => {
    if (!online) throw new Error("offline");
    return Response.json({ ok: true, url: "/#page=p" });
  }) as unknown as typeof fetch;
  // The app starts.
  const start = () => load("../src/native/capture-queue").captureQueue as CaptureQueue;
  const folder = () => join(path([Paths.document]), "capture-queue/p1");

  const long = memo("rec.m4a");
  long.file!.uri = `file://${root}/rec.m4a`;
  let queue = start();
  assert.equal((await queue.sendNow("p1", long))?.ok, false);
  const copy = `${long.key}-rec.m4a`;
  assert.deepEqual(readdirSync(folder()).sort(), [copy, "queue.json"].sort());

  // No room: the list as it was is still there after the app has ended.
  full = true;
  await assert.rejects(queue.add("p1", capture("Note")));
  full = false;
  queue = start();
  assert.deepEqual((await queue.items("p1")).map((item) => item.key), [long.key]);
  // Started before the first unlock: not taken for empty, and not overwritten.
  locked = true;
  queue = start();
  assert.deepEqual(await queue.items("p1"), []);
  await assert.rejects(queue.add("p1", capture("Note")));
  locked = false;
  assert.deepEqual((await queue.items("p1")).map((item) => item.key), [long.key]);
  // Ended while the new list takes the old one's place.
  renameSync(join(folder(), "queue.json"), join(folder(), "queue.next.json"));
  queue = start();
  assert.deepEqual((await queue.items("p1")).map((item) => item.key), [long.key]);

  // An update of the app on the iPhone: another folder, with everything in it.
  renameSync(join(root, "one"), join(root, "two"));
  Paths.document = `file://${root}/two`;
  online = true;
  sent.length = 0;
  queue = start();
  assert.equal((await queue.flush("p1")).sent.length, 1);
  assert.deepEqual(sent, [`file://${root}/two/capture-queue/p1/${copy}`]);
  assert.deepEqual(readdirSync(folder()), []);

  // A copy that is gone is not in the way of the note after it.
  const lost = memo("rec.m4a");
  lost.file!.uri = `file://${root}/rec.m4a`;
  await queue.add("p1", lost);
  rmSync(join(folder(), `${lost.key}-rec.m4a`));
  const note = capture("Note");
  await queue.add("p1", note);
  assert.deepEqual((await queue.flush("p1")).sent.map((each) => each.key), [note.key]);
  assert.equal(sent.length, 1);
});

test("a photo, memo or scan is on the device before it is sent, and until it arrived", async () => {
  const { files, stored, kept, dropped } = memoryFiles();
  let answers: Answer[] = [];
  const seen: { stored: number; uri?: string }[] = [];
  const queue = new CaptureQueue(files, async (profile, item, onProgress) => {
    seen.push({ stored: parseQueue(stored.get(profile)).length, uri: item.file?.uri });
    for (const sent of [0, 1, 500, 509, 1000]) onProgress?.(sent, 1000);
    const answer = answers.shift()!;
    return answer === "network" ? { ok: false, status: 0, error: "" } : answer;
  });
  const progress: (number | null)[] = [];
  queue.onProgress((_profile, _key, percent) => progress.push(percent));
  // Arrived: its address, and nothing of it stays.
  answers = [ok("/#page=memo")];
  assert.deepEqual(await queue.sendNow("p1", memo("one.m4a")), { ok: true, value: { url: "/#page=memo" } });
  assert.deepEqual(seen, [{ stored: 1, uri: kept[0] }]);
  assert.deepEqual([await queue.items("p1"), dropped], [[], kept]);
  assert.deepEqual(progress, [0, 50, 100, null]);
  // No answer, or signed out: it waits. The next run sends it with its key.
  for (const answer of ["network", { ok: false, signedOut: true }] as Answer[]) {
    const scan = capture("Contract", { mode: "scan", text: "recognised", file: { uri: "file:///cache/Scan.pdf", name: "Scan.pdf", type: "application/pdf" } });
    answers = [answer, ok()];
    assert.equal((await queue.sendNow("p1", scan))?.ok, false);
    // Written down so that it is still there after the app has ended.
    assert.deepEqual(parseQueue(stored.get("p1")).map((item) => [item.key, item.mode, item.text]), [[scan.key, "scan", "recognised"]]);
    assert.deepEqual((await queue.flush("p1")).sent.map((each) => each.key), [scan.key]);
  }
  // Refused: kept, for another target or "Discard".
  answers = [refused(413, "At most 10 MB per file.")];
  await queue.sendNow("p1", memo("large.m4a"));
  assert.deepEqual(failedOf(await queue.items("p1")).map((item) => item.failed?.error), ["At most 10 MB per file."]);
});

test("a file on its way is not sent a second time by a run, and no note waits for it", async () => {
  const { files } = memoryFiles();
  let arrive: (answer: ApiResult<{ url?: string }>) => void = () => {};
  const titles: string[] = [];
  const queue = new CaptureQueue(files, (_profile, item) => {
    titles.push(item.title || item.key);
    return item.file ? new Promise((resolve) => (arrive = resolve)) : Promise.resolve({ ok: true, value: {} });
  });
  const long = memo("long.m4a");
  const sent = queue.sendNow("p1", long);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(queue.behind(await queue.items("p1")), false);
  const run = queue.flush("p1");
  await new Promise((resolve) => setImmediate(resolve));
  arrive({ ok: true, value: { url: "/#page=memo" } });
  assert.equal((await sent)?.ok, true);
  assert.deepEqual((await run).sent, [{ key: long.key, url: "/#page=memo" }]);
  assert.deepEqual(titles, [long.key]);
  // Without room it is not sent from here: the sheet sends it as it is.
  const full = new CaptureQueue({ ...files, keep: () => Promise.reject(new Error("No space left on device")) }, async () => assert.fail("sent"));
  assert.equal(await full.sendNow("p1", memo("more.m4a")), null);
  assert.deepEqual(await full.items("p1"), []);
});

// The test of 1 January 2027, findings 1 and 2: the registration at the app's
// start ended the token of the upload that had just begun.
test("a registration waits for what the instance may have got already", async (t) => {
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const state = (done: Promise<void>) => {
    const seen = { done: false };
    void done.then(() => (seen.done = true));
    return seen;
  };
  const { files } = memoryFiles();
  const answers: ((answer: ApiResult<{ url?: string }>) => void)[] = [];
  const queue = new CaptureQueue(files, () => new Promise((resolve) => answers.push(resolve)));
  // Nothing waits: at once.
  await queue.settled("p1");
  const photo = capture("", { mode: "photo", file: { uri: "tmp/a.jpg", name: "a.jpg", type: "image/jpeg" } });
  await queue.add("p1", photo);
  const held = state(queue.settled("p1", 60_000));
  const run = queue.flush("p1");
  await settle();
  // On its way for minutes: still held.
  mock.timers.tick(600_000);
  await settle();
  assert.equal(held.done, false);
  answers[0]({ ok: true, value: { url: "/#page=p" } });
  await run;
  await settle();
  assert.equal(held.done, true);

  // No answer: for the time of a few more tries, then the registration goes.
  await queue.add("p1", capture("Note"));
  const waiting = state(queue.settled("p1", 60_000));
  const second = queue.flush("p1");
  await settle();
  answers[1]({ ok: false, status: 409, error: "" });
  await second;
  await settle();
  assert.equal(waiting.done, false);
  assert.equal(await queue.left("p1"), true);
  mock.timers.tick(60_000);
  await settle();
  assert.equal(waiting.done, true);
  // And does not wait for the same one again.
  const again = state(queue.settled("p1", 60_000));
  await settle();
  assert.equal(again.done, true);
});

test("a refused token holds no registration up, and is not tried again without one", async () => {
  const { files } = memoryFiles();
  const instance = fakeSender([{ ok: false, signedOut: true }, ok()]);
  const queue = new CaptureQueue(files, instance.send);
  const outcomes: string[] = [];
  queue.onOutcome((profile, outcome) => outcomes.push(`${profile} ${outcome}`));
  await queue.add("p1", capture("Note"));
  const held = queue.settled("p1");
  assert.equal((await queue.flush("p1")).stopped, "signedOut");
  await held;
  assert.equal(await queue.left("p1"), false);
  // Registered: sent.
  await queue.flush("p1");
  assert.deepEqual(outcomes, ["p1 signedOut", "p1 sent"]);
  assert.deepEqual(await queue.items("p1"), []);
});

test("a token replaced while a capture was on its way: once more with the new one", async () => {
  const connection = (token: string) => ({ server: "https://f.example", token, lang: "de" });
  let now: ReturnType<typeof connection> | null = connection("old");
  const tokens: string[] = [];
  const send = async ({ token }: { token: string }): Promise<ApiResult<string>> => {
    tokens.push(token);
    if (token !== "old") return { ok: true, value: token };
    now = connection("new");
    return { ok: false, signedOut: true };
  };
  assert.deepEqual(await withCurrentToken(() => now, send), { ok: true, value: "new" });
  // The same token refused, or none any more: signed out.
  const refuse = async ({ token }: { token: string }): Promise<ApiResult<string>> => (tokens.push(token), { ok: false, signedOut: true });
  assert.deepEqual(await withCurrentToken(() => now, refuse), { ok: false, signedOut: true });
  now = null;
  assert.deepEqual(await withCurrentToken(() => now, refuse), { ok: false, signedOut: true });
  assert.deepEqual(tokens, ["old", "new", "new"]);
});

test("one run at a time; a profile that is gone takes its queue along", async () => {
  const { files, stored } = memoryFiles();
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  let calls = 0;
  const queue = new CaptureQueue(files, async () => {
    calls++;
    await gate;
    return { ok: true, value: {} };
  });
  await queue.add("p1", capture("A"));
  const one = queue.flush("p1");
  const two = queue.flush("p1");
  release();
  await Promise.all([one, two]);
  assert.equal(calls, 1);
  await queue.add("p2", capture("B"));
  assert.equal(stored.has("p2"), true);
  await queue.forget("p2");
  assert.equal(stored.has("p2"), false);
  assert.deepEqual(await queue.items("p2"), []);
});

test("the stored queue and targets are read carefully", () => {
  const item = capture("A");
  assert.deepEqual(parseQueue(serializeQueue([item])), [item]);
  assert.equal(serializeQueue([]), null);
  for (const raw of [null, "", "{", "{}", '[{"key":"x"}]', JSON.stringify([{ ...item, target: { id: "../x" } }]), JSON.stringify([{ ...item, title: "", text: "" }]), JSON.stringify([{ ...item, mode: "photo" }])])
    assert.deepEqual(parseQueue(raw), [], String(raw));
  // Twice the same key: once.
  assert.equal(parseQueue(JSON.stringify([item, item])).length, 1);
  assert.equal(parseQueue(JSON.stringify(Array.from({ length: MAX_QUEUE + 5 }, (_, i) => capture(`#${i}`)))).length, MAX_QUEUE);
  // "Save to" offline: the list and the default as loaded last.
  const cache = { choices: [{ ...TARGET, inbox: true }, { ...OTHER, space: "Work" }], fallback: TARGET };
  assert.deepEqual(parseTargetCache(serializeTargetCache(cache)), cache);
  assert.deepEqual(parseTargetCache('{"choices":[{"id":"x","name":"y"}],"fallback":{"id":"../"}}'), { choices: [], fallback: null });
  assert.deepEqual(parseTargetCache(null), { choices: [], fallback: null });
});

test("a full queue says no: Save then fails as before", async () => {
  const queue = new CaptureQueue(memoryFiles().files, fakeSender([ok()]).send);
  for (let i = 0; i < MAX_QUEUE; i++) assert.equal(await queue.add("p1", capture(`#${i}`)), true);
  assert.equal(await queue.add("p1", capture("one more")), false);
});

test("the sheet keeps a capture without an answer; the app sends the queue and removes it with the profile", () => {
  const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");
  const screen = read("src/screens/Capture.tsx");
  assert.match(screen, /\(queueable\(result\) \|\| entryRefused\(target, result\)\) && \(await keep\(item, saveKey\.current\.key\)\)/);
  assert.match(screen, /captureQueue\.sendNow\(profile, queuedOf\(item, target, key\), release\)/);
  assert.equal(screen.match(/queueable\(result\)/g)?.length, 2);
  assert.match(screen, /cachedTargets\(profile\)/);
  const native = read("src/native/capture-queue.ts");
  assert.match(native, /AppState\.addEventListener\("change"/);
  assert.match(native, /onNetworkChange\(/);
  assert.match(native, /connectionFor\(profile\)/);
  assert.match(native, /sendCapture\(target, /);
  const app = read("src/App.tsx");
  assert.match(app, /useEffect\(\(\) => startCaptureQueue\(\), \[\]\);/);
  assert.equal(app.match(/forgetCaptureQueue\(/g)?.length, 2);
});

test("Android's Quick capture tile opens the capture sheet for a note", () => {
  const app = readFileSync(join(import.meta.dirname, "..", "src/App.tsx"), "utf8");
  assert.match(app, /if \(link === "flowplan:\/\/quick-capture"\) return setCapture\(\{ mode: "note" \}\);/);
  // Sharing from other apps stays on ShareCapture.
  assert.match(app, /setShareRequest\(\{ kind: "share"/);
});
