// Captures waiting on the device (flowplan#1042): Save in the capture
// sheet without a connection – no answer at all, a timeout, the gateway
// while the instance restarts – keeps the capture here, per profile, and
// sends it later, in the order it was captured: when the app starts, comes
// to the foreground or the network comes back (src/native/capture-queue.ts).
//
// Each capture keeps the Idempotency-Key it got when it was captured
// (src/idempotency.ts): a capture that arrived although its answer did not
// is not created twice. It also keeps the day, time zone and language of
// that moment, so "tomorrow 3pm" means the day after it was typed, and
// "Due today" that day. A refusal (4xx: the target is gone, no permission)
// keeps the capture as failed until the person picks another target or
// discards it – nothing is dropped silently. Pure, so the tests run it in
// Node; the files are src/native/capture-queue.ts's.
import { captureRequest, type ActionName, type ApiResult } from "./widgets/api";
import { storedRow } from "./capture-draft";
import { movedExtras, parseExtras, skippedOf, type CaptureExtras } from "./capture-fields";

// `rowId`: an existing entry of the database `id` (flowplan#1930, kind "entry").
export type QueueTarget = { id: string; name: string; kind: string; rowId?: string };
export type QueuedFile = { uri: string; name: string; type: string };
// With the new record's properties and template (flowplan#1936, #1937), if chosen.
export type QueuedCapture = CaptureExtras & {
  // The Idempotency-Key, made once when the capture was saved; also its id here.
  key: string;
  at: number;
  mode: "note" | "task" | "photo" | "voice";
  target: QueueTarget;
  title: string;
  text: string;
  dueToday: boolean;
  // The device's day, time zone and language when it was captured.
  today: string;
  zone: string;
  locale: string;
  // A photo or voice memo: the queue's own copy of the file.
  file?: QueuedFile;
  // The instance refused it (4xx); waits for another target or "Discard".
  failed?: { status: number; error: string; detail?: string };
};

// More than this waits nowhere: Save then says "not saved" as before.
export const MAX_QUEUE = 200;

const KEY = /^[A-Za-z0-9_-]{8,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MODES = ["note", "task", "photo", "voice"] as const;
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
  const withFile = mode === "photo" || mode === "voice";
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
// nothing overtakes it) – also when signed out, until signed in again.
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

export interface QueueFiles {
  read(profile: string): Promise<string | null>;
  write(profile: string, text: string | null): Promise<void>;
  // The queue's own copy of a photo or voice memo (the picker's and the
  // recorder's files are temporary).
  keep(profile: string, key: string, file: QueuedFile): Promise<QueuedFile>;
  drop(profile: string, file: QueuedFile): Promise<void>;
}
export type Sender = (profile: string, item: QueuedCapture) => Promise<ApiResult<{ url?: string; skipped?: unknown }>>;
// `skipped`: the properties the instance did not take.
export type SentCapture = { key: string; url?: string; skipped?: string[] };
export type FlushResult = { sent: SentCapture[]; refused: string[]; stopped: "wait" | "signedOut" | null };
type Listener = (profile: string, items: QueuedCapture[], sent: SentCapture[]) => void;

export class CaptureQueue {
  private loaded = new Map<string, Promise<QueuedCapture[]>>();
  // Changes of one profile's queue one after another.
  private locks = new Map<string, Promise<unknown>>();
  private running = new Map<string, Promise<FlushResult>>();
  private again = new Set<string>();
  private listeners = new Set<Listener>();

  constructor(
    private files: QueueFiles,
    private send: Sender,
  ) {}

  private load(profile: string) {
    let items = this.loaded.get(profile);
    if (!items) {
      items = this.files.read(profile).then(parseQueue, () => []);
      this.loaded.set(profile, items);
    }
    return items;
  }

  // One change at a time: read, change, write, tell the listeners.
  private change<T>(profile: string, update: (items: QueuedCapture[]) => Promise<{ items: QueuedCapture[]; value: T; sent?: SentCapture[] }>): Promise<T> {
    const previous = this.locks.get(profile) ?? Promise.resolve();
    const next = previous.then(async () => {
      const before = await this.load(profile);
      const { items, value, sent = [] } = await update(before);
      if (items !== before) {
        this.loaded.set(profile, Promise.resolve(items));
        await this.files.write(profile, serializeQueue(items));
        for (const listener of [...this.listeners])
          try {
            listener(profile, items, sent);
          } catch {}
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
    return (this.locks.get(profile) ?? Promise.resolve()).then(() => this.load(profile));
  }

  // Returns the listener's removal.
  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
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

  // "Discard": gone, with its file.
  discard(profile: string, key: string): Promise<void> {
    return this.change(profile, async (items) => {
      const item = items.find((each) => each.key === key);
      if (!item) return { items, value: undefined };
      if (item.file) await this.files.drop(profile, item.file).catch(() => {});
      return { items: items.filter((each) => each !== item), value: undefined };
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

  // Sends what waits, oldest first. A capture without an answer stops the
  // run (it and everything after it wait for the next one); a refused one
  // is kept as failed and the run goes on. One run per profile at a time –
  // asked again meanwhile, it runs once more afterwards.
  flush(profile: string): Promise<FlushResult> {
    const running = this.running.get(profile);
    if (running) {
      this.again.add(profile);
      return running;
    }
    const run = (async () => {
      const total: FlushResult = { sent: [], refused: [], stopped: null };
      do {
        this.again.delete(profile);
        const once = await this.flushOnce(profile);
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

  private async flushOnce(profile: string): Promise<FlushResult> {
    const result: FlushResult = { sent: [], refused: [], stopped: null };
    const tried = new Set<string>();
    for (;;) {
      const next = waitingOf(await this.items(profile)).find((item) => !tried.has(item.key));
      if (!next) return result;
      tried.add(next.key);
      let answer: ApiResult<{ url?: string; skipped?: unknown }>;
      try {
        answer = await this.send(profile, next);
      } catch {
        answer = { ok: false, status: 0, error: "" };
      }
      const outcome = outcomeOf(answer);
      if (outcome === "wait" || outcome === "signedOut") {
        result.stopped = outcome;
        return result;
      }
      if (outcome === "sent") {
        const url = answer.ok && typeof answer.value.url === "string" ? answer.value.url : undefined;
        const skipped = answer.ok ? skippedOf(answer.value) : [];
        const sent = { key: next.key, ...(url ? { url } : {}), ...(skipped.length ? { skipped } : {}) };
        result.sent.push(sent);
        await this.change(profile, async (items) => {
          const item = items.find((each) => each.key === next.key);
          if (!item) return { items, value: undefined };
          if (item.file) await this.files.drop(profile, item.file).catch(() => {});
          return { items: items.filter((each) => each !== item), value: undefined, sent: [sent] };
        });
      } else {
        result.refused.push(next.key);
        const failed = !answer.ok && "status" in answer ? { status: answer.status, error: answer.error || "", ...(answer.detail ? { detail: answer.detail } : {}) } : { status: 0, error: "" };
        await this.change(profile, async (items) => {
          if (!items.some((each) => each.key === next.key)) return { items, value: undefined };
          return { items: items.map((each) => (each.key === next.key ? { ...each, failed } : each)), value: undefined };
        });
      }
    }
  }

  // The profile is gone (signed out for good, removed): its queue too.
  forget(profile: string): Promise<void> {
    return this.change(profile, async (items) => {
      for (const item of items) if (item.file) await this.files.drop(profile, item.file).catch(() => {});
      return { items: items.length ? [] : items, value: undefined };
    });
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
