// Captures waiting on the device (flowplan#1042): Save in the capture
// sheet without a connection – no answer at all, a timeout, the gateway
// while the instance restarts – keeps the capture here, per profile, and
// sends it later, in the order it was captured: when the app starts, comes
// to the foreground, has registered with the instance or the network comes
// back (src/native/capture-queue.ts), and in between every now and then
// while the app is in front (src/capture-retry.ts).
//
// Each capture keeps the Idempotency-Key it got when it was captured
// (src/idempotency.ts): a capture that arrived although its answer did not
// is not created twice. It also keeps the day, time zone and language of
// that moment, so "tomorrow 3pm" means the day after it was typed, and
// "Due today" that day. A refusal (4xx: the target is gone, no permission)
// keeps the capture as failed until the person picks another target or
// discards it – nothing is dropped silently. What has a file (photos, voice
// memos, scans) is kept here before it is sent (sendNow): an upload takes
// minutes on a slow line, and the app may end before it does. Pure, so the
// tests run it in Node; the files are src/native/capture-queue.ts's.
import { captureRequest, uploadCapture, widgetAction, type ActionName, type ApiResult, type Connection } from "./widgets/api";
import { saveImport, saveScan } from "./capture";
import { storedRow } from "./capture-draft";
import { movedExtras, parseExtras, skippedOf, type CaptureExtras } from "./capture-fields";
import { percentOf, type SentBytes } from "./time-limit";

// `rowId`: an existing entry of the database `id` (flowplan#1930, kind "entry").
export type QueueTarget = { id: string; name: string; kind: string; rowId?: string };
export type QueuedFile = { uri: string; name: string; type: string };
// With the new record's properties and template (flowplan#1936, #1937), if chosen.
export type QueuedCapture = CaptureExtras & {
  // The Idempotency-Key, made once when the capture was saved; also its id here.
  key: string;
  at: number;
  // "scan": its recognised text is `text`; "import": a file picked instead.
  mode: "note" | "task" | "photo" | "voice" | "scan" | "import";
  target: QueueTarget;
  title: string;
  text: string;
  dueToday: boolean;
  // The device's day, time zone and language when it was captured.
  today: string;
  zone: string;
  locale: string;
  // All but notes and tasks: the queue's own copy of the file.
  file?: QueuedFile;
  // The instance refused it (4xx); waits for another target or "Discard".
  failed?: { status: number; error: string; detail?: string };
};

// More than this waits nowhere: Save then says "not saved" as before.
export const MAX_QUEUE = 200;

const KEY = /^[A-Za-z0-9_-]{8,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MODES = ["note", "task", "photo", "voice", "scan", "import"] as const;
const str = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");

function parseItem(value: unknown): QueuedCapture | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  const target = (item.target ?? null) as Record<string, unknown> | null;
  const file = (item.file ?? null) as Record<string, unknown> | null;
  const failed = (item.failed ?? null) as Record<string, unknown> | null;
  if (typeof item.key !== "string" || !KEY.test(item.key)) return null;
  if (!MODES.includes(item.mode as QueuedCapture["mode"])) return null;
  if (!target || typeof target.id !== "string" || !UUID.test(target.id)) return null;
  const row = storedRow(target);
  if (!row) return null;
  if (typeof item.today !== "string" || !DAY.test(item.today)) return null;
  const mode = item.mode as QueuedCapture["mode"];
  const withFile = mode !== "note" && mode !== "task";
  if (withFile && (!file || typeof file.uri !== "string" || !file.uri)) return null;
  const title = str(item.title, 10_000),
    text = str(item.text, 100_000);
  if (!withFile && !title.trim() && !text.trim()) return null;
  return {
    key: item.key,
    at: typeof item.at === "number" && Number.isFinite(item.at) ? item.at : 0,
    mode,
    target: { id: target.id.toLowerCase(), name: str(target.name, 200), kind: str(target.kind, 20), ...row },
    title,
    text,
    dueToday: item.dueToday === true,
    today: item.today,
    zone: str(item.zone, 100),
    locale: str(item.locale, 10),
    ...(withFile || row.rowId ? {} : parseExtras(item)),
    ...(withFile && file ? { file: { uri: String(file.uri), name: str(file.name, 200) || "file", type: str(file.type, 100) || "application/octet-stream" } } : {}),
    ...(failed ? { failed: { status: typeof failed.status === "number" ? failed.status : 0, error: str(failed.error, 500), ...(failed.detail ? { detail: str(failed.detail, 500) } : {}) } } : {}),
  };
}

