// The instance's capture API for the document scanner and Spotlight (app/api/
// mobile/capture/[action] in Flowplan, lib/mobile-capture.ts), with this
// installation's device token like the widgets; the share extension asks it
// itself (plugins/capture). And what the app makes of the answers: finished
// Spotlight entries, the scanner's links, titles and languages. Pure apart
// from fetch and the native uploader (src/upload.ts, Android's scan and file
// uploads), so the tests run it with fake ones.
import { safePath } from "./navigation";
import { dueLabel, localDay } from "./summary";
import { ENTRY_KIND } from "./capture-draft";
import { t, type Locale } from "./i18n";
import type { SpotlightEntry } from "../modules/flowplan-capture/src";
import { IDEMPOTENCY_HEADER, newIdempotencyKey, retryable } from "./idempotency";
import { instanceFetch } from "./custom-headers";
import { isForm } from "./form-request";
import { percentOf, requestLimit, type SentBytes } from "./time-limit";
import { errorDetail, platformUploader, statusDetail, UPLOAD_LIMIT, uploadFile, type NativeUploader } from "./upload";

export type CaptureConnection = { server: string; token: string; lang: string };
// `detail`: what actually went wrong (src/upload.ts), shown under "Details".
// `begun`: a file was on its way when the connection broke off.
export type CaptureResult<T> = { ok: true; value: T } | { ok: false; signedOut: true } | { ok: false; status: number; error: string; detail?: string; begun?: true };

type Fetch = (url: string, init: { method?: string; headers: Record<string, string>; body?: string | FormData; signal?: AbortSignal; onProgress?: SentBytes }) => Promise<{
  status: number;
  ok: boolean;
  json(): Promise<unknown>;
}>;
// With the instance's custom headers (custom-headers.ts, flowplan#860).
const defaultFetch: Fetch = (url, init) => instanceFetch(url, init);

const captureUrl = (connection: CaptureConnection, action: string) =>
  `${connection.server}/api/mobile/capture/${action}${action.includes("?") ? "&" : "?"}lang=${encodeURIComponent(connection.lang)}`;

