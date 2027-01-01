// The instance's widget API (Flowplan: app/api/mobile/widgets/[action]),
// with this installation's device token like the summary. A 401 means the
// device token died with its session: signed out (the widgets show "Open
// Flowplan to sign in", their settings stay).
import { configKey, MAX_WIDGETS_PER_REQUEST, type ServerKind } from "./suite";
import { IDEMPOTENCY_HEADER, newIdempotencyKey, retryable } from "../idempotency";
import { instanceFetch } from "../custom-headers";
import { isForm } from "../form-request";
import { requestLimit, type SentBytes } from "../time-limit";
import { errorDetail, platformUploader, statusDetail, UPLOAD_LIMIT, uploadFile, type NativeUploader, type UploadFile } from "../upload";

export type WidgetRequest = { id: string; kind: ServerKind; config: Record<string, unknown> };
export type WidgetResult =
  | { id: string; kind: string; ok: true; data: Record<string, unknown> }
  | { id: string; kind: string; ok: false; status: number; error: string };
export type Connection = { server: string; token: string; lang: string };

// `detail`: what actually went wrong (src/upload.ts), shown under "Details".
// `begun`: a file was on its way when the connection broke off.
export type ApiResult<T> = { ok: true; value: T } | { ok: false; signedOut: true } | { ok: false; status: number; error: string; detail?: string; begun?: true };

export type Fetch = (url: string, init: { method?: string; headers: Record<string, string>; body?: string | FormData; signal?: AbortSignal; onProgress?: SentBytes }) => Promise<{
  status: number;
  ok: boolean;
  json(): Promise<unknown>;
}>;

const TIMEOUT = 20_000;
const apiUrl = (connection: Connection, path: string) =>
  `${connection.server}${path}${path.includes("?") ? "&" : "?"}lang=${encodeURIComponent(connection.lang)}`;

