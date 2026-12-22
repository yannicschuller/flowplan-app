// Speech recognition on the device for the page (flowplan#1481, contract
// docs/specs/device-captions.md in Flowplan, version 1): live captions in
// calls, voice notes recorded in the page and the own microphone of meeting
// recordings. The page calls window.FlowplanApp.speech (bridge-script.ts,
// only in the instance's top frame), the app checks every message here,
// modules/flowplan-speech recognises (Apple's SpeechAnalyzer, else
// SFSpeechRecognizer on the device only; Android's on-device recognizer) and
// speechScript hands answers and events back as the event "flowplan:speech".
//
// The sound is the page's ("audio": "page"): its microphone with the
// browser's echo cancellation, 16-bit PCM, mono, 16 kHz, in Base64 pieces.
// The app opens no microphone of its own, and neither the sound nor the
// text is stored, logged or sent anywhere. Pure functions and the
// bookkeeping of the running ids; screens/Shell.tsx wires them up.

export type SpeechErrorCode = "permission" | "language" | "download" | "unavailable" | "busy" | "interrupted" | "error";
export const SPEECH_CODES: readonly SpeechErrorCode[] = ["permission", "language", "download", "unavailable", "busy", "interrupted", "error"];
export type SpeechPurpose = "captions" | "transcript";
export type SpeechRequest = { id: string; purpose: SpeechPurpose; language: string; sampleRate: 16000 };
export type SpeechLanguage = { tag: string; ready: boolean };
export type SpeechAvailability = {
  available: boolean;
  reason?: "unsupported-os" | "device-not-eligible" | "off" | "error";
  permission: "granted" | "prompt" | "denied";
  audio: "page";
  languages: SpeechLanguage[];
};
export type SpeechEvent = { type: "partial"; text: string } | { type: "final"; text: string; start?: number; end?: number } | { type: "error"; code: SpeechErrorCode };

export const SPEECH_LIMITS = {
  // A UUID; a little room for other spellings of one.
  id: 64,
  // 100 ms are 4268 characters of Base64; a page may hand more at once.
  audio: 64 * 1024,
  // At most 200 languages (section 2.1).
  languages: 200,
  // stop(): the page waits at most 15 s, the app settles in time.
  stopMs: 14_000,
};

// The page's message { type: "speech", op, call?, id?, … }, checked. call is
// the page's number for the promise to answer (availability, start, stop,
// download); id the recognition's UUID.
export type SpeechCall =
  | { op: "availability"; call: string }
  | { op: "start"; call: string; request: SpeechRequest }
  | { op: "stop"; call: string; id: string }
  | { op: "cancel"; id: string }
  | { op: "audio"; id: string; base64: string }
  | { op: "download"; call: string; language: string }
  | { op: "failed"; call: string; code: SpeechErrorCode };

const ID = /^[A-Za-z0-9-]{8,64}$/;
const CALL = /^s[0-9]{1,12}$/;
// BCP 47 with a hyphen (de-DE, zh-Hant-TW), as availability() lists them.
const TAG = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export const speechId = (value: unknown): string | null => (typeof value === "string" && ID.test(value) ? value : null);
export const speechTag = (value: unknown): string | null => (typeof value === "string" && TAG.test(value) ? value : null);

export function speechCall(message: { op?: unknown; call?: unknown; id?: unknown; request?: unknown; base64?: unknown; language?: unknown }): SpeechCall | null {
  const call = typeof message.call === "string" && CALL.test(message.call) ? message.call : null;
  switch (message.op) {
    case "availability":
      return call ? { op: "availability", call } : null;
    case "start": {
      if (!call) return null;
      const r = (message.request && typeof message.request === "object" ? message.request : {}) as Record<string, unknown>;
      const id = speechId(r.id);
      const language = speechTag(r.language);
      if (!id || (r.purpose !== "captions" && r.purpose !== "transcript") || r.sampleRate !== 16000) return { op: "failed", call, code: "error" };
      if (!language) return { op: "failed", call, code: "language" };
      return { op: "start", call, request: { id, purpose: r.purpose, language, sampleRate: 16000 } };
    }
    case "stop": {
      if (!call) return null;
      // An unknown id resolves (section 2.5); one that cannot be an id as well.
      const id = speechId(message.id);
      return id ? { op: "stop", call, id } : { op: "stop", call, id: "" };
    }
    case "cancel": {
      const id = speechId(message.id);
      return id ? { op: "cancel", id } : null;
    }
    case "audio": {
      const id = speechId(message.id);
      const base64 = message.base64;
      // Whole 16-bit samples only.
      if (!id || typeof base64 !== "string" || !base64 || base64.length > SPEECH_LIMITS.audio || base64.length % 4 !== 0 || !BASE64.test(base64)) return null;
      return { op: "audio", id, base64 };
    }
    case "download": {
      if (!call) return null;
      const language = speechTag(message.language);
      return language ? { op: "download", call, language } : { op: "failed", call, code: "language" };
    }
    default:
      return null;
  }
}