// With an Idempotency-Key (saving), a request without an answer goes once
// more with the same key: the instance saves it once.
async function call<T>(
  connection: CaptureConnection,
  action: string,
  init: { method?: string; body?: FormData; idempotencyKey?: string; onProgress?: SentBytes; stop?: AbortSignal },
  fetcher: Fetch,
  ms = 20_000,
): Promise<CaptureResult<T>> {
  const { idempotencyKey, onProgress, stop, ...request } = init;
  const headers: Record<string, string> = { Authorization: `Bearer ${connection.token}`, Accept: "application/json" };
  if (idempotencyKey) headers[IDEMPOTENCY_HEADER] = idempotencyKey;
  let result: CaptureResult<T> = { ok: false, status: 0, error: "", detail: "" };
  for (let attempt = 0; attempt < (idempotencyKey ? 2 : 1); attempt++) {
    let body: Record<string, unknown> | null = null;
    const limit = requestLimit(ms, stop);
    try {
      const response = await limit.within(fetcher(captureUrl(connection, action), { ...request, headers, signal: limit.signal, ...(isForm(request.body) ? { onProgress: limit.report(onProgress) } : {}) }));
      if (response.status === 401) return { ok: false, signedOut: true };
      body = (await limit.within(response.json().catch(() => null))) as Record<string, unknown> | null;
      if (response.ok && body) return { ok: true, value: body as T };
      result = {
        ok: false,
        status: response.status || 0,
        error: typeof body?.error === "string" ? body.error : "",
        detail: response.ok ? `HTTP ${response.status}: no JSON answer` : statusDetail(response.status || 0, body),
      };
    } catch (error) {
      result = { ok: false, status: 0, error: "", detail: errorDetail(error, connection.server, limit.passed ? ms : undefined), ...(limit.begun ? { begun: true } : {}) };
    } finally {
      limit.clear();
    }
    if (!retryable("status" in result ? result.status : 401, body) || attempt > 0 || stop?.aborted) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return result;
}

// ---- Targets and saving ----

export type CaptureTarget = { id: string; name: string; kind: string; space?: string; workspace?: string; encrypted?: boolean; locked?: boolean };
// `spaces` (Flowplan #569): where files can become pages of their own;
// instances from before list none, and take no place "pages".
export type CaptureSpace = { id: string; name: string; icon?: string; workspace?: string };
export type CaptureTargets = { inbox: CaptureTarget | null; targets: CaptureTarget[]; spaces?: CaptureSpace[]; maxFiles?: number; maxUploadMb?: number };

export function captureTargets(connection: CaptureConnection, fetcher: Fetch = defaultFetch) {
  return call<CaptureTargets>(connection, "targets", {}, fetcher);
}

type Saved = { pageId: string; rowId?: string; url: string; title: string; pages?: { pageId: string; title: string; url: string }[] };

// The file with its fields to capture/save: with the platform's uploader
// where there is one (Android, src/upload.ts), else React Native's FormData,
// which takes { uri, name, type } for a file.
function save(
  connection: CaptureConnection,
  fields: Record<string, string>,
  file: { uri: string; name: string; type: string },
  fetcher: Fetch,
  idempotencyKey: string,
  uploader: NativeUploader | null,
  onProgress?: SentBytes,
  stop?: AbortSignal,
): Promise<CaptureResult<Saved>> {
  if (uploader)
    return uploadFile<Saved>(
      { url: captureUrl(connection, "save"), server: connection.server, token: connection.token, file, fields, idempotencyKey, timeoutMs: UPLOAD_LIMIT, onProgress, stop },
      uploader,
    );
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  form.append("file", file as unknown as Blob);
  return call<Saved>(connection, "save", { method: "POST", body: form, idempotencyKey, onProgress, stop }, fetcher, UPLOAD_LIMIT);
}

// A scan into a page: at its end (a document, or a record's document with
// rowId), a new record in a database; the recognised text goes along as
// the PDF's search text.
export function saveScan(
  connection: CaptureConnection,
  input: { targetId: string; rowId?: string; title: string; text: string; file: { uri: string; name: string } },
  fetcher: Fetch = defaultFetch,
  idempotencyKey: string = newIdempotencyKey(),
  uploader: NativeUploader | null = platformUploader(connection.server),
  onProgress?: SentBytes,
  stop?: AbortSignal,
) {
  const fields: Record<string, string> = { targetId: input.targetId };
  if (input.rowId) fields.rowId = input.rowId;
  fields.place = "append";
  fields.scan = "1";
  fields.title = input.title.slice(0, 300);
  if (input.text.trim()) fields.recognized = input.text.slice(0, 100_000);
  return save(connection, fields, { uri: input.file.uri, name: input.file.name, type: "application/pdf" }, fetcher, idempotencyKey, uploader, onProgress, stop);
}

// Android without Google Play services: a PDF or photo picked instead of a
// scan, at the same place (the end of the page, or a new record), without
// recognised text – the instance reads PDFs itself.
export function saveImport(
  connection: CaptureConnection,
  input: { targetId: string; rowId?: string; file: { uri: string; name: string; type: string } },
  fetcher: Fetch = defaultFetch,
  idempotencyKey: string = newIdempotencyKey(),
  uploader: NativeUploader | null = platformUploader(connection.server),
  onProgress?: SentBytes,
  stop?: AbortSignal,
) {
  const fields: Record<string, string> = { targetId: input.targetId };
  if (input.rowId) fields.rowId = input.rowId;
  fields.place = "append";
  const title = input.file.name.replace(/\.[a-z0-9]+$/i, "").trim();
  if (title) fields.title = title.slice(0, 300);
  const file = { uri: input.file.uri, name: input.file.name, type: input.file.type || "application/octet-stream" };
  return save(connection, fields, file, fetcher, idempotencyKey, uploader, onProgress, stop);
}

// ---- Files as pages of their own (Flowplan #569) ----

// The spaces the instance offers for "a page per file"; none from
// instances before #569 (the choice is not shown then).
export function filePageSpaces(targets: Pick<CaptureTargets, "spaces"> | null | undefined): CaptureSpace[] {
  const list = Array.isArray(targets?.spaces) ? targets.spaces : [];
  return list.filter((space) => !!space && typeof space.id === "string" && UUID.test(space.id) && typeof space.name === "string" && !!space.name.trim());
}

// One file as a page of its own in the space (below `parentId`, else at
// its top level), titled with the file's name. One request per file: the
// platform's uploader sends one file at a time, and a failure keeps the
// pages made before.
export function saveFilePage(
  connection: CaptureConnection,
  input: { spaceId: string; parentId?: string; file: { uri: string; name: string; type: string } },
  fetcher: Fetch = defaultFetch,
  idempotencyKey: string = newIdempotencyKey(),
  uploader: NativeUploader | null = platformUploader(connection.server),
  onProgress?: SentBytes,
) {
  const fields: Record<string, string> = { place: "pages", spaceId: input.spaceId };
  if (input.parentId) fields.parentId = input.parentId;
  const file = { uri: input.file.uri, name: input.file.name, type: input.file.type || "application/octet-stream" };
  return save(connection, fields, file, fetcher, idempotencyKey, uploader, onProgress);
}

// Several files one after the other; `onProgress` counts parts of a file too
// (1.5 of 3). `keys` keeps each file's
// Idempotency-Key and `saved` the files already through, across attempts:
// saving again after a failure sends only the rest, each with its key (the
// first attempt may have arrived). The answer: the first page's path.
export async function saveFilePages(
  connection: CaptureConnection,
  spaceId: string,
  files: { uri: string; name: string; type: string }[],
  memory: { keys: Map<string, string>; saved: Map<string, string> },
  onProgress: (done: number, total: number) => void = () => {},
  fetcher: Fetch = defaultFetch,
  uploader: NativeUploader | null = platformUploader(connection.server),
): Promise<CaptureResult<{ url: string; count: number }>> {
  for (const [index, file] of files.entries()) {
    if (memory.saved.has(file.uri)) continue;
    onProgress(index, files.length);
    if (!memory.keys.has(file.uri)) memory.keys.set(file.uri, newIdempotencyKey());
    const result = await saveFilePage(connection, { spaceId, file }, fetcher, memory.keys.get(file.uri)!, uploader, (sent, total) => onProgress(index + percentOf(sent, total) / 100, files.length));
    if (!result.ok) return result;
    memory.saved.set(file.uri, result.value.url);
  }
  onProgress(files.length, files.length);
  return { ok: true, value: { url: files.map((file) => memory.saved.get(file.uri)).find(Boolean) ?? "", count: files.length } };
}

// Choosing a target: the inbox first, then the rest; protected pages are
// left out (nothing can be added there).
export function targetChoices(targets: CaptureTargets) {
  const usable = targets.targets.filter((target) => !target.encrypted && !target.locked && target.name);
  return targets.inbox ? [{ ...targets.inbox, inbox: true }, ...usable.filter((target) => target.id !== targets.inbox!.id)] : usable;
}
// Quick capture without a target of its own (no widget's, none used before,
// no default in Flowplan; flowplan#1566): "choose" among the choices, "none"
// when the instance has nothing to capture to, "offline" when they could not
// be loaded (choices null), null while they load (undefined).
export function withoutTarget(choices: readonly unknown[] | null | undefined): "choose" | "none" | "offline" | null {
  if (choices === undefined) return null;
  return !choices ? "offline" : choices.length ? "choose" : "none";
}
export function matchesTarget(target: CaptureTarget, query: string) {
  const q = query.trim().toLowerCase();
  return !q || [target.name, target.space, target.workspace].some((value) => (value || "").toLowerCase().includes(q));
}

// ---- Existing entries in "Save to" (flowplan#1930) ----

// The capture sheet's search also finds the entries of databases the person
// may edit: a task or note goes to the end of the entry's text, as into a
// document. `id` is the entry's database (the target), `rowId` the entry.
// Only entries from here are ever sent with a rowId: an instance from
// before ignores it and would make a new record.
export type CaptureEntry = { id: string; rowId: string; name: string; kind: typeof ENTRY_KIND; database: string };
export const ENTRY_DELAY = 250;
export const MIN_ENTRY_QUERY = 2;
const MAX_ENTRIES = 20;

// The instance's answer, checked: what is not an entry is left out.
export function parseEntries(value: unknown): CaptureEntry[] {
  const list = (value as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const entries: CaptureEntry[] = [];
  for (const item of list as (Record<string, unknown> | null)[]) {
    if (!item || typeof item.pageId !== "string" || !UUID.test(item.pageId) || typeof item.rowId !== "string" || !UUID.test(item.rowId)) continue;
    const name = typeof item.name === "string" ? item.name.trim().slice(0, 200) : "";
    const rowId = item.rowId.toLowerCase();
    if (!name || seen.has(rowId)) continue;
    seen.add(rowId);
    entries.push({ id: item.pageId.toLowerCase(), rowId, name, kind: ENTRY_KIND, database: typeof item.database === "string" ? item.database.trim().slice(0, 200) : "" });
  }
  return entries.slice(0, MAX_ENTRIES);
}

export async function captureEntries(connection: CaptureConnection, query: string, fetcher: Fetch = defaultFetch): Promise<CaptureResult<CaptureEntry[]>> {
  const result = await call<unknown>(connection, `entries?q=${encodeURIComponent(query)}`, {}, fetcher);
  return result.ok ? { ok: true, value: parseEntries(result.value) } : result;
}

// failed: the instance gave no answer.
export type FoundEntries = { query: string; entries: CaptureEntry[]; failed?: true };
export const NO_ENTRIES: FoundEntries = { query: "", entries: [] };
const entryQuery = (text: string) => {
  const query = text.trim();
  return [...query].length < MIN_ENTRY_QUERY ? "" : query;
};

// The search while typing, one per opened sheet: asks a moment after the
// last keystroke, drops answers to an earlier text, and asks no more once
// the instance does not know the search (404, an older one).
export function entrySearch(ask: (query: string) => Promise<CaptureResult<CaptureEntry[]>>, show: (found: FoundEntries) => void, delay = ENTRY_DELAY) {
  let run = 0;
  let missing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    run++;
    clearTimeout(timer);
  };
  return {
    stop,
    search(text: string) {
      stop();
      const query = entryQuery(text);
      if (!query) return show(NO_ENTRIES);
      if (missing) return show({ query, entries: [] });
      const mine = run;
      timer = setTimeout(() => {
        if (missing) return;
        void ask(query).then((result) => {
          if (!result.ok && "status" in result && result.status === 404) missing = true;
          if (mine === run) show(result.ok ? { query, entries: result.value } : { query, entries: [], ...(missing ? {} : { failed: true }) });
        });
      }, delay);
    },
  };
}

// Whether the search has answered for this text: before, an empty list says nothing.
export const searchSettled = (found: FoundEntries, text: string) => found.query === entryQuery(text);

// How many hits a list of targets shows.
export const MAX_TARGETS = 60;
export const matchingTargets = <T extends CaptureTarget>(targets: readonly T[], text: string) => targets.filter((target) => matchesTarget(target, text));

// The list of "Save to": the targets that match, then the entries. Until
// the answer for the current text is there, the last one's that still fit.
export function targetMatches<T extends CaptureTarget>(targets: readonly T[], found: FoundEntries, text: string): (T | CaptureEntry)[] {
  const query = entryQuery(text);
  const entries = !query ? [] : found.query === query ? found.entries : found.entries.filter((entry) => entry.name.toLowerCase().includes(query.toLowerCase()));
  return [...matchingTargets(targets, text).slice(0, MAX_TARGETS), ...entries];
}

// ---- The scanner ----

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type ScanRequest = { target?: string; rowId?: string; start?: boolean };
// The scanner at once, without the app's sheet.
export const scansAtOnce = (request: ScanRequest | null) => !!request?.start && !!request.target;

// flowplan://scan[?target=<uuid>[&row=<uuid>]] (Shortcuts, widgets, the
// icon's quick actions): the scanner with the target chosen, or the choice.
export function scanRequest(link: string): ScanRequest | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== "flowplan:" || url.hostname !== "scan") return null;
  const target = url.searchParams.get("target");
  const row = url.searchParams.get("row");
  if (!target || !UUID.test(target)) return {};
  return { target: target.toLowerCase(), ...(row && UUID.test(row) ? { rowId: row.toLowerCase() } : {}), start: true };
}

