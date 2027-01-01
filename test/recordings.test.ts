import { test } from "node:test";
import assert from "node:assert/strict";
import { load, phone, show, stubs } from "./screen";
import { uploadCapture } from "../src/widgets/api";

// The recorders of the voice note (screens/VoiceNote.tsx) and of quick
// capture (screens/Capture.tsx), with a microphone that says what it did.
const mic = { allowed: true, busy: false, starts: 0, stops: 0, running: false, prepared: false, uri: null as string | null };
const recorder = {
  get uri() {
    return mic.uri;
  },
  // As expo-audio: on iOS preparing again gives up what runs, on Android
  // it is refused until a stop, and a microphone in use only as it starts.
  async prepareToRecordAsync() {
    if (phone.os === "android" ? mic.prepared : mic.busy) throw new Error("The microphone is in use");
    mic.prepared = true;
    mic.running = false;
    mic.uri = `file:///rec-${mic.starts + 1}.m4a`;
  },
  record() {
    if (mic.busy) throw new Error("start failed");
    mic.starts++;
    mic.running = true;
  },
  async stop() {
    if (mic.running) mic.stops++;
    mic.running = mic.prepared = false;
  },
};
const camera = { allowed: true };
stubs["expo-audio"] = {
  AudioQuality: {},
  IOSOutputFormat: {},
  RecordingPresets: {},
  requestRecordingPermissionsAsync: async () => ({ granted: mic.allowed }),
  setAudioModeAsync: async () => {},
  useAudioRecorder: () => recorder,
};
let transcribed = async () => ({ text: "", words: [] });
// How far into the recording Android's recognizer is; whether it was ended.
const heard = { seconds: (_seconds: number) => {}, cancelled: 0 };
stubs["/modules/flowplan-speech/src"] = {
  onDeviceSpeechLanguage: async () => "en-GB",
  transcribeOnDevice: (_uri: string, _language: string, onSeconds: (seconds: number) => void) => ((heard.seconds = onSeconds), transcribed()),
  cancelTranscription: () => void heard.cancelled++,
};
stubs["expo-image-picker"] = {
  requestCameraPermissionsAsync: async () => ({ granted: camera.allowed }),
  launchCameraAsync: async () => ({ canceled: true }),
  launchImageLibraryAsync: async () => ({ canceled: true }),
};
let connected: { server: string; token: string } | null = { server: "https://notes.example", token: "fpd_1" };
stubs["/native/suite"] = { connection: () => connected, refreshSuite: async () => {}, timeZone: () => "Europe/Berlin" };
let stopFromOutside: (() => void) | null = null;
stubs["/native/activities"] = { onStopRecording: (stop: (() => void) | null) => void (stopFromOutside = stop), setRecording: () => {} };
type Kept = { key: string; target: { id: string; name: string }; title: string; mode?: string; text?: string; file?: { uri: string; name: string; type: string }; failed?: { status: number; error: string } };
const kept: Kept[] = [];
const onWay = new Set<string>();
let room = true;
// How often it got to an end, with or without an answer.
let ended = 0;
let changed: (profile: string, items: Kept[], sent: { key: string }[]) => void = () => {};
let moved: (profile: string, key: string, percent: number | null) => void = () => {};
stubs["/native/capture-queue"] = {
  cachedTargets: () => ({ choices: [], fallback: null }),
  cacheTargets: () => {},
  captureQueue: {
    add: async (_profile: string, item: Kept) => kept.some((each) => each.key === item.key) || !!kept.push(item),
    // As src/capture-queue.ts: kept, sent, and gone once it arrived.
    sendNow: async (_profile: string, item: Kept, isKept: () => void) => {
      if (!room) return null;
      kept.push(item);
      onWay.add(item.key);
      isKept();
      const answer = await uploadCapture({ ...connected!, lang: "en" }, { targetId: item.target.id, type: "voice", file: item.file! }, undefined, item.key);
      onWay.delete(item.key);
      if (answer.ok) kept.splice(kept.indexOf(item), 1);
      else if ("status" in answer && answer.status >= 400 && answer.status < 500) item.failed = { status: answer.status, error: answer.error };
      changed("p1", [...kept], answer.ok ? [{ key: item.key }] : []);
      ended++;
      return answer;
    },
    behind: (items: Kept[]) => items.some((item) => !item.failed && !onWay.has(item.key)),
    items: async () => [...kept],
    onChange: (listener: typeof changed) => ((changed = listener), () => void (changed = () => {})),
    onProgress: (listener: typeof moved) => ((moved = listener), () => {}),
    flush: async () => {},
    discard: async (_profile: string, key: string) => {
      kept.splice(0, kept.length, ...kept.filter((item) => item.key !== key));
      changed("p1", [...kept], []);
    },
  },
  dropKept: () => {},
  keepCapture: () => {},
  keptCaptures: () => [],
  knownOffline: () => false,
};
const INBOX = { id: "0f8fad5b-d9cb-469f-a165-70867728950e", name: "Inbox", kind: "database" };
const WIDGETS = { id: "1b6f1c1e-6a9e-4c8e-9a51-3f1d2b7c9e10", name: "Interviews", kind: "document" };
stubs["/store"] = { store: { profiles: () => ({ active: "p1", profiles: [] }), captureTarget: () => INBOX, setCaptureTarget: () => {}, customHeaders: () => [], captureTextOpen: () => false } };
const saved: string[] = [];
let upload: () => Promise<Response> = async () => Response.json({ ok: true, url: "/#page=1" });
// A note's or task's Save, by its key.
let actions: ((key: string) => Promise<Response>) | null = null;
const noted: string[] = [];
globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
  const { pathname } = new URL(String(url));
  if (init?.body instanceof FormData) {
    saved.push(String(init.body.get("targetId")));
    return upload();
  }
  if (pathname.endsWith("/widgets/action") && actions) return actions((init!.headers as Record<string, string>)["Idempotency-Key"]);
  if (pathname.endsWith("/widgets/data")) return Response.json({ widgets: [{ id: "0", kind: "capture", ok: true, data: { target: WIDGETS } }] });
  return Response.json({ targets: [{ ...INBOX }] });
}) as typeof fetch;