// What the module says, made safe for the page: at most 200 well-formed
// languages, the first of each tag; "available" only with one.
export function speechAvailability(raw: unknown): SpeechAvailability {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const seen = new Set<string>();
  const languages: SpeechLanguage[] = [];
  for (const entry of Array.isArray(r.languages) ? r.languages : []) {
    const tag = speechTag(typeof entry?.tag === "string" ? entry.tag.replace(/_/g, "-") : null);
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    languages.push({ tag, ready: entry.ready === true });
    if (languages.length >= SPEECH_LIMITS.languages) break;
  }
  const permission = r.permission === "granted" || r.permission === "denied" ? r.permission : "prompt";
  const reasons = ["unsupported-os", "device-not-eligible", "off", "error"] as const;
  if (r.available === true && languages.length > 0) return { available: true, permission, audio: "page", languages };
  const reason = reasons.includes(r.reason as (typeof reasons)[number]) ? (r.reason as SpeechAvailability["reason"]) : r.available === true ? "device-not-eligible" : "error";
  return { available: false, reason, permission, audio: "page", languages };
}

// The module's event, checked: text as the recogniser has it (trimmed,
// never empty), times as whole, non-negative milliseconds.
export function speechEvent(raw: unknown): SpeechEvent | null {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (r.type === "error") return { type: "error", code: speechCode(r.code) };
  if (r.type !== "partial" && r.type !== "final") return null;
  const text = typeof r.text === "string" ? r.text.trim() : "";
  if (!text) return null;
  if (r.type === "partial") return { type: "partial", text };
  const ms = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : undefined);
  const start = ms(r.start);
  const end = ms(r.end);
  return { type: "final", text, ...(start !== undefined && end !== undefined && end >= start ? { start, end } : {}) };
}

export const speechCode = (value: unknown): SpeechErrorCode => (SPEECH_CODES.includes(value as SpeechErrorCode) ? (value as SpeechErrorCode) : "error");
// The code of a rejected native call: its message is the code.
export const speechFailure = (error: unknown): SpeechErrorCode => speechCode(error instanceof Error ? error.message.replace(/^.*?\b(permission|language|download|unavailable|busy|interrupted|error)$/, "$1") : error);

// Back to the page: a call's answer, an id's event, or "ask again".
export type SpeechDetail = { call: string; ok: true; result?: unknown } | { call: string; ok: false; code: SpeechErrorCode } | { id: string; event: SpeechEvent } | { change: true };

export function speechScript(detail: SpeechDetail) {
  let clean: SpeechDetail;
  if ("change" in detail) clean = { change: true };
  else if ("event" in detail) clean = { id: String(detail.id), event: detail.event };
  else if (detail.ok) clean = detail.result === undefined ? { call: String(detail.call), ok: true } : { call: String(detail.call), ok: true, result: detail.result };
  else clean = { call: String(detail.call), ok: false, code: speechCode(detail.code) };
  // Text from the recogniser goes into a script: no "</script>", no line
  // separators that end a JavaScript string.
  const json = JSON.stringify(clean).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return `window.dispatchEvent(new CustomEvent("flowplan:speech", { detail: ${json} })); true;`;
}

// The running ids of one window. One at a time: the recogniser of a phone
// does one stream well; a second start is "busy" and the running one goes
// on (section 2.3). An id is "starting" until the module listens,
// "running", then "stopping" until its last final.
export type SpeechPhase = "starting" | "running" | "stopping";
export class SpeechSessions {
  private phases = new Map<string, SpeechPhase>();
  constructor(private max = 1) {}