// The stored queue, read carefully: what is not a capture is left out.
export function parseQueue(raw: string | null | undefined): QueuedCapture[] {
  try {
    const value = JSON.parse(raw || "[]") as unknown;
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    return value
      .map(parseItem)
      .filter((item): item is QueuedCapture => !!item && !seen.has(item.key) && !!seen.add(item.key))
      .slice(0, MAX_QUEUE);
  } catch {
    return [];
  }
}
export const serializeQueue = (items: QueuedCapture[]) => (items.length ? JSON.stringify(items) : null);

// The captures still to send (not the refused ones).
export const waitingOf = (items: QueuedCapture[]) => items.filter((item) => !item.failed);
export const failedOf = (items: QueuedCapture[]) => items.filter((item) => !!item.failed);

// Whether a failed Save is kept on the device: no answer (offline, a
// timeout), or the gateway while the instance restarts. A refusal (4xx)
// is shown in the sheet as before.
export function queueable(result: ApiResult<unknown>): boolean {
  if (result.ok || "signedOut" in result) return false;
  return result.status === 0 || result.status === 502 || result.status === 503 || result.status === 504;
}

// Save into an existing entry (flowplan#1930) the instance refuses since the
// entry is gone or no longer the person's to edit: kept too, so that it
// shows as refused with "Save elsewhere" – a remembered entry cannot be
// checked before, and a voice memo would be lost.
export const entryRefused = (target: { rowId?: string }, result: ApiResult<unknown>) => !!target.rowId && !result.ok && "status" in result && (result.status === 403 || result.status === 404);

// What an answer means for a capture in the queue: sent (gone from the
// queue), refused (kept as failed), or wait (kept; the run stops so that
// nothing overtakes it, unless a file is held up) – also when signed out,
// until signed in again.
export type Outcome = "sent" | "refused" | "wait" | "signedOut";
export function outcomeOf(result: ApiResult<unknown>): Outcome {
  if (result.ok) return "sent";
  if ("signedOut" in result) return "signedOut";
  const status = result.status;
  // 408 timeout, 409 still working on the same key, 429 too many requests.
  if (status >= 400 && status < 500 && status !== 408 && status !== 409 && status !== 429) return "refused";
  return "wait";
}

// What Save of a note or task sends for a queued capture: the same body as
// the sheet sent (src/widgets/api.ts captureRequest), with the day, zone
// and language of the moment it was captured.
export function queuedRequest(item: QueuedCapture): { action: ActionName; body: Record<string, unknown> } {
  const { action, body } = captureRequest({
    mode: item.mode === "task" ? "task" : "note",
    targetId: item.target.id,
    rowId: item.target.rowId,
    title: item.title,
    text: item.text,
    dueToday: item.dueToday,
    today: item.today,
    shorthand: { locale: item.locale, zone: item.zone },
    fields: item.fields,
    templateId: item.templateId,
  });
  return { action, body };
}

// A capture to the instance, with the key it got when it was captured.
// `stop` ends the upload of a file (discarded meanwhile).
export function sendCapture(connection: Connection, item: QueuedCapture, onProgress?: SentBytes, stop?: AbortSignal): Promise<Answer> {
  const { key, file } = item;
  if (file) {
    const to = { targetId: item.target.id, rowId: item.target.rowId, file };
    if (item.mode === "scan") return saveScan(connection, { ...to, title: item.title, text: item.text }, undefined, key, undefined, onProgress, stop);
    if (item.mode === "import") return saveImport(connection, to, undefined, key, undefined, onProgress, stop);
    return uploadCapture(connection, { ...to, type: item.mode === "voice" ? "voice" : "photo", title: item.title.trim() || undefined }, undefined, key, undefined, onProgress, stop);
  }
  const { action, body } = queuedRequest(item);
  return widgetAction<{ url?: string; skipped?: unknown }>(connection, action, body, undefined, key);
}