const reset = () => Object.assign(mic, { allowed: true, busy: false, starts: 0, stops: 0, running: false, prepared: false, uri: null });
const { VoiceNote } = load("../src/screens/VoiceNote.tsx");
const { Capture } = load("../src/screens/Capture.tsx");
const DISCARD = "Discard this recording? It hasn’t been inserted yet.";

const voiceNote = (id = "note-1") => {
  reset();
  phone.deleted = [];
  const results: string[] = [];
  const request = { id, serverTranscription: false, summarize: false };
  const screen = show(VoiceNote, { request: request as typeof request | null, onDismiss: () => {}, onResult: (_id: string, scripts: string[]) => void results.push(scripts.join("")) });
  return { screen, request, results };
};

test("a voice note goes on behind the app lock, and a finished one is still there after it", async () => {
  const { screen, request } = voiceNote();
  await screen.press("Start recording");
  assert.ok(screen.running());
  await screen.give({ request: null });
  await screen.give({ request });
  assert.ok(screen.running(), "the same recording");
  assert.deepEqual([mic.starts, mic.stops], [1, 0]);
  await screen.press("Stop recording");
  await screen.give({ request: null });
  await screen.give({ request });
  assert.ok(screen.button("Insert"));
  // Another note starts empty.
  await screen.give({ request: { ...request, id: "note-2" } });
  assert.equal(screen.button("Insert"), undefined);
  assert.ok(screen.button("Start recording"));
});