// The page's "Scan document" (window.FlowplanApp.scanDocument): its page
// and record, checked like a link.
export function pageScanRequest(message: { pageId?: unknown; rowId?: unknown }): ScanRequest | null {
  const pageId = typeof message.pageId === "string" ? message.pageId : "";
  if (!UUID.test(pageId)) return null;
  const rowId = typeof message.rowId === "string" && UUID.test(message.rowId) ? message.rowId.toLowerCase() : undefined;
  return { target: pageId.toLowerCase(), ...(rowId ? { rowId } : {}), start: true };
}

// What "Scan document" does on this device (the page's entry through the
// bridge, flowplan://scan, screens/Scan.tsx): "scan" opens the scanner;
// "explain" – Android without Google Play services, which run ML Kit's
// scanner – says so in one sentence and offers to add a file instead;
// "none" offers nothing (an iPhone without VisionKit's scanner).
export type ScanMode = "scan" | "explain" | "none";
export function scanMode(platform: string, hasModule: boolean, available: boolean): ScanMode {
  if (!hasModule) return "none";
  if (available) return "scan";
  return platform === "android" ? "explain" : "none";
}
// The page gets window.FlowplanApp.scanDocument (and so its "Scan document")
// wherever the entry does something.
export const scanEntryShown = (mode: ScanMode) => mode !== "none";