export interface QueueFiles {
  read(profile: string): Promise<string | null>;
  write(profile: string, text: string | null): Promise<void>;
  // The queue's own copy of a photo or voice memo (the picker's and the
  // recorder's files are temporary).
  keep(profile: string, key: string, file: QueuedFile): Promise<QueuedFile>;
  drop(profile: string, file: QueuedFile): Promise<void>;
}
export type Answer = ApiResult<{ url?: string; skipped?: unknown }>;
export type Sender = (profile: string, item: QueuedCapture, onProgress?: SentBytes, stop?: AbortSignal) => Promise<Answer>;
// `skipped`: the properties the instance did not take.
export type SentCapture = { key: string; url?: string; skipped?: string[] };
export type FlushResult = { sent: SentCapture[]; refused: string[]; stopped: "wait" | "signedOut" | null };
type Listener = (profile: string, items: QueuedCapture[], sent: SentCapture[]) => void;
type OutcomeListener = (profile: string, outcome: Outcome) => void;
// How far the upload of a capture is, in percent; null: none runs any more.
type ProgressListener = (profile: string, key: string, percent: number | null) => void;

// How long a registration waits for captures that are not on their way right
// now (settled).
export const SETTLE_WAIT = 60_000;

// A registration replaces the device token, also while a capture sent with
// the one before is on its way – on a slow line for minutes, and refused at
// the end of it. With another token there by then it goes once more.
export async function withCurrentToken<T>(connection: () => Connection | null, send: (connection: Connection) => Promise<ApiResult<T>>): Promise<ApiResult<T>> {
  const first = connection();
  if (!first) return { ok: false, signedOut: true };
  const answer = await send(first);
  const now = connection();
  return !answer.ok && "signedOut" in answer && now && now.token !== first.token ? send(now) : answer;
}

// A file the instance can be reached for but that did not get through: the
// line is too slow for it, or the instance still works on it or fails at it.
// What comes after it goes first then; without a connection, or while the
// instance restarts, everything waits.
const heldUp = (item: QueuedCapture, answer: Answer) =>
  !!item.file &&
  !answer.ok &&
  "status" in answer &&
  (answer.begun === true || answer.status === 408 || answer.status === 409 || (answer.status >= 500 && answer.status !== 502 && answer.status !== 503));

function sentOf(key: string, answer: Answer): SentCapture {
  const url = answer.ok && typeof answer.value.url === "string" ? answer.value.url : undefined;
  const skipped = answer.ok ? skippedOf(answer.value) : [];
  return { key, ...(url ? { url } : {}), ...(skipped.length ? { skipped } : {}) };
}

// `gone`: discarded while it was on its way; whatever came back is about
// nothing any more.
type Delivered = { answer: Answer; outcome: Outcome; gone?: boolean };

export class CaptureQueue {
  private loaded = new Map<string, Promise<QueuedCapture[]>>();
  // Changes of one profile's queue one after another.
  private locks = new Map<string, Promise<unknown>>();
  private running = new Map<string, Promise<FlushResult>>();
  private again = new Set<string>();
  private listeners = new Set<Listener>();
  private progress = new Set<ProgressListener>();
  private outcomes = new Set<OutcomeListener>();
  // On its way right now, by key: never sent twice at a time.
  private sending = new Map<string, Promise<Delivered>>();
  // Ends the ones on their way, by key (discard).
  private stops = new Map<string, AbortController>();
  // Files held up the last time (heldUp), by key: tried after the others.
  private late = new Set<string>();
  // Profiles whose device token the instance refused the last time: their
  // captures wait for the next registration.
  private refused = new Set<string>();
  // When a registration first waited for a capture, by key (settled).
  private asked = new Map<string, number>();
  private steps = new Set<() => void>();

  constructor(
    private files: QueueFiles,
    private send: Sender,
  ) {}

  private load(profile: string) {
    let items = this.loaded.get(profile);
    if (!items) {
      items = this.files.read(profile).then(parseQueue);
      this.loaded.set(profile, items);
      // Not readable right now (an iPhone started and not unlocked yet): asked
      // again the next time, and nothing is written over it.
      items.catch(() => this.loaded.delete(profile));
    }
    return items;
  }