test("closing or discarding a recording asks first; not while it is handed over", async () => {
  const { screen, results } = voiceNote();
  const swipe = async () => {
    (screen.find("Modal").onRequestClose as () => void)();
    await screen.settle();
  };
  await screen.press("Start recording");
  await swipe();
  assert.equal(screen.asked(), DISCARD);
  await screen.answer("Cancel");
  assert.ok(screen.running() && mic.running, "it went on meanwhile");
  await screen.press("Stop recording");
  await screen.press("Discard");
  assert.equal(screen.asked(), DISCARD);
  await screen.answer("Cancel");
  assert.deepEqual([phone.deleted, results], [[], []]);
  // Turned into text: a swipe down or back changes nothing.
  let done = (_result: { text: string; words: [] }) => {};
  transcribed = () => new Promise((resolve) => (done = resolve));
  await screen.press("Insert");
  await swipe();
  assert.equal(screen.asked(), null);
  assert.deepEqual([phone.deleted, results], [[], []]);
  done({ text: "Hello", words: [] });
  await screen.settle();
  assert.equal(results.length, 1);
  assert.match(results[0], /Hello/);
});

test("turning a long recording into text takes long: how far it is, and the recording goes in without the text", async (t) => {
  const now = Date.now;
  t.after(() => void (Date.now = now));
  const { screen, request, results } = voiceNote("note-4");
  await screen.give({ request: { ...request, serverTranscription: true, summarize: true } });
  Date.now = () => 1_000_000;
  await screen.press("Start recording");
  Date.now = () => 1_600_000;
  await screen.press("Stop recording");
  assert.equal(screen.button("Insert without text"), undefined);
  (screen.elements().find((each) => each.props.accessibilityLabel === "Then summarise with AI")!.props.onValueChange as (on: boolean) => void)(true);
  await screen.settle();
  let fail = (_reason: Error) => {};
  transcribed = () => new Promise((_resolve, reject) => (fail = reject));
  await screen.press("Insert");
  const bar = () => screen.elements().find((each) => (each.type as { name?: string }).name === "UploadBar")!.props;
  assert.deepEqual([bar().percent, screen.texts().at(-1)], [null, "Turning into text …"]);
  heard.seconds(150);
  await screen.settle();
  assert.deepEqual([bar().percent, bar().label], [25, "Turning into text …"]);
  assert.deepEqual([heard.cancelled, results], [0, []]);
  await screen.press("Insert without text");
  // The phone stops working on it; the instance does not start instead.
  fail(new Error("cancelled"));
  await screen.settle();
  assert.equal(heard.cancelled, 1);
  assert.equal(results.length, 1);
  assert.match(results[0], /"transcript":null,"text":false,"summarize":false/);
  assert.match(results[0], /"status":"done"/);
  // What the phone still says about it is not for the next note.
  heard.seconds(300);
  await screen.settle();
  assert.deepEqual([bar().percent, screen.button("Insert without text"), phone.deleted], [null, undefined, ["file:///rec-1.m4a"]]);
});

test("discarded on closing: the recording stops, its file goes, the page hears it; without one nothing is asked", async () => {
  const { screen, results } = voiceNote();
  await screen.press("Start recording");
  await screen.press("Cancel");
  await screen.answer("Discard");
  assert.deepEqual([mic.running, phone.deleted], [false, ["file:///rec-1.m4a"]]);
  assert.match(results.join(), /cancelled/);
  const empty = voiceNote("note-3");
  await empty.screen.press("Cancel");
  assert.equal(empty.screen.asked(), null);
  assert.match(empty.results.join(), /cancelled/);
});

test("a recording is said at its start and its end, not with every second", async () => {
  phone.said = [];
  const { screen } = voiceNote();
  await screen.press("Start recording");
  await screen.press("Stop recording");
  assert.deepEqual(phone.said, ["Recording", "Recording stopped"]);
  const memo = capture();
  phone.said = [];
  await memo.screen.settle();
  assert.deepEqual(phone.said, ["Recording"]);
  // Live regions would say the clock.
  for (const each of [...screen.elements(), ...memo.screen.elements()]) assert.equal(each.props.accessibilityLiveRegion, undefined);
  await memo.screen.press("Stop recording");
  assert.equal(phone.said.at(-1), "Saved to Inbox");
  // Behind the app lock and back: said again. The next one opens without the
  // last one's message.
  phone.said = [];
  await memo.screen.give({ request: null });
  await memo.screen.give({ request: memo.request });
  assert.deepEqual(phone.said, ["Saved to Inbox"]);
  await memo.screen.give({ request: null });
  await memo.screen.give({ request: { mode: "voice" } });
  assert.deepEqual(phone.said, ["Saved to Inbox"]);
  transcribed = async () => ({ text: "Hello", words: [] });
  await screen.press("Insert");
  assert.equal(phone.said.pop(), "Turning into text …");
  await screen.give({ request: null });
  await screen.give({ request: { id: "note-2", serverTranscription: false, summarize: false } });
  assert.deepEqual(phone.said, ["Saved to Inbox"]);
});