// The scanner refused to start, and a file goes instead: the sentence that
// says why, null for any other failure. Android: ML Kit's scanner module
// cannot be loaded on this device although Play services are there, which
// reads like missing ones. iPhone: Flowplan may not use the camera, or there
// is none that starts.
export type NoScan = "scanNeedsPlayServices" | "cameraDenied" | "cameraUnavailable";
export function scannerRefused(error: unknown, platform: string): NoScan | null {
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : null;
  if (platform === "android") return code === "ERR_SCANNER_UNAVAILABLE" ? "scanNeedsPlayServices" : null;
  return code === "ERR_CAMERA_DENIED" ? "cameraDenied" : code === "ERR_CAMERA_UNAVAILABLE" ? "cameraUnavailable" : null;
}

// "Scan 2026-10-24 16.30" in the person's language.
export function scanTitle(locale: Locale, date = new Date()) {
  const time = `${String(date.getHours()).padStart(2, "0")}.${String(date.getMinutes()).padStart(2, "0")}`;
  return t("scanTitle", { date: `${localDay(date)} ${time}` }, locale);
}

// Vision's languages, the person's first. Chinese (Simplified zh-Hans,
// Traditional zh-Hant) and Russian go with
// English only: Vision pairs them with English, and a request it refuses
// recognises nothing (modules/flowplan-capture/ios/DocumentScanner.swift,
// which also drops the languages a device's Vision lacks, e.g. Polish on
// older iOS). Both Portuguese are Vision's pt-BR, the one Portuguese it reads.
// Vision reads no Hindi (Devanagari): Hindi gets English first, the language
// of most of the documents a Hindi speaker scans that Vision can read.
// Android's ML Kit (Latin script) needs none.
export function scanLanguages(locale: Locale) {
  const all = { de: "de-DE", en: "en-US", fr: "fr-FR" } as const;
  if (locale === "es") return ["es-ES", ...Object.values(all)];
  if (locale === "hi") return [all.en, all.de, all.fr];
  if (locale === "zh") return ["zh-Hans", all.en];
  if (locale === "zh-Hant") return ["zh-Hant", all.en];
  if (locale === "ru") return ["ru-RU", all.en];
  if (locale === "pl" || locale === "pt" || locale === "pt-BR") return [locale === "pl" ? "pl-PL" : "pt-BR", ...Object.values(all)];
  return [all[locale], ...Object.values(all).filter((language) => language !== all[locale])];
}

