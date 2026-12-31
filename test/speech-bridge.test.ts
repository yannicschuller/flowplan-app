// Speech recognition on the device for the page (flowplan#1481): the
// bridge's window.FlowplanApp.speech, the app's checks and bookkeeping
// (src/speech-bridge.ts), the page and the app wired together with a fake
// module, and the native wiring no compiler here can check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { bridgeScript, parsePageMessage } from "../src/bridge-script";
import { fromBridge } from "../src/bridge-token";
import { SpeechHost, SpeechSessions, speechAvailability, speechCall, speechEvent, speechFailure, speechScript, type SpeechDetail, type SpeechNative } from "../src/speech-bridge";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const server = "https://flowplan.example.com";
const token = "windowtokenwindowtoken12";
const ID = "4f8e2b1c-9d3a-4e6f-8b7c-1a2b3c4d5e6f";
const ID2 = "0c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f";

class FakeEvent {
  type: string;
  detail: unknown;
  constructor(type: string, init: { detail: unknown }) {
    this.type = type;
    this.detail = init.detail;
  }
}

type Speech = {
  version: number;
  availability(): Promise<unknown>;
  start(request: unknown, onEvent: (event: unknown) => void): Promise<unknown>;
  stop(id: unknown): Promise<unknown>;
  cancel(id: unknown): void;
  audio(id: unknown, base64: unknown): void;
  download(language: unknown): Promise<unknown>;
  onChange(callback: unknown): void;
};

// The bridge in a minimal page with real event listeners; answer() runs an
// app script in it, posted holds what the page sent the app.
function page(options: { speech?: boolean; origin?: string; documentOrigin?: string; framed?: boolean } = {}) {
  const posted: Record<string, unknown>[] = [];
  const listeners = new Map<string, ((event: FakeEvent) => void)[]>();
  const context: Record<string, unknown> = {
    location: { origin: options.origin ?? server, pathname: "/", search: "", hash: "" },
    ReactNativeWebView: { postMessage: (data: string) => posted.push(JSON.parse(data)) },
    addEventListener: (type: string, listener: (event: FakeEvent) => void) => listeners.set(type, [...(listeners.get(type) || []), listener]),
    dispatchEvent: (event: FakeEvent) => (listeners.get(event.type) || []).forEach((listener) => listener(event)),
    CustomEvent: FakeEvent,
    navigator: {},
    document: { documentElement: {}, head: { append() {} }, body: null, createElement: () => ({}), querySelector: () => null },
    getComputedStyle: () => ({ backgroundColor: "" }),
    matchMedia: () => ({ addEventListener() {} }),
    requestAnimationFrame: () => 1,
    MutationObserver: class {
      observe() {}
    },
    innerWidth: 400,
    innerHeight: 800,
  };
  context.window = context;
  context.top = options.framed ? {} : context;
  context.origin = options.documentOrigin ?? options.origin ?? server;
  vm.runInNewContext(bridgeScript({ server, platform: "ios", version: "1.4.1", switcherToken: token, speech: options.speech ?? true }), context);
  const app = context.FlowplanApp as { speech?: Speech } | undefined;
  return { app, speech: app?.speech, posted, answer: (script: string) => vm.runInNewContext(script, context) };
}

// A module that does what it is told, when it is told.
function fakeNative() {
  const calls: string[] = [];
  let listener: (event: Record<string, unknown>) => void = () => {};
  const waiting = { ask: [] as ((granted: boolean) => void)[], start: [] as { resolve: () => void; reject: (error: Error) => void }[] };
  const native: SpeechNative = {
    availability: async () => ({ available: true, permission: "prompt", audio: "page", languages: [{ tag: "de-DE", ready: true }, { tag: "en-US", ready: false }] }),
    ask: () => new Promise((resolve) => waiting.ask.push(resolve)),
    start: (id, language, purpose) => {
      calls.push(`start ${id} ${language} ${purpose}`);
      return new Promise((resolve, reject) => waiting.start.push({ resolve, reject }));
    },
    audio: (id, base64) => void calls.push(`audio ${id} ${base64.length}`),
    stop: async (id) => void calls.push(`stop ${id}`),
    cancel: (id) => void calls.push(`cancel ${id}`),
    download: async (language) => {
      calls.push(`download ${language}`);
      if (language !== "en-US") throw new Error("download");
    },
    listen: (next) => {
      listener = next;
      return { remove: () => void (listener = () => {}) };
    },
  };
  return { native, calls, waiting, emit: (event: Record<string, unknown>) => listener(event) };
}