  private write(profile: string, items: QueuedCapture[]): Promise<boolean> {
    this.loaded.set(profile, Promise.resolve(items));
    return this.files.write(profile, serializeQueue(items)).then(
      () => true,
      () => false,
    );
  }

  // The files of the captures that are no longer in the list.
  private async drop(profile: string, before: QueuedCapture[], now: QueuedCapture[]) {
    for (const { key, file } of before) if (file && !now.some((item) => item.key === key)) await this.files.drop(profile, file).catch(() => {});
  }

  // One change at a time: read, change, write, tell the listeners. The files
  // of what is gone go after the list is written: the app may end in between,
  // and a capture in the list without its file could never be sent.
  private change<T>(profile: string, update: (items: QueuedCapture[]) => Promise<{ items: QueuedCapture[]; value: T; sent?: SentCapture[] }>): Promise<T> {
    const previous = this.locks.get(profile) ?? Promise.resolve();
    const next = previous.then(async () => {
      const before = await this.load(profile);
      const { items, value, sent = [] } = await update(before);
      if (items !== before) {
        if (!(await this.write(profile, items))) {
          // No space left for the list. A new capture would be gone with the
          // app, so it is not kept; the files that go make room.
          const kept = items.length > before.length ? before : items;
          await this.drop(profile, [...before, ...items], kept);
          await this.write(profile, kept);
          if (kept === before) throw new Error("not written");
        }
        await this.drop(profile, before, items);
        for (const listener of [...this.listeners])
          try {
            listener(profile, items, sent);
          } catch {}
        this.step();
      }
      return value;
    });
    this.locks.set(
      profile,
      next.catch(() => {}),
    );
    return next;
  }

  items(profile: string): Promise<QueuedCapture[]> {
    return (this.locks.get(profile) ?? Promise.resolve()).then(() => this.load(profile)).catch(() => []);
  }

  // Returns the listener's removal.
  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onProgress(listener: ProgressListener): () => void {
    this.progress.add(listener);
    return () => {
      this.progress.delete(listener);
    };
  }

  // After every capture that was sent or tried. Returns the listener's removal.
  onOutcome(listener: OutcomeListener): () => void {
    this.outcomes.add(listener);
    return () => {
      this.outcomes.delete(listener);
    };
  }

  // Whether something waits that only has to be tried again (a refused token
  // needs a registration first).
  async left(profile: string): Promise<boolean> {
    return !this.refused.has(profile) && waitingOf(await this.items(profile)).length > 0;
  }

  // Resolves when a registration may replace the profile's device token. An
  // instance knows a capture it has got already by its key and the device's
  // entry, which older instances make anew with every registration: what was
  // on its way when the app ended, sent once more after it, would be there
  // twice. So what waits goes first, with the token it was sent with. For one
  // on its way as long as it takes (it has a time limit of its own), for the
  // others at most `ms`, and not at all once the token is refused.
  async settled(profile: string, ms = SETTLE_WAIT): Promise<void> {
    for (;;) {
      const items = waitingOf(await this.items(profile));
      if (!items.length || this.refused.has(profile)) return;
      const now = Date.now();
      for (const { key } of items) if (!this.asked.has(key)) this.asked.set(key, now);
      const left = Math.max(...items.map(({ key }) => this.asked.get(key)! + ms - now));
      const sending = items.some(({ key }) => this.sending.has(key));
      if (!sending && left <= 0) return;
      await new Promise<void>((resolve) => {
        const timer = sending ? undefined : setTimeout(() => step(), left);
        const step = () => {
          clearTimeout(timer);
          this.steps.delete(step);
          resolve();
        };
        this.steps.add(step);
      });
    }
  }

  private step() {
    for (const step of [...this.steps]) step();
  }

  // Whether a new capture has to wait behind these: not behind a file held up
  // or on its way right now.
  behind(items: QueuedCapture[]): boolean {
    return waitingOf(items).some((item) => !item.file || !(this.late.has(item.key) || this.sending.has(item.key)));
  }