test("quick capture: a target search without a hit says so once the instance has answered too", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { screen } = capture({ mode: "note", record: false });
  await screen.settle();
  (screen.elements().find((each) => each.props.accessibilityLabel === "Save to: Inbox")!.props.onPress as () => void)();
  await screen.settle();
  const named = (name: string) => screen.elements().filter((each) => (each.type as { name?: string }).name === name).map((each) => each.props);
  const search = async (text: string) => {
    (named("SearchField")[0].onChangeText as (text: string) => void)(text);
    await screen.settle();
  };
  assert.deepEqual(named("ListNote"), []);
  await search("nowhere");
  assert.deepEqual(named("ListNote"), [], "still asking");
  t.mock.timers.tick(1000);
  await screen.settle();
  assert.deepEqual(named("ListNote"), [{ said: true, text: "Nothing found." }]);
});

test("a finished voice note shows its length", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const { screen } = voiceNote();
  assert.ok(screen.texts().includes("0:00"));
  await screen.press("Start recording");
  t.mock.timers.setTime(1_000_000 + 65_000);
  await screen.press("Stop recording");
  assert.ok(screen.texts().includes("1:05"));
  t.mock.timers.setTime(1_000_000 + 500_000);
  await screen.press("Discard");
  await screen.answer("Discard");
  assert.ok(screen.texts().includes("0:00"));
});

const capture = (over: object = {}) => {
  reset();
  saved.length = 0;
  kept.length = 0;
  const request = { mode: "voice", record: true, ...over };
  const screen = show(Capture, { request: request as object | null, registrations: 0, onClose: () => {}, onDismiss: () => {}, onOpen: () => {} });
  return { screen, request };
};

test("quick capture: a memo started by Siri is one recording, also after the app lock, and goes where it was meant to", async () => {
  const { screen, request } = capture({ target: WIDGETS.id });
  await screen.settle();
  assert.deepEqual([mic.starts, screen.running()], [1, true]);
  await screen.give({ request: null });
  await screen.give({ request });
  assert.deepEqual([mic.starts, mic.running, screen.running()], [1, true, true]);
  await screen.press("Stop recording");
  assert.deepEqual(saved, [WIDGETS.id]);
  assert.ok(screen.texts().includes("✓ Saved to Interviews"), screen.texts().join(" | "));
  // Asked for again while one runs: that one goes on.
  await screen.press("Start recording");
  await screen.give({ request: { ...request } });
  assert.deepEqual([mic.starts, mic.running], [2, true]);
  await screen.press("Stop recording");
});

test("quick capture: a memo stopped from the Live Activity behind the lock says so after it", async () => {
  const { screen, request } = capture();
  await screen.settle();
  await screen.give({ request: null });
  stopFromOutside?.();
  await screen.settle();
  assert.deepEqual(saved, [INBOX.id]);
  await screen.give({ request });
  assert.ok(screen.texts().includes("✓ Saved to Inbox"), screen.texts().join(" | "));
  assert.equal(mic.starts, 1);
});