// ---- Spotlight ----

export type SpotlightData = {
  pages: { id: string; title: string; kind: string; place: string; excerpt: string; updatedAt: string; url: string }[];
  tasks: { id: string; text: string; page: string; due: string | null; url: string }[];
};

export function isSpotlightData(value: unknown): value is SpotlightData {
  const data = value as SpotlightData;
  return !!data && Array.isArray(data.pages) && Array.isArray(data.tasks);
}

export function spotlightData(connection: CaptureConnection, fetcher: Fetch = defaultFetch) {
  return call<SpotlightData>(connection, "spotlight", {}, fetcher, 30_000);
}

// One domain per profile: switching profiles replaces the whole index.
export const spotlightDomain = (profile: string) => `app.flowplan.${profile}`;

// SQLite's "YYYY-MM-DD HH:MM:SS" (UTC) as ms.
const sqliteTime = (value: string) => {
  const ms = Date.parse(/^\d{4}-\d{2}-\d{2} \d/.test(value) ? `${value.replace(" ", "T")}Z` : value);
  return Number.isFinite(ms) ? ms : undefined;
};
const kindLabel = (kind: string, locale: Locale) =>
  kind === "database" ? t("spotlightDatabase", {}, locale) : kind === "whiteboard" ? t("spotlightBoard", {}, locale) : t("spotlightPage", {}, locale);