  // Keeps a capture (once per key: Save again adds nothing). False: the
  // queue is full.
  add(profile: string, item: QueuedCapture): Promise<boolean> {
    return this.change(profile, async (items) => {
      if (items.some((each) => each.key === item.key)) return { items, value: true };
      if (items.length >= MAX_QUEUE) return { items, value: false };
      const file = item.file ? await this.files.keep(profile, item.key, item.file) : undefined;
      const { failed: _failed, ...rest } = item;
      return { items: [...items, { ...rest, ...(file ? { file } : {}) }], value: true };
    });
  }

  // "Discard": gone, with its file, also while it is on its way.
  discard(profile: string, key: string): Promise<void> {
    this.stops.get(key)?.abort();
    this.late.delete(key);
    this.asked.delete(key);
    return this.change(profile, async (items) => {
      const item = items.find((each) => each.key === key);
      return { items: item ? items.filter((each) => each !== item) : items, value: undefined };
    });
  }

  // "Save elsewhere" for a refused capture: waits again, at its place in the
  // order, with the same key – the refusal created nothing (the instance
  // keeps no answer but a success for a key). What belongs to the old
  // database (properties, template) does not go to another one.
  retarget(profile: string, key: string, target: QueueTarget): Promise<void> {
    return this.change(profile, async (items) => {
      if (!items.some((each) => each.key === key)) return { items, value: undefined };
      return {
        items: items.map((each) => (each.key === key ? (({ failed: _failed, fields: _fields, fieldNames: _names, templateId: _id, templateName: _name, ...rest }) => ({ ...rest, ...movedExtras(each, target).kept, target: { id: target.id, name: target.name, kind: target.kind, ...(target.rowId ? { rowId: target.rowId } : {}) } }))(each) : each)),
        value: undefined,
      };
    });
  }

  // Keeps a capture with a file and sends it at once, whatever else waits:
  // what the instance answered. Without an answer it waits here like the
  // others, refused it is kept as failed. null: it cannot be kept (the queue
  // or the device is full), and nothing was sent. `kept`: the queue has it
  // now, and it is on its way.
  async sendNow(profile: string, item: QueuedCapture, kept: () => void = () => {}): Promise<Answer | null> {
    if (!(await this.add(profile, item).catch(() => false))) return null;
    kept();
    const own = (await this.items(profile)).find((each) => each.key === item.key);
    return own ? (await this.sendOne(profile, own)).answer : null;
  }

  // Sends what waits, oldest first. A capture without an answer stops the
  // run (it and everything after it wait for the next one), but a file that
  // is held up holds up nothing else; a refused one is kept as failed and
  // the run goes on. One run per profile at a time – asked again meanwhile,
  // it runs once more afterwards.
  flush(profile: string): Promise<FlushResult> {
    const running = this.running.get(profile);
    if (running) {
      this.again.add(profile);
      return running;
    }
    const run = (async () => {
      const total: FlushResult = { sent: [], refused: [], stopped: null };
      // Held up in this run: not sent again before the next one.
      const over = new Set<string>();
      do {
        this.again.delete(profile);
        const once = await this.flushOnce(profile, over);
        total.sent.push(...once.sent);
        total.refused.push(...once.refused);
        total.stopped = once.stopped;
      } while (this.again.has(profile) && !total.stopped);
      return total;
    })().finally(() => {
      this.running.delete(profile);
      this.again.delete(profile);
    });
    this.running.set(profile, run);
    return run;
  }

  private async flushOnce(profile: string, over: Set<string>): Promise<FlushResult> {
    const result: FlushResult = { sent: [], refused: [], stopped: null };
    const tried = new Set<string>();
    for (;;) {
      const left = waitingOf(await this.items(profile)).filter((item) => !tried.has(item.key) && !over.has(item.key));
      const next = left.find((item) => !this.late.has(item.key)) ?? left[0];
      if (!next) return result;
      tried.add(next.key);
      const { answer, outcome, gone } = await this.sendOne(profile, next);
      if (gone) continue;
      if (outcome === "sent") result.sent.push(sentOf(next.key, answer));
      else if (outcome === "refused") result.refused.push(next.key);
      else if (heldUp(next, answer)) over.add(next.key);
      else {
        result.stopped = outcome;
        return result;
      }
    }
  }