  // "ok", or why not: another id runs ("busy"), this id is taken ("error").
  begin(id: string): "ok" | "busy" | "error" {
    if (this.phases.has(id)) return "error";
    if (this.phases.size >= this.max) return "busy";
    this.phases.set(id, "starting");
    return "ok";
  }
  // The module listens: false when the id was cancelled meanwhile (the
  // module's recognition must go then).
  started(id: string): boolean {
    if (this.phases.get(id) !== "starting") return false;
    this.phases.set(id, "running");
    return true;
  }
  // stop(): true when there is something to settle.
  stopping(id: string): boolean {
    const phase = this.phases.get(id);
    if (phase === "running") {
      this.phases.set(id, "stopping");
      return true;
    }
    return false;
  }
  phase(id: string): SpeechPhase | undefined {
    return this.phases.get(id);
  }
  // Events go to the page only for an id that has started and not ended.
  delivers(id: string): boolean {
    const phase = this.phases.get(id);
    return phase === "running" || phase === "stopping";
  }
  // Gone (cancel, the end after stop, an error): whether it was there.
  end(id: string): boolean {
    return this.phases.delete(id);
  }
  // Everything (a reload, another page, the app in the background): the ids
  // that were there, for the module to cancel.
  clear(): string[] {
    const ids = [...this.phases.keys()];
    this.phases.clear();
    return ids;
  }
  ids(): string[] {
    return [...this.phases.keys()];
  }
  get size() {
    return this.phases.size;
  }
}

// What the host needs of the device (screens/Shell.tsx hands the module and
// the permission of the platform; the tests a fake).
export type SpeechNative = {
  availability(): Promise<unknown>;
  // Asks for what recognition needs, once a person waits for it (start):
  // whether it is granted now.
  ask(): Promise<boolean>;
  start(id: string, language: string, purpose: SpeechPurpose): Promise<void>;
  audio(id: string, base64: string): void;
  // Settles; the module's "end" event for the id follows the last final.
  stop(id: string): Promise<void>;
  cancel(id: string): void;
  download(language: string): Promise<void>;
  listen(listener: (event: Record<string, unknown>) => void): { remove(): void };
};
type Timers = { set: (run: () => void, ms: number) => unknown; clear: (timer: unknown) => void; now: () => number };
const realTimers: Timers = { set: (run, ms) => setTimeout(run, ms), clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>), now: () => Date.now() };

// One window's speech: the page's messages in, the module's events and the
// answers out (answer() runs speechScript in the page, only while it is the
// instance's). Nothing of the sound or the text is kept beyond a partial
// that waits for its tenth of a second.
export class SpeechHost {
  private sessions = new SpeechSessions();
  private starts = new Map<string, string>();
  private stops = new Map<string, { call: string; timer: unknown }>();
  private partials = new Map<string, { text: string; at: number; timer: unknown }>();
  private subscription: { remove(): void };

  constructor(
    private native: SpeechNative,
    private answer: (detail: SpeechDetail) => void,
    private timers: Timers = realTimers,
  ) {
    this.subscription = native.listen((event) => this.fromNative(event));
  }

  handle(message: Parameters<typeof speechCall>[0]) {
    const call = speechCall(message);
    if (!call) return;
    switch (call.op) {
      case "failed":
        return this.answer({ call: call.call, ok: false, code: call.code });
      case "availability":
        return void this.native.availability().then(
          (raw) => this.answer({ call: call.call, ok: true, result: speechAvailability(raw) }),
          () => this.answer({ call: call.call, ok: true, result: speechAvailability({ available: false, reason: "error" }) }),
        );
      case "start":
        return void this.start(call.call, call.request);
      case "audio":
        if (this.sessions.phase(call.id) === "running") this.native.audio(call.id, call.base64);
        return;
      case "stop":
        return this.stop(call.call, call.id);
      case "cancel":
        return this.cancel(call.id);
      case "download":
        return void this.native.download(call.language).then(
          () => {
            this.answer({ call: call.call, ok: true });
            this.answer({ change: true });
          },
          (error: unknown) => {
            const code = speechFailure(error);
            this.answer({ call: call.call, ok: false, code: code === "error" ? "download" : code });
          },
        );
    }
  }

  private async start(call: string, request: SpeechRequest) {
    const { id } = request;
    const begun = this.sessions.begin(id);
    if (begun !== "ok") return this.answer({ call, ok: false, code: begun });
    this.starts.set(id, call);
    const fail = (code: SpeechErrorCode) => {
      // Cancelled meanwhile: the page has given up on this start already.
      if (this.sessions.phase(id) !== "starting") return;
      this.sessions.end(id);
      this.starts.delete(id);
      this.answer({ call, ok: false, code });
    };
    let granted = false;
    try {
      granted = await this.native.ask();
    } catch {
      granted = false;
    }
    // A prompt may have changed what availability() says.
    this.answer({ change: true });
    if (this.sessions.phase(id) !== "starting") return;
    if (!granted) return fail("permission");
    try {
      await this.native.start(id, request.language, request.purpose);
    } catch (error) {
      return fail(speechFailure(error));
    }
    this.starts.delete(id);
    if (!this.sessions.started(id)) {
      // Cancelled (or the page went) while the module got ready.
      this.native.cancel(id);
      return;
    }
    this.answer({ call, ok: true });
  }