// One file with form fields to the widget action: with the platform's
// uploader where there is one (Android, src/upload.ts; one file per request),
// else React Native's FormData, which takes { uri, name, type } for a file.
export function postFile<T>(
  connection: Connection,
  fields: Record<string, string>,
  file: UploadFile,
  fetcher: Fetch,
  idempotencyKey: string,
  uploader: NativeUploader | null,
  onProgress?: SentBytes,
  stop?: AbortSignal,
): Promise<ApiResult<T>> {
  if (uploader)
    return uploadFile<T>(
      { url: apiUrl(connection, "/api/mobile/widgets/action"), server: connection.server, token: connection.token, file, fields, idempotencyKey, timeoutMs: UPLOAD_LIMIT, onProgress, stop },
      uploader,
    );
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  form.append("file", { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
  return call<T>(connection, "/api/mobile/widgets/action", { method: "POST", body: form, idempotencyKey, onProgress, stop }, fetcher);
}

// `idempotencyKey`: the action's key (src/idempotency.ts). With one, a
// request without an answer (or one the instance still works on) goes once
// more with the same key – applied at most once.
export async function call<T>(
  connection: Connection,
  path: string,
  init: { method?: string; body?: string | FormData; idempotencyKey?: string; onProgress?: SentBytes; stop?: AbortSignal },
  fetcher: Fetch,
): Promise<ApiResult<T>> {
  const { idempotencyKey, onProgress, stop, ...request } = init;
  const files = isForm(request.body);
  const ms = files ? UPLOAD_LIMIT : TIMEOUT;
  const headers: Record<string, string> = { Authorization: `Bearer ${connection.token}`, Accept: "application/json" };
  if (typeof request.body === "string") headers["Content-Type"] = "application/json";
  if (idempotencyKey) headers[IDEMPOTENCY_HEADER] = idempotencyKey;
  const url = apiUrl(connection, path);
  let result: ApiResult<T> = { ok: false, status: 0, error: "", detail: "" };
  for (let attempt = 0; attempt < (idempotencyKey ? 2 : 1); attempt++) {
    let body: Record<string, unknown> | null = null;
    const limit = requestLimit(ms, stop);
    try {
      const response = await limit.within(fetcher(url, { ...request, headers, signal: limit.signal, ...(files ? { onProgress: limit.report(onProgress) } : {}) }));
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

// With the instance's custom headers (custom-headers.ts, flowplan#860).
const defaultFetch: Fetch = (url, init) => instanceFetch(url, init);

// Option lists for the configuration screen.
export function widgetOptions(connection: Connection, kind: ServerKind, pageId?: string, fetcher: Fetch = defaultFetch) {
  const query = new URLSearchParams({ kind });
  if (pageId) query.set("pageId", pageId);
  return call<Record<string, unknown>>(connection, `/api/mobile/widgets/options?${query}`, {}, fetcher);
}

// Everything that is shown, in one request (the instance takes 16 widgets at
// a time; more are split). Widgets with the same settings are asked once.
export async function widgetData(
  connection: Connection,
  widgets: WidgetRequest[],
  day: { today: string; zone: string },
  fetcher: Fetch = defaultFetch,
): Promise<ApiResult<Map<string, WidgetResult>>> {
  const unique = new Map<string, WidgetRequest>();
  for (const widget of widgets) {
    const key = configKey(widget.kind, widget.config);
    if (!unique.has(key)) unique.set(key, { ...widget, id: key });
  }
  const all = [...unique.values()];
  const results = new Map<string, WidgetResult>();
  // On the wire a widget's id is its position in the batch ("0" … "15"),
  // not its settings key: with chosen calendars or databases the key is
  // longer than 100 characters, which instances up to 0.14.0 refuse – the
  // whole request, 400 – so those widgets said they could not be reached
  // (flowplan#1018).
  const send = (batch: WidgetRequest[]) =>
    call<{ widgets?: WidgetResult[] }>(
      connection,
      "/api/mobile/widgets/data",
      {
        method: "POST",
        body: JSON.stringify({ today: day.today, zone: day.zone, lang: connection.lang, widgets: batch.map((w, i) => ({ id: String(i), kind: w.kind, config: w.config })) }),
      },
      fetcher,
    );
  // The answers of a batch, back under the widgets' keys.
  const answersOf = (batch: WidgetRequest[], answer: { widgets?: WidgetResult[] }) => {
    const out = new Map<string, WidgetResult>();
    for (const result of answer.widgets ?? []) {
      if (!result || typeof result.id !== "string" || !/^\d{1,2}$/.test(result.id)) continue;
      const widget = batch[Number(result.id)];
      if (widget) out.set(widget.id, { ...result, id: widget.id });
    }
    return out;
  };
  for (let start = 0; start < all.length; start += MAX_WIDGETS_PER_REQUEST) {
    const batch = all.slice(start, start + MAX_WIDGETS_PER_REQUEST);
    const answer = await send(batch);
    if (!answer.ok && "status" in answer && answer.status === 400 && batch.length > 1) {
      // An instance that does not know one of the kinds refuses the whole
      // request (e.g. "study" before its flashcards): each widget on its
      // own, so only that one shows the instance's refusal.
      for (const widget of batch) {
        const alone = await send([widget]);
        if (!alone.ok && "signedOut" in alone) return alone;
        const result = alone.ok ? answersOf([widget], alone.value).get(widget.id) : null;
        results.set(widget.id, result ?? { id: widget.id, kind: widget.kind, ok: false, status: alone.ok ? 0 : alone.status, error: alone.ok ? "" : alone.error });
      }
      continue;
    }
    // The only widget is of a kind the instance does not know (an older
    // Flowplan) or has settings it refuses: that widget says so.
    if (!answer.ok && "status" in answer && answer.status === 400) {
      results.set(batch[0].id, { id: batch[0].id, kind: batch[0].kind, ok: false, status: 400, error: answer.error });
      continue;
    }
    if (!answer.ok) return answer;
    for (const [key, result] of answersOf(batch, answer.value)) results.set(key, result);
  }
  // Back to the widgets that asked: each gets the answer for its settings.
  const out = new Map<string, WidgetResult>();
  for (const widget of widgets) {
    const result = results.get(configKey(widget.kind, widget.config));
    if (result) out.set(widget.id, { ...result, id: widget.id });
  }
  return { ok: true, value: out };
}

export type ActionName =
  | "capture.note"
  | "capture.task"
  | "task.complete"
  | "habit.check"
  | "journal.track"
  | "timer.start"
  | "timer.stop"
  | "focus.start"
  | "focus.stop"
  | "mention.read"
  | "mention.readAll"
  | "meeting.note"
  // flowplan#1147: the inbox widget's "read", the deadline's "Done".
  | "inbox.read"
  | "inbox.readAll"
  | "deadline.done";

// One Idempotency-Key per tap (pass the tap's key to send it again later).
export function widgetAction<T = Record<string, unknown>>(
  connection: Connection,
  action: ActionName,
  body: Record<string, unknown> = {},
  fetcher: Fetch = defaultFetch,
  idempotencyKey: string = newIdempotencyKey(),
) {
  return call<T & { ok: true; action: string }>(connection, "/api/mobile/widgets/action", { method: "POST", body: JSON.stringify({ ...body, action }), idempotencyKey }, fetcher);
}

// What the capture screen's Save sends for a note or task: the first line
// as the title when only one field is filled in, the rest as text. With
// `shorthand` (flowplan#1042) the instance reads the title's "tomorrow
// 3pm", "every Monday", "!1h" as the sheet's chips showed them
// (src/capture-draft.ts), with this device's day, language and time zone –
// the title goes as typed, so a capture saved later is read the same way;
// instances from before ignore it and keep the title as typed.
export function captureRequest(input: {
  mode: "note" | "task";
  targetId: string;
  // An existing entry of the database `targetId` (flowplan#1930): appended to its text.
  rowId?: string;
  title: string;
  text: string;
  dueToday: boolean;
  today: string;
  shorthand?: { locale?: string; zone?: string };
  // Properties and template of a new record (flowplan#1936, #1937;
  // src/capture-fields.ts): sent only when something was chosen.
  fields?: Record<string, unknown>;
  templateId?: string | null;
}) {
  const { mode, targetId, rowId, title, text, shorthand } = input;
  const lines = (title.trim() || text.trim()).split("\n");
  const action: ActionName = mode === "task" ? "capture.task" : "capture.note";
  const body: Record<string, unknown> = {
    targetId,
    ...(rowId ? { rowId } : {}),
    title: lines[0].slice(0, 300),
    ...(title.trim() && text.trim() ? { text } : lines.length > 1 ? { text: lines.slice(1).join("\n") } : {}),
    ...(mode === "task" && input.dueToday ? { due: input.today } : {}),
    ...(!rowId && input.fields && Object.keys(input.fields).length ? { fields: input.fields } : {}),
    ...(!rowId && input.templateId !== undefined ? { templateId: input.templateId } : {}),
    ...(shorthand
      ? {
          parse: true,
          today: input.today,
          ...(shorthand.locale === "de" || shorthand.locale === "en" || shorthand.locale === "fr" ? { locale: shorthand.locale } : {}),
          ...(shorthand.zone ? { zone: shorthand.zone.slice(0, 100) } : {}),
        }
      : {}),
  };
  // The draft's fingerprint for its Idempotency-Key (src/idempotency.ts
  // draftKey): Save again after a failure sends the first attempt's key
  // while target, type, title and text are unchanged (flowplan#946).
  return { action, body, fingerprint: JSON.stringify([action, body]) };
}

// A photo or voice memo (multipart, capture.upload).
export function uploadCapture(
  connection: Connection,
  input: { targetId: string; rowId?: string; type: "photo" | "voice"; title?: string; file: { uri: string; name: string; type: string } },
  fetcher: Fetch = defaultFetch,
  idempotencyKey: string = newIdempotencyKey(),
  uploader: NativeUploader | null = platformUploader(connection.server),
  onProgress?: SentBytes,
  stop?: AbortSignal,
) {
  const fields: Record<string, string> = { action: "capture.upload", targetId: input.targetId, type: input.type, transcribe: input.type === "voice" ? "1" : "0" };
  if (input.rowId) fields.rowId = input.rowId;
  if (input.title) fields.title = input.title;
  return postFile<{ url?: string; transcribed?: boolean | null; text?: string }>(connection, fields, input.file, fetcher, idempotencyKey, uploader, onProgress, stop);
}