  // One capture to the instance, and what its answer means for the queue.
  private sendOne(profile: string, item: QueuedCapture) {
    const running = this.sending.get(item.key);
    if (running) return running;
    const run = this.deliver(profile, item).finally(() => {
      this.sending.delete(item.key);
      if (item.file) this.report(profile, item.key, null);
      this.step();
    });
    this.sending.set(item.key, run);
    return run;
  }

  private report(profile: string, key: string, percent: number | null) {
    for (const listener of [...this.progress])
      try {
        listener(profile, key, percent);
      } catch {}
  }

  private async deliver(profile: string, item: QueuedCapture): Promise<Delivered> {
    let last = 0;
    const stop = new AbortController();
    this.stops.set(item.key, stop);
    if (item.file) this.report(profile, item.key, 0);
    const answer: Answer = await this.send(profile, item, (sent, total) => {
      const percent = percentOf(sent, total);
      if (percent !== last) this.report(profile, item.key, (last = percent));
    }, stop.signal).catch(() => ({ ok: false, status: 0, error: "" }));
    this.stops.delete(item.key);
    const outcome = outcomeOf(answer);
    if (stop.signal.aborted) return { answer, outcome, gone: true };
    if (outcome === "signedOut") this.refused.add(profile);
    else this.refused.delete(profile);
    if (heldUp(item, answer)) this.late.add(item.key);
    else this.late.delete(item.key);
    if (outcome === "sent" || outcome === "refused") this.asked.delete(item.key);
    if (outcome === "sent") {
      await this.change(profile, async (items) => {
        const own = items.find((each) => each.key === item.key);
        if (!own) return { items, value: undefined };
        return { items: items.filter((each) => each !== own), value: undefined, sent: [sentOf(item.key, answer)] };
      });
    } else if (outcome === "refused") {
      const failed = !answer.ok && "status" in answer ? { status: answer.status, error: answer.error || "", ...(answer.detail ? { detail: answer.detail } : {}) } : { status: 0, error: "" };
      await this.change(profile, async (items) => {
        if (!items.some((each) => each.key === item.key)) return { items, value: undefined };
        return { items: items.map((each) => (each.key === item.key ? { ...each, failed } : each)), value: undefined };
      });
    }
    for (const listener of [...this.outcomes])
      try {
        listener(profile, outcome);
      } catch {}
    return { answer, outcome };
  }

  // The profile is gone (signed out for good, removed): its queue too.
  forget(profile: string): Promise<void> {
    return this.change(profile, async (items) => ({ items: items.length ? [] : items, value: undefined }));
  }
}

// "Save to" without a connection: the targets as the sheet last loaded them
// and the person's capture default, kept per profile next to the queue.
export type CachedChoice = { id: string; name: string; kind: string; space?: string; workspace?: string; inbox?: boolean };
export type TargetCache = { choices: CachedChoice[]; fallback: QueueTarget | null };
export const MAX_CACHED_TARGETS = 500;
const cachedTarget = (value: unknown): CachedChoice | null => {
  const item = (value ?? null) as Record<string, unknown> | null;
  if (!item || typeof item.id !== "string" || !UUID.test(item.id) || typeof item.name !== "string" || !item.name) return null;
  return {
    id: item.id.toLowerCase(),
    name: item.name.slice(0, 200),
    kind: str(item.kind, 20),
    ...(item.space ? { space: str(item.space, 200) } : {}),
    ...(item.workspace ? { workspace: str(item.workspace, 200) } : {}),
    ...(item.inbox === true ? { inbox: true } : {}),
  };
};
export function parseTargetCache(raw: string | null | undefined): TargetCache {
  try {
    const value = JSON.parse(raw || "null") as Record<string, unknown> | null;
    const choices = Array.isArray(value?.choices) ? value.choices.map(cachedTarget).filter((c): c is CachedChoice => !!c).slice(0, MAX_CACHED_TARGETS) : [];
    const fallback = cachedTarget(value?.fallback);
    return { choices, fallback: fallback ? { id: fallback.id, name: fallback.name, kind: fallback.kind } : null };
  } catch {
    return { choices: [], fallback: null };
  }
}
export const serializeTargetCache = (cache: TargetCache) =>
  JSON.stringify({ choices: cache.choices.slice(0, MAX_CACHED_TARGETS).map(cachedTarget).filter(Boolean), fallback: cache.fallback });