// Timers the test moves by hand.
function clock() {
  let now = 0;
  let next = 1;
  const pending = new Map<number, { at: number; run: () => void }>();
  return {
    timers: {
      set: (run: () => void, ms: number) => {
        const id = next++;
        pending.set(id, { at: now + ms, run });
        return id;
      },
      clear: (id: unknown) => void pending.delete(id as number),
      now: () => now,
    },
    advance(ms: number) {
      now += ms;
      for (const [id, entry] of [...pending].sort((a, b) => a[1].at - b[1].at))
        if (entry.at <= now) {
          pending.delete(id);
          entry.run();
        }
    },
    get pending() {
      return pending.size;
    },
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

// The page and the app together: what the page posts goes to the host (as
// Shell does: parsed, with the window's token), the host's answers run in
// the page while it is the instance's.
function wired() {
  const p = page();
  const fake = fakeNative();
  const time = clock();
  const answers: SpeechDetail[] = [];
  let onServer = true;
  const host = new SpeechHost(
    fake.native,
    (detail) => {
      answers.push(detail);
      if (onServer) p.answer(speechScript(detail));
    },
    time.timers,
  );
  let seen = 0;
  const pump = () => {
    for (; seen < p.posted.length; seen++) {
      const message = parsePageMessage(JSON.stringify(p.posted[seen]));
      if (message && fromBridge(message, token) && message.type === "speech") host.handle(message);
    }
  };
  return { ...p, ...fake, host, time, answers, pump, leave: () => (onServer = false) };
}

test("speech is there only in the instance's top frame, beside the other bridges, and only where the module is", () => {
  const { speech } = page();
  assert.equal(speech?.version, 1);
  for (const name of ["availability", "start", "stop", "cancel", "audio", "download", "onChange"] as const) assert.equal(typeof speech?.[name], "function", name);
  assert.ok(Object.isFrozen(speech));
  // Another site, a sandboxed preview of the instance, a frame inside the page.
  assert.equal(page({ origin: "https://evil.example" }).app, undefined);
  assert.equal(page({ documentOrigin: "null" }).app, undefined);
  assert.equal(page({ framed: true }).app, undefined);
  // A build or OS version without on-device recognition leaves it out.
  assert.equal(page({ speech: false }).speech, undefined);
  assert.equal(page({ speech: false }).app?.speech, undefined);
});

test("the bridge's messages carry the window's token; a frame's message without it reaches nobody", async () => {
  const { speech, posted } = page();
  void speech!.availability();
  speech!.audio(ID, "AAAA");
  speech!.cancel(ID);
  assert.deepEqual(
    posted.map((m) => [m.type, m.op, m.token]),
    [
      ["speech", "availability", token],
      ["speech", "audio", token],
      ["speech", "cancel", token],
    ],
  );
  // What a frame inside the page could post: the same shape without the token.
  const forged = parsePageMessage(JSON.stringify({ type: "speech", op: "start", call: "s1", request: { id: ID, purpose: "captions", language: "de-DE", sampleRate: 16000 } }));
  assert.ok(forged);
  assert.equal(fromBridge(forged!, token), false);
  assert.equal(fromBridge({ ...forged!, token: "guessed" } as never, token), false);
  // Answers only while the instance's page is showing (Shell's onServer).
  const w = wired();
  const answer = w.speech!.availability();
  w.leave();
  w.pump();
  await flush();
  assert.equal(w.answers.length, 1);
  let settled = false;
  void answer.then(() => (settled = true));
  await flush();
  assert.equal(settled, false);
});

test("the page's messages are checked: ids, purpose, sample rate, language, sound", () => {
  const start = (request: Record<string, unknown>) => speechCall({ op: "start", call: "s1", request });
  assert.deepEqual(start({ id: ID, purpose: "captions", language: "de-DE", sampleRate: 16000 }), { op: "start", call: "s1", request: { id: ID, purpose: "captions", language: "de-DE", sampleRate: 16000 } });
  assert.deepEqual(start({ id: ID, purpose: "transcript", language: "zh-Hant-TW", sampleRate: 16000 })?.op, "start");
  // Another version of the request: wrong rate, unknown purpose, no id.
  assert.deepEqual(start({ id: ID, purpose: "captions", language: "de-DE", sampleRate: 48000 }), { op: "failed", call: "s1", code: "error" });
  assert.deepEqual(start({ id: ID, purpose: "dictation", language: "de-DE", sampleRate: 16000 }), { op: "failed", call: "s1", code: "error" });
  assert.deepEqual(start({ purpose: "captions", language: "de-DE", sampleRate: 16000 }), { op: "failed", call: "s1", code: "error" });
  assert.deepEqual(start({ id: "x", purpose: "captions", language: "de-DE", sampleRate: 16000 }), { op: "failed", call: "s1", code: "error" });
  assert.deepEqual(start({ id: ID, purpose: "captions", language: "de_DE", sampleRate: 16000 }), { op: "failed", call: "s1", code: "language" });
  assert.deepEqual(start({ id: ID, purpose: "captions", language: "<script>", sampleRate: 16000 }), { op: "failed", call: "s1", code: "language" });
  // Without a call number nobody waits for an answer.
  assert.equal(speechCall({ op: "start", request: { id: ID } }), null);
  assert.equal(speechCall({ op: "availability", call: "1; alert(1)" }), null);
  assert.equal(speechCall({ op: "nothing", call: "s1" }), null);
  // Sound: whole Base64, whole samples, not too much at once.
  assert.deepEqual(speechCall({ op: "audio", id: ID, base64: "AAAA" }), { op: "audio", id: ID, base64: "AAAA" });
  assert.equal(speechCall({ op: "audio", id: ID, base64: "AAA" }), null);
  assert.equal(speechCall({ op: "audio", id: ID, base64: "AA!=" }), null);
  assert.equal(speechCall({ op: "audio", id: ID, base64: "" }), null);
  assert.equal(speechCall({ op: "audio", id: ID, base64: "A".repeat(64 * 1024 + 4) }), null);
  assert.equal(speechCall({ op: "audio", id: "../x", base64: "AAAA" }), null);
  // An unknown id resolves stop (section 2.5).
  assert.deepEqual(speechCall({ op: "stop", call: "s2", id: 42 }), { op: "stop", call: "s2", id: "" });
  assert.deepEqual(speechCall({ op: "download", call: "s3", language: "fr-FR" }), { op: "download", call: "s3", language: "fr-FR" });
  assert.deepEqual(speechCall({ op: "download", call: "s3", language: "" }), { op: "failed", call: "s3", code: "language" });
});

test("availability: what the module says, made safe; events and codes as the contract has them", () => {
  assert.deepEqual(speechAvailability({ available: true, permission: "granted", languages: [{ tag: "de_DE", ready: true }, { tag: "de-DE", ready: false }, { tag: "bad tag" }, { tag: "en-US", ready: 1 }] }), {
    available: true,
    permission: "granted",
    audio: "page",
    languages: [
      { tag: "de-DE", ready: true },
      { tag: "en-US", ready: false },
    ],
  });
  // A denied permission keeps available: true.
  assert.equal(speechAvailability({ available: true, permission: "denied", languages: [{ tag: "de-DE", ready: true }] }).available, true);
  // Available needs a language; nothing sensible is "error".
  assert.deepEqual(speechAvailability({ available: true, permission: "granted", languages: [] }), { available: false, reason: "device-not-eligible", permission: "granted", audio: "page", languages: [] });
  assert.deepEqual(speechAvailability(null), { available: false, reason: "error", permission: "prompt", audio: "page", languages: [] });
  assert.equal(speechAvailability({ available: false, reason: "unsupported-os" }).reason, "unsupported-os");
  const many = Array.from({ length: 300 }, (_, i) => ({ tag: `x${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}-AA`, ready: true }));
  assert.ok(speechAvailability({ available: true, languages: many }).languages.length <= 200);

  assert.deepEqual(speechEvent({ type: "partial", text: "  Guten " }), { type: "partial", text: "Guten" });
  assert.equal(speechEvent({ type: "partial", text: "   " }), null);
  assert.deepEqual(speechEvent({ type: "final", text: "Hallo.", start: 120.4, end: 900 }), { type: "final", text: "Hallo.", start: 120, end: 900 });
  assert.deepEqual(speechEvent({ type: "final", text: "Hallo.", start: 900, end: 100 }), { type: "final", text: "Hallo." });
  assert.deepEqual(speechEvent({ type: "error", code: "nonsense" }), { type: "error", code: "error" });
  assert.equal(speechEvent({ type: "end" }), null);
  assert.equal(speechFailure(new Error("busy")), "busy");
  assert.equal(speechFailure(new Error("Error: language")), "language");
  assert.equal(speechFailure(new Error("something broke")), "error");
  // The recogniser's text cannot leave its string in the page's script.
  const script = speechScript({ id: ID, event: { type: "final", text: "</script><script>alert(1)</script>\u2028" } });
  assert.doesNotMatch(script, /<\/script>/);
  assert.doesNotMatch(script, /\u2028/);
});

test("a start, its events, the sound and stop: the last final before stop resolves, nothing after", async () => {
  const w = wired();
  const events: unknown[] = [];
  const available = w.speech!.availability();
  w.pump();
  assert.deepEqual(((await available) as { languages: unknown[] }).languages.length, 2);
  let started = false;
  const start = w.speech!.start({ id: ID, purpose: "captions", language: "de-DE", sampleRate: 16000 }, (event) => events.push(JSON.parse(JSON.stringify(event))));
  void start.then(() => (started = true));
  w.pump();
  await flush();
  // The permission first (a person waits), then the module.
  w.waiting.ask.shift()!(true);
  await flush();
  assert.deepEqual(w.calls, [`start ${ID} de-DE captions`]);
  // Sound before the module listens goes nowhere.
  w.speech!.audio(ID, "AAAA");
  w.pump();
  assert.equal(started, false);
  w.waiting.start.shift()!.resolve();
  await flush();
  await flush();
  assert.equal(started, true);
  w.speech!.audio(ID, "AAAAAAAA");
  w.pump();
  assert.deepEqual(w.calls.slice(1), [`audio ${ID} 8`]);
  w.emit({ id: ID, type: "partial", text: "Hallo" });
  w.emit({ id: ID, type: "final", text: "Hallo zusammen.", start: 0, end: 1200 });
  // Another id's event is no one's here.
  w.emit({ id: ID2, type: "final", text: "Fremd" });
  let stopped = false;
  const stop = w.speech!.stop(ID).then(() => (stopped = true));
  w.pump();
  await flush();
  assert.ok(w.calls.includes(`stop ${ID}`));
  w.emit({ id: ID, type: "final", text: "Bis bald." });
  assert.equal(stopped, false);
  w.emit({ id: ID, type: "end" });
  await stop;
  w.emit({ id: ID, type: "final", text: "Zu spät." });
  assert.deepEqual(events, [
    { type: "partial", text: "Hallo" },
    { type: "final", text: "Hallo zusammen.", start: 0, end: 1200 },
    { type: "final", text: "Bis bald." },
  ]);
  // Stop of an unknown id resolves.
  const unknown = w.speech!.stop(ID2);
  w.pump();
  await unknown;
  assert.equal(w.host["sessions"].size, 0);
});

test("stop that the module does not finish ends after 14 seconds, without the module", async () => {
  const w = wired();
  const start = w.speech!.start({ id: ID, purpose: "transcript", language: "de-DE", sampleRate: 16000 }, () => {});
  w.pump();
  await flush();
  w.waiting.ask.shift()!(true);
  await flush();
  w.waiting.start.shift()!.resolve();
  await start;
  const stop = w.speech!.stop(ID);
  w.pump();
  w.time.advance(14_000);
  await stop;
  assert.deepEqual(w.calls.slice(-2), [`stop ${ID}`, `cancel ${ID}`]);
});

test("cancel during start: the start rejects at once, the module's recognition goes, and nothing reaches the page", async () => {
  // While the permission is asked.
  {
    const w = wired();
    const events: unknown[] = [];
    const start = w.speech!.start({ id: ID, purpose: "captions", language: "de-DE", sampleRate: 16000 }, (event) => events.push(JSON.parse(JSON.stringify(event))));
    w.pump();
    await flush();
    w.speech!.cancel(ID);
    w.pump();
    await assert.rejects(start, (error: { code?: string }) => error.code === "error");
    w.waiting.ask.shift()!(true);
    await flush();
    // The module never started (a cancel of an id it does not have is nothing to it).
    assert.deepEqual(w.calls, [`cancel ${ID}`]);
    assert.equal(w.host["sessions"].size, 0);
  }
  // While the module gets ready.
  {
    const w = wired();
    const events: unknown[] = [];
    const start = w.speech!.start({ id: ID, purpose: "captions", language: "de-DE", sampleRate: 16000 }, (event) => events.push(JSON.parse(JSON.stringify(event))));
    w.pump();
    await flush();
    w.waiting.ask.shift()!(true);
    await flush();
    w.speech!.cancel(ID);
    w.pump();
    await assert.rejects(start);
    w.waiting.start.shift()!.resolve();
    await flush();
    await flush();
    // At the page's cancel, and again once the module says it listens.
    assert.deepEqual(w.calls, [`start ${ID} de-DE captions`, `cancel ${ID}`, `cancel ${ID}`]);
    w.emit({ id: ID, type: "final", text: "Niemand hört das." });
    assert.deepEqual(events, []);
    // The id is free again, a new start works.
    const again = w.speech!.start({ id: ID2, purpose: "captions", language: "de-DE", sampleRate: 16000 }, () => {});
    w.pump();
    await flush();
    w.waiting.ask.shift()!(true);
    await flush();
    w.waiting.start.shift()!.resolve();
    await again;
  }
  // A cancelled running id: no further events, the module cancels.
  {
    const w = wired();
    const events: unknown[] = [];
    const start = w.speech!.start({ id: ID, purpose: "captions", language: "de-DE", sampleRate: 16000 }, (event) => events.push(JSON.parse(JSON.stringify(event))));
    w.pump();
    await flush();
    w.waiting.ask.shift()!(true);
    await flush();
    w.waiting.start.shift()!.resolve();
    await start;
    w.speech!.cancel(ID);
    w.pump();
    w.emit({ id: ID, type: "final", text: "Nach cancel." });
    assert.deepEqual(events, []);
    assert.equal(w.calls.at(-1), `cancel ${ID}`);
  }
});

test("two ids: the second start is busy, the first goes on; the same id twice is refused", async () => {
  const w = wired();
  const first: unknown[] = [];
  const start = w.speech!.start({ id: ID, purpose: "captions", language: "de-DE", sampleRate: 16000 }, (event) => first.push(JSON.parse(JSON.stringify(event))));
  w.pump();
  await flush();
  w.waiting.ask.shift()!(true);
  await flush();
  w.waiting.start.shift()!.resolve();
  await start;
  const second = w.speech!.start({ id: ID2, purpose: "transcript", language: "de-DE", sampleRate: 16000 }, () => {});
  w.pump();
  await assert.rejects(second, (error: { code?: string }) => error.code === "busy");
  // In the page the same id cannot start twice.
  await assert.rejects(w.speech!.start({ id: ID, purpose: "captions", language: "de-DE", sampleRate: 16000 }, () => {}), (error: { code?: string }) => error.code === "error");
  w.emit({ id: ID, type: "final", text: "Weiter." });
  assert.deepEqual(first, [{ type: "final", text: "Weiter." }]);
  assert.equal(w.calls.filter((c) => c.startsWith("start")).length, 1);
  // The bookkeeping alone.
  const sessions = new SpeechSessions();
  assert.equal(sessions.begin("a"), "ok");
  assert.equal(sessions.begin("a"), "error");
  assert.equal(sessions.begin("b"), "busy");
});

test("a refused permission or a failing module rejects start with the contract's code; an error ends the id", async () => {
  const w = wired();
  const refused = w.speech!.start({ id: ID, purpose: "captions", language: "de-DE", sampleRate: 16000 }, () => {});
  w.pump();
  await flush();
  w.waiting.ask.shift()!(false);
  await assert.rejects(refused, (error: { code?: string }) => error.code === "permission");
  // A permission prompt may change availability: the page asks again.
  let changes = 0;
  w.speech!.onChange(() => changes++);
  const failing = w.speech!.start({ id: ID2, purpose: "captions", language: "fr-FR", sampleRate: 16000 }, () => {});
  w.pump();
  await flush();
  w.waiting.ask.shift()!(true);
  await flush();
  assert.equal(changes, 1);
  w.waiting.start.shift()!.reject(new Error("language"));
  await assert.rejects(failing, (error: { code?: string }) => error.code === "language");
  // After start: an error event, then nothing.
  const events: unknown[] = [];
  const ok = w.speech!.start({ id: ID, purpose: "captions", language: "de-DE", sampleRate: 16000 }, (event) => events.push(JSON.parse(JSON.stringify(event))));
  w.pump();
  await flush();
  w.waiting.ask.shift()!(true);
  await flush();
  w.waiting.start.shift()!.resolve();
  await ok;
  w.emit({ id: ID, type: "error", code: "interrupted" });
  w.emit({ id: ID, type: "final", text: "Danach." });
  assert.deepEqual(events, [{ type: "error", code: "interrupted" }]);
  assert.equal(w.host["sessions"].size, 0);
});

test("download: resolves when the model is ready, else 'download'; the page asks again", async () => {
  const w = wired();
  let changes = 0;
  w.speech!.onChange(() => changes++);
  const ok = w.speech!.download("en-US");
  w.pump();
  await ok;
  assert.equal(changes, 1);
  const failed = w.speech!.download("pl-PL");
  w.pump();
  await assert.rejects(failed, (error: { code?: string }) => error.code === "download");
  const wrong = w.speech!.download("not a tag");
  w.pump();
  await assert.rejects(wrong, (error: { code?: string }) => error.code === "language");
});

test("a reload or another page cancels every id without a word; the background interrupts", async () => {
  const run = async () => {
    const w = wired();
    const events: unknown[] = [];
    const start = w.speech!.start({ id: ID, purpose: "captions", language: "de-DE", sampleRate: 16000 }, (event) => events.push(JSON.parse(JSON.stringify(event))));
    w.pump();
    await flush();
    w.waiting.ask.shift()!(true);
    await flush();
    w.waiting.start.shift()!.resolve();
    await start;
    return { w, events };
  };
  {
    const { w, events } = await run();
    w.host.reset();
    w.emit({ id: ID, type: "final", text: "Alte Seite." });
    assert.deepEqual(events, []);
    assert.equal(w.calls.at(-1), `cancel ${ID}`);
    // Its sound goes nowhere now.
    w.speech!.audio(ID, "AAAA");
    w.pump();
    assert.equal(w.calls.filter((c) => c.startsWith("audio")).length, 0);
  }
  {
    const { w, events } = await run();
    w.host.interrupt();
    assert.deepEqual(events, [{ type: "error", code: "interrupted" }]);
    assert.equal(w.calls.at(-1), `cancel ${ID}`);
  }
  {
    // Interrupted while still starting: the start rejects with "interrupted".
    const w = wired();
    const start = w.speech!.start({ id: ID, purpose: "captions", language: "de-DE", sampleRate: 16000 }, () => {});
    w.pump();
    await flush();
    w.host.interrupt();
    await assert.rejects(start, (error: { code?: string }) => error.code === "interrupted");
  }
});

test("partials: at most about ten a second, the newest wins, a final replaces a waiting one", async () => {
  const w = wired();
  const events: { type: string; text?: string }[] = [];
  const start = w.speech!.start({ id: ID, purpose: "captions", language: "de-DE", sampleRate: 16000 }, (event) => events.push(JSON.parse(JSON.stringify(event))));
  w.pump();
  await flush();
  w.waiting.ask.shift()!(true);
  await flush();
  w.waiting.start.shift()!.resolve();
  await start;
  w.emit({ id: ID, type: "partial", text: "Ein" });
  w.emit({ id: ID, type: "partial", text: "Ein Satz" });
  w.emit({ id: ID, type: "partial", text: "Ein Satz mit" });
  assert.deepEqual(events.map((e) => e.text), ["Ein"]);
  w.time.advance(100);
  assert.deepEqual(events.map((e) => e.text), ["Ein", "Ein Satz mit"]);
  w.time.advance(10);
  w.emit({ id: ID, type: "partial", text: "Ein Satz mit Ende" });
  w.emit({ id: ID, type: "final", text: "Ein Satz mit Ende." });
  w.time.advance(500);
  assert.deepEqual(events.map((e) => `${e.type} ${e.text}`), ["partial Ein", "partial Ein Satz mit", "final Ein Satz mit Ende."]);
  assert.equal(w.time.pending, 0);
});

test("the shell: the bridge only with the module, every recognition ends with the page, on-device recognisers only", () => {
  const shell = read("src/screens/Shell.tsx");
  assert.match(shell, /speech: speechLinked/);
  assert.match(shell, /message\.type === "speech"\) speechHost\.current\?\.handle\(message\)/);
  assert.match(shell, /if \(onServer\(\)\) run\(speechScript\(detail\)\)/);
  // Another document, a crashed web content process, the window going.
  assert.match(shell, /const pageGone = \(\) => \{[^}]*proxy\?\.reset\(\);\s+speechHost\.current\?\.reset\(\);/);
  assert.match(shell, /if \(url\.split\("#"\)\[0\] !== pageUrl\.current\.split\("#"\)\[0\]\) pageGone\(\);/);
  assert.match(shell, /const processEnded = \(\) => \{\s*pageGone\(\);/);
  assert.match(shell, /onContentProcessDidTerminate=\{processEnded\}\s*onRenderProcessGone=\{processEnded\}/);
  assert.match(shell, /host\.dispose\(\)/);
  assert.match(shell, /state === "background"\) host\.interrupt\(\)/);

  const swift = read("modules/flowplan-speech/ios/FPLiveSpeech.swift");
  const module = read("modules/flowplan-speech/ios/FlowplanSpeechModule.swift");
  assert.match(swift, /requiresOnDeviceRecognition = true/);
  // A pass the recogniser ended by itself is followed by the next one.
  assert.match(swift, /if self\.passes\.last\?\.ended \?\? true \{ self\.begin\(\) \}/);
  assert.match(swift, /supportsOnDeviceRecognition else \{ return nil \}/);
  assert.match(swift, /guard recognizer\.supportsOnDeviceRecognition else \{ return \(nil, "language"\) \}/);
  assert.match(swift, /SpeechAnalyzer\(modules: \[transcriber\]\)/);
  assert.match(swift, /@available\(iOS 26\.0, \*\)/);
  // The app opens no microphone of its own and keeps nothing.
  assert.doesNotMatch(swift, /AVAudioEngine|AVAudioRecorder|inputNode|FileManager|write\(to:|NSLog|print\(/);
  for (const name of ["liveSupported", "liveAvailability", "livePermission", "liveStart", "liveAudio", "liveStop", "liveCancel", "liveDownload"])
    assert.match(module, new RegExp(`Function\\("${name}"\\)`), name);
  assert.match(module, /Events\("onSpeech"\)/);

  const kotlin = read("modules/flowplan-speech/android/src/main/java/app/flowplan/speech/LiveRecognition.kt");
  const androidModule = read("modules/flowplan-speech/android/src/main/java/app/flowplan/speech/FlowplanSpeechModule.kt");
  assert.match(kotlin, /createOnDeviceSpeechRecognizer/);
  assert.doesNotMatch(kotlin + androidModule, /createSpeechRecognizer\(/);
  assert.match(kotlin, /EXTRA_AUDIO_SOURCE, pipe\[0\]/);
  assert.match(kotlin, /EXTRA_AUDIO_SOURCE_SAMPLING_RATE, RATE/);
  assert.match(kotlin, /EXTRA_SEGMENTED_SESSION, RecognizerIntent\.EXTRA_AUDIO_SOURCE/);
  assert.doesNotMatch(kotlin, /AudioRecord\(|MediaRecorder|FileOutputStream|Log\.[dievw]\(/);
  for (const name of ["liveSupported", "liveAvailability", "liveStart", "liveAudio", "liveStop", "liveCancel", "liveDownload"])
    assert.match(androidModule, new RegExp(`Function\\("${name}"\\)`), name);
  assert.match(androidModule, /Events\("onSpeech"\)/);
});

test("the speech recognition permission names voice notes, calls and meeting recordings in every language", () => {
  const plist = read("app.config.ts").match(/NSSpeechRecognitionUsageDescription: "([^"]+)"/)?.[1];
  const english = JSON.parse(read("locales/en.json")).ios.NSSpeechRecognitionUsageDescription;
  assert.equal(plist, english);
  const texts = new Set<string>();
  for (const lang of ["de", "en", "es", "fr", "hi", "pl", "pt", "pt-BR", "ru", "zh", "zh-Hant"]) {
    const text = JSON.parse(read(`locales/${lang}.json`)).ios.NSSpeechRecognitionUsageDescription as string;
    assert.ok(text && text.includes("Flowplan"), lang);
    texts.add(text);
  }
  assert.equal(texts.size, 11);
});