// What Spotlight shows: titles, where they are, a line of content; a tap
// opens the path in the app (only the instance's own paths).
export function spotlightEntries(data: SpotlightData, locale: Locale, today = localDay()): SpotlightEntry[] {
  const entries: SpotlightEntry[] = [];
  for (const page of data.pages) {
    const path = safePath(page.url);
    if (!path || !page.title) continue;
    const kind = kindLabel(page.kind, locale);
    entries.push({
      id: `page:${page.id}`,
      path,
      title: page.title,
      description: [[kind, page.place].filter(Boolean).join(" · "), page.excerpt].filter(Boolean).join("\n"),
      keywords: ["Flowplan", kind, ...page.place.split(" · ")].filter(Boolean),
      updatedAt: sqliteTime(page.updatedAt),
    });
  }
  for (const task of data.tasks) {
    const path = safePath(task.url);
    if (!path || !task.text) continue;
    const label = t("spotlightTask", {}, locale);
    const due = task.due ? dueLabel(task.due, today, locale) : "";
    entries.push({
      id: `task:${task.id}`,
      path,
      title: task.text,
      description: [label, task.page, due].filter(Boolean).join(" · "),
      keywords: ["Flowplan", label, task.page].filter(Boolean),
      ...(task.due ? { due: Date.parse(`${task.due}T12:00:00`) } : {}),
    });
  }
  return entries;
}

// A short fingerprint of the entries: nothing is re-indexed when nothing changed.
export function entriesKey(entries: SpotlightEntry[]) {
  const text = JSON.stringify(entries);
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return `${entries.length}:${text.length}:${hash >>> 0}`;
}