test("quick capture: without an answer the memo waits on the device, also when its sheet is closed or behind the lock meanwhile", async () => {
  const swipe = (screen: ReturnType<typeof capture>["screen"]) => (screen.find("Modal").onRequestClose as () => void)();
  for (const behindTheLock of [false, true]) {
    const { screen } = capture();
    await screen.settle();
    let fail = () => {};
    upload = () => new Promise((_resolve, reject) => (fail = () => reject(new TypeError("Network request failed"))));
    if (!behindTheLock) swipe(screen);
    await screen.give({ request: null });
    if (behindTheLock) stopFromOutside?.();
    // Something else is opened before the answer.
    else await screen.give({ request: { mode: "note" } });
    // Sent once more with the same key, then it waits there.
    // On the device while it is on its way.
    await screen.settle();
    assert.deepEqual(kept.map((item) => item.file?.uri), ["file:///rec-1.m4a"]);
    const before = ended;
    for (let i = 0; i < 40 && ended === before; i++) {
      fail();
      await new Promise((resolve) => setTimeout(resolve, 50));
      await screen.settle();
    }
    upload = async () => Response.json({ ok: true, url: "/#page=1" });
    assert.deepEqual(kept.map((item) => item.file?.uri), ["file:///rec-1.m4a"], behindTheLock ? "behind the lock" : "closed");
  }
});

test("quick capture: what became of a memo stopped behind the lock stands there after it", async () => {
  const behindTheLock = async (answer: () => Promise<Response>, meanwhile = () => {}) => {
    const { screen, request } = capture();
    await screen.settle();
    await screen.give({ request: null });
    upload = answer;
    const before = ended;
    stopFromOutside?.();
    for (let i = 0; i < 40 && ended === before; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      await screen.settle();
    }
    await screen.settle();
    upload = async () => Response.json({ ok: true, url: "/#page=1" });
    meanwhile();
    await screen.give({ request });
    return screen.texts().join(" | ");
  };
  const offline = () => Promise.reject(new TypeError("Network request failed"));
  assert.match(await behindTheLock(async () => Response.json({ error: "The storage is full." }, { status: 413 })), /Not saved\. The storage is full\./);
  assert.match(await behindTheLock(offline), /Saved on this device/);
  // Sent, or refused, from the queue while nobody looked.
  assert.match(await behindTheLock(offline, () => void (kept.length = 0)), /✓ Saved to Inbox/);
  const refused = await behindTheLock(offline, () => void (kept[0].failed = { status: 403, error: "No access." }));
  assert.match(refused, /Not saved to Inbox: No access\./);
  assert.doesNotMatch(refused, /Saved on this device/);
});

test("quick capture: a memo stopped while signed out, or while another is on its way, waits on the device", async () => {
  const signedOut = capture();
  await signedOut.screen.settle();
  const before = connected;
  connected = null;
  await signedOut.screen.press("Stop recording");
  connected = before;
  assert.deepEqual([kept.map((item) => item.file?.uri), saved], [["file:///rec-1.m4a"], []]);
  const { screen } = capture();
  await screen.settle();
  let answer = () => {};
  upload = () => new Promise((resolve) => (answer = () => resolve(Response.json({ ok: true, url: "/#page=1" }))));
  // Closed: the first goes out. Siri starts the next one.
  (screen.find("Modal").onRequestClose as () => void)();
  await screen.give({ request: null });
  await screen.give({ request: { mode: "voice", record: true } });
  assert.ok(screen.running());
  stopFromOutside?.();
  await screen.settle();
  assert.deepEqual([saved, kept.map((item) => item.file?.uri)], [[INBOX.id], ["file:///rec-1.m4a", "file:///rec-2.m4a"]]);
  answer();
  await screen.settle();
  assert.deepEqual(kept.map((item) => item.file?.uri), ["file:///rec-2.m4a"]);
  upload = async () => Response.json({ ok: true, url: "/#page=1" });
});