  private stop(call: string, id: string) {
    if (!this.sessions.stopping(id)) {
      // Still starting: nothing heard yet, nothing to settle.
      if (this.sessions.phase(id) === "starting") this.cancel(id);
      return this.answer({ call, ok: true });
    }
    const timer = this.timers.set(() => this.ended(id, true), SPEECH_LIMITS.stopMs);
    this.stops.set(id, { call, timer });
    this.native.stop(id).catch(() => this.ended(id, true));
  }

  private cancel(id: string) {
    const known = this.sessions.end(id);
    this.starts.delete(id);
    this.dropPartial(id);
    const stop = this.stops.get(id);
    if (stop) {
      this.timers.clear(stop.timer);
      this.stops.delete(id);
      this.answer({ call: stop.call, ok: true });
    }
    if (known) this.native.cancel(id);
  }

  // After stop: the last final is out (or the time is up).
  private ended(id: string, force: boolean) {
    const stop = this.stops.get(id);
    if (!stop) return;
    this.timers.clear(stop.timer);
    this.stops.delete(id);
    this.flushPartial(id);
    this.sessions.end(id);
    if (force) this.native.cancel(id);
    this.answer({ call: stop.call, ok: true });
  }

  private fromNative(raw: Record<string, unknown>) {
    const id = speechId(raw?.id);
    if (!id || !this.sessions.delivers(id)) return;
    if (raw.type === "end") return this.ended(id, false);
    const event = speechEvent(raw);
    if (!event) return;
    if (event.type === "partial") return this.partial(id, event.text);
    // A partial nobody saw is replaced by what settles it.
    this.dropPartial(id);
    if (event.type === "error") {
      const stop = this.stops.get(id);
      this.sessions.end(id);
      this.answer({ id, event });
      if (stop) {
        this.timers.clear(stop.timer);
        this.stops.delete(id);
        this.answer({ call: stop.call, ok: true });
      }
      return;
    }
    this.answer({ id, event });
  }

  // At most about ten partials a second (section 2.4); the newest wins.
  private partial(id: string, text: string) {
    const now = this.timers.now();
    const held = this.partials.get(id);
    if (held?.timer) {
      held.text = text;
      return;
    }
    if (held && now - held.at < 100) {
      held.text = text;
      held.timer = this.timers.set(() => this.flushPartial(id), 100 - (now - held.at));
      return;
    }
    this.partials.set(id, { text, at: now, timer: null });
    this.answer({ id, event: { type: "partial", text } });
  }
  private flushPartial(id: string) {
    const held = this.partials.get(id);
    if (!held?.timer) return;
    this.timers.clear(held.timer);
    held.timer = null;
    held.at = this.timers.now();
    if (this.sessions.delivers(id)) this.answer({ id, event: { type: "partial", text: held.text } });
  }
  private dropPartial(id: string) {
    const held = this.partials.get(id);
    if (held?.timer) this.timers.clear(held.timer);
    this.partials.delete(id);
  }

  // The page reloads or goes (or the window closes): everything stops, and
  // nothing more reaches a page.
  reset() {
    for (const stop of this.stops.values()) this.timers.clear(stop.timer);
    for (const held of this.partials.values()) if (held.timer) this.timers.clear(held.timer);
    this.stops.clear();
    this.partials.clear();
    this.starts.clear();
    for (const id of this.sessions.clear()) this.native.cancel(id);
  }

  // The app went to the background (or the audio was taken): the page hears
  // "interrupted" for what ran, and tries again when it can.
  interrupt() {
    for (const [id, call] of this.starts) if (this.sessions.phase(id) === "starting") this.answer({ call, ok: false, code: "interrupted" });
    const running = [...this.delivering()];
    for (const id of running) this.answer({ id, event: { type: "error", code: "interrupted" } });
    for (const stop of this.stops.values()) this.answer({ call: stop.call, ok: true });
    this.reset();
  }
  private *delivering() {
    for (const id of this.sessions.ids()) if (this.sessions.delivers(id)) yield id;
  }

  // Back in the foreground, a permission or a model changed: the page asks again.
  changed() {
    this.answer({ change: true });
  }

  dispose() {
    this.reset();
    this.subscription.remove();
  }
}