test("quick capture: a memo on its way shows how far it is, and does not count as waiting", async () => {
  const { screen, request } = capture();
  await screen.settle();
  const bars = () => screen.elements().filter((each) => (each.type as { name?: string }).name === "UploadBar").map((each) => each.props.percent);
  let answer = (_response: Response) => {};
  upload = () => new Promise((resolve) => (answer = resolve));
  await screen.press("Stop recording");
  assert.match(screen.texts().join(" | "), /Uploading …/);
  assert.equal(screen.button("Send now"), undefined);
  assert.deepEqual(bars(), []);
  for (const percent of [0, 40]) {
    moved("p1", kept[0].key, percent);
    await screen.settle();
    assert.deepEqual(bars(), [percent]);
  }
  // Behind the lock meanwhile: the same.
  await screen.give({ request: null });
  await screen.give({ request });
  assert.match(screen.texts().join(" | "), /Uploading …/);
  moved("p1", kept[0].key, 50);
  await screen.settle();
  assert.deepEqual([bars(), screen.button("Send now")], [[50], undefined]);
  moved("p1", kept[0].key, null);
  answer(Response.json({ ok: true, url: "/#page=1" }));
  await screen.settle();
  assert.deepEqual([bars(), kept], [[], []]);
  assert.match(screen.texts().join(" | "), /✓ Saved to Inbox/);
  // No room on the device for a copy: it goes as it is.
  upload = async () => Response.json({ ok: true, url: "/#page=1" });
  room = false;
  saved.length = 0;
  await screen.press("Start recording");
  await screen.press("Stop recording");
  room = true;
  assert.deepEqual(saved, [INBOX.id]);
  assert.match(screen.texts().join(" | "), /✓ Saved to Inbox/);
});

test("quick capture: while a memo is on its way the next capture can be saved, with its own message", async () => {
  const { screen } = capture();
  await screen.settle();
  const bars = () => screen.elements().filter((each) => (each.type as { name?: string }).name === "UploadBar").map((each) => each.props.percent);
  let arrive = () => {};
  upload = () => new Promise((resolve) => (arrive = () => resolve(Response.json({ ok: true, url: "/#page=1" }))));
  await screen.press("Stop recording");
  assert.equal(screen.button("Start recording")?.busy, false);
  await screen.give({ request: null });
  await screen.give({ request: { mode: "note" } });
  // On its way with those waiting now, no longer under the message.
  moved("p1", kept[0].key, 30);
  await screen.settle();
  assert.doesNotMatch(screen.texts().join(" | "), /Uploading …/);
  assert.ok(screen.button("Send now"));
  assert.deepEqual(bars(), [30]);

  // The note's answer is not there yet as the memo arrives.
  let answer = () => {};
  actions = (key) => new Promise((resolve) => (answer = () => (noted.push(key), resolve(Response.json({ error: "Not now." }, { status: 500 })))));
  await screen.type("Title", "Call Anna");
  await screen.press("Save");
  assert.equal(screen.button("Save")?.busy, true);
  arrive();
  await screen.settle();
  assert.deepEqual(kept, []);
  assert.equal(screen.button("Save")?.busy, true);
  assert.doesNotMatch(screen.texts().join(" | "), /Saved to/);
  answer();
  await screen.settle();
  assert.match(screen.texts().join(" | "), /Not saved\. Not now\./);
  // Once more with the key it had.
  await screen.press("Save");
  answer();
  await screen.settle();
  assert.equal(noted.length, 2);
  assert.equal(noted[0], noted[1]);
  actions = null;
  upload = async () => Response.json({ ok: true, url: "/#page=1" });
});

test("a recording that cannot start says why; a refused microphone or camera leads to the system settings", async () => {
  const BUSY = "The recording could not start. Another app or a call may be using the microphone.";
  const settings = "Open system settings";
  for (const { screen } of [voiceNote(), capture({ record: false })]) {
    await screen.settle();
    reset();
    mic.busy = true;
    await screen.press("Start recording");
    assert.ok(screen.texts().includes(BUSY), screen.texts().join(" | "));
    assert.equal(screen.running(), false);
    assert.equal(screen.button(settings), undefined);
    mic.busy = false;
    mic.allowed = false;
    await screen.press("Start recording");
    assert.ok(screen.texts().includes("Flowplan may not use the microphone. Allow it in the system settings."));
    const before = phone.settingsOpened;
    await screen.press(settings);
    assert.equal(phone.settingsOpened, before + 1);
    // Allowed there: the message is gone once it records.
    mic.allowed = true;
    await screen.press("Start recording");
    assert.ok(screen.running());
    assert.equal(screen.button(settings), undefined);
    await screen.press("Stop recording");
  }
  camera.allowed = false;
  const { screen } = capture({ mode: "photo" });
  await screen.settle();
  await screen.press("Take a photo");
  assert.ok(screen.texts().includes("Flowplan may not use the camera. Allow it in the system settings."));
  assert.ok(screen.button(settings));
});

test("Android: after a try that failed, recording starts once the microphone is free", async (t) => {
  phone.os = "android";
  t.after(() => void (phone.os = "ios"));
  for (const { screen } of [voiceNote(), capture({ record: false })]) {
    await screen.settle();
    reset();
    mic.busy = true;
    await screen.press("Start recording");
    assert.equal(screen.running(), false);
    mic.busy = false;
    await screen.press("Start recording");
    assert.ok(screen.running(), screen.texts().join(" | "));
    await screen.press("Stop recording");
  }
});

test("quick capture: what waits is listed on request, and can be discarded one by one", async () => {
  const { screen } = capture({ mode: "note", record: false });
  await screen.settle();
  const waits = (key: string, over: object) => ({ key, at: 0, mode: "note", target: INBOX, title: "", text: "", ...over }) as unknown as Kept;
  kept.push(waits("key-00000001", { title: "Call Ada" }), waits("key-00000002", { at: Date.now() - 60_000, mode: "voice", target: WIDGETS, file: { uri: "file:///a.m4a", name: "a.m4a", type: "audio/m4a" } }));
  changed("p1", [...kept], []);
  await screen.settle();
  const head = () => screen.elements().find((each) => each.type === "Pressable" && String(each.props.accessibilityLabel).startsWith("Waiting on this device"))?.props;
  const discards = () => screen.elements().filter((each) => String(each.props.accessibilityLabel).startsWith("Discard: ")).map((each) => each.props as { accessibilityLabel: string; onPress: () => void });
  assert.equal(head()!.accessibilityLabel, "Waiting on this device: 2");
  assert.deepEqual([head()!.accessibilityState, discards().length], [{ expanded: false }, 0]);
  (head()!.onPress as () => void)();
  await screen.settle();
  assert.deepEqual(discards().map((each) => each.accessibilityLabel), ["Discard: Call Ada", "Discard: Voice memo"]);
  // A long name of the target does not cut off when it was.
  assert.ok(screen.texts().some((text) => /. · Interviews$/.test(text)), screen.texts().join(" | "));
  discards()[0].onPress();
  assert.equal(screen.asked(), "Discard this capture? It won’t be sent any more.");
  await screen.answer("Cancel");
  assert.equal(kept.length, 2);
  discards()[0].onPress();
  await screen.answer("Discard");
  assert.deepEqual(kept.map((item) => item.key), ["key-00000002"]);
  // Its file is on its way: nobody can promise any more that it stays here.
  moved("p1", "key-00000002", 100);
  await screen.settle();
  discards()[0].onPress();
  assert.equal(screen.asked(), "Discard this capture? It is being sent right now and may have arrived already.");
  await screen.answer("Discard");
  assert.equal(head(), undefined);
});

test("quick capture: the note just kept here is discarded, and nothing says that it will be sent", async () => {
  actions = () => Promise.reject(new TypeError("Network request failed"));
  const { screen } = capture({ mode: "note", record: false });
  await screen.settle();
  await screen.type("Title", "Call Ada");
  const said = () => screen.texts().join(" | ");
  await screen.press("Save");
  for (let i = 0; i < 40 && !kept.length; i++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    await screen.settle();
  }
  changed("p1", [...kept], []);
  await screen.settle();
  assert.match(said(), /Saved on this device/);
  (screen.elements().find((each) => String(each.props.accessibilityLabel).startsWith("Waiting on this device"))!.props.onPress as () => void)();
  await screen.settle();
  (screen.elements().find((each) => each.props.accessibilityLabel === "Discard: Call Ada")!.props.onPress as () => void)();
  await screen.answer("Discard");
  assert.doesNotMatch(said(), /Saved/);
  assert.deepEqual(kept, []);
  actions = null;
});
