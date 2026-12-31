// How the app's call layer reaches the instance (flowplan#955). Flowplan's
// call API takes browser sessions and – for the app – a call token: short-
// lived, scoped to one call and bound to this installation (Flowplan's
// lib/calls/app-tokens.ts). The app never reads the web view's session
// cookie. Two ways:
//
// - native: the app's own requests with the call token (Authorization:
//   Bearer fpc_…) and this installation's device token (Flowplan-Device:
//   fpd_…) – they go on while the app is in the background, where iOS
//   suspends the web view. The token comes from the page
//   (FlowplanApp.calls.join hands it over) or from a ring's one-time answer
//   ticket (src/native/calls.ts, POST /api/calls/answer with the device
//   token); the session refreshes it while in the call (/api/calls/refresh);
// - page: the window's page makes the requests (page-proxy.ts) – for
//   instances without call tokens (before flowplan#955's follow-ups).
//
// Both answer the same CallNetwork. Pure apart from what is handed in.
import { parseSse } from "./sse";

export type CallNetwork = {
  readonly kind: "native" | "page";
  // POST <path> with a JSON body; resolves with the parsed answer, rejects
  // with a CallHttpError for anything but 2xx.
  post: (path: string, body: Record<string, unknown>) => Promise<unknown>;
  get: (path: string) => Promise<unknown>;
  // A server-sent event stream: every data line's JSON, and when it ends.
  stream: (path: string, handlers: StreamHandlers) => () => void;
};
// `status`: what the instance answered, where the way to it says (not the page's).
export type StreamHandlers = { message: (data: Record<string, unknown>) => void; closed: (reason: "ended" | "error", status?: number) => void };

export class CallHttpError extends Error {
  status: number;
  // The answer's body (a 409 already_in_call names its options).
  body: unknown;
  constructor(status: number, message: string, body: unknown = null) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

// Which paths the call layer may use at all – also the page proxy's rule.
const ALLOWED: { method: "GET" | "POST"; path: RegExp }[] = [
  { method: "GET", path: /^\/api\/calls\/(state|stream)\?[A-Za-z0-9=&%._-]{1,300}$/ },
  // refresh: the call token; token: a fresh LiveKit token for the room.
  { method: "POST", path: /^\/api\/calls\/(join|leave|signal|media|hand|speak|ring|failed|refresh|token|server-info)$/ },
  // Who is signed in, for instances whose join does not say (me.id) – the
  // page only (a call token opens nothing but its call).
  { method: "GET", path: /^\/api\/bootstrap$/ },
];
export function allowedRequest(method: string, path: string): boolean {
  return ALLOWED.some((rule) => rule.method === method && rule.path.test(path));
}
// What a call token opens: /api/calls/* only.
export const callTokenPath = (path: string) => path.startsWith("/api/calls/");

// The error text the instance answered ({ error }), shortened.
export function errorText(body: unknown, status: number): string {
  const text = (body as { error?: unknown } | null)?.error;
  return typeof text === "string" && text.trim() ? text.trim().slice(0, 300) : `HTTP ${status}`;
}

// What the person hears of a failure: the instance's own words, a code the
// call screen has a text for (screens/Call.tsx), or nothing when they said
// no to the system's question (sharing the screen). The rest is technical
// and English: "callError".
const CODES = ["signedOut", "micDenied", "cameraDenied", "screenUnsupported"];
export function told(error: unknown): string | null {
  const message = String((error as { message?: unknown } | null)?.message ?? "");
  if (message === "NotAllowedError") return null;
  if (CODES.includes(message)) return message;
  return error instanceof CallHttpError && error.status > 0 && message !== `HTTP ${error.status}` ? message : "callError";
}

// ---- native ----

export type CallCredentials = { token: string; device: string };
export type NativeNetworkDeps = {
  origin: string;
  // The call token and this installation's device token now (the token is
  // refreshed while in the call); null without.
  credentials: () => CallCredentials | null;
  // instanceFetch (custom headers of the profile, flowplan#860).
  fetch: (url: string, init: { method: string; headers: Record<string, string>; body?: string; credentials: "omit" }) => Promise<{ status: number; ok: boolean; json(): Promise<unknown> }>;
  // A streamed GET: hands every chunk of text as it arrives (XMLHttpRequest
  // with onprogress in React Native), and ends.
  streamText: (url: string, headers: Record<string, string>, onText: (text: string) => void, onEnd: (ok: boolean, status?: number) => void) => () => void;
};

// The instance pings its stream every 15 s: silent for this long, the
// connection is dead and nobody told the phone (it changed its network).
export const SILENT_MS = 40_000;

const TOKEN = /^fpc_[A-Za-z0-9_-]{40}$/;
export const isCallToken = (value: unknown): value is string => typeof value === "string" && TOKEN.test(value);

export function nativeNetwork(deps: NativeNetworkDeps): CallNetwork {
  const headers = async (json: boolean) => {
    const credentials = deps.credentials();
    if (!credentials) throw new CallHttpError(401, "signedOut");
    return {
      Authorization: `Bearer ${credentials.token}`,
      "Flowplan-Device": `Bearer ${credentials.device}`,
      Accept: "application/json",
      ...(json ? { "Content-Type": "application/json" } : {}),
    } as Record<string, string>;
  };
  const call = async (method: "GET" | "POST", path: string, body?: Record<string, unknown>) => {
    if (!allowedRequest(method, path) || !callTokenPath(path)) throw new CallHttpError(400, "path");
    const answer = await deps.fetch(`${deps.origin}${path}`, {
      method,
      headers: await headers(method === "POST"),
      ...(body ? { body: JSON.stringify(body) } : {}),
      credentials: "omit",
    });
    const data = await answer.json().catch(() => null);
    if (!answer.ok) throw new CallHttpError(answer.status, errorText(data, answer.status), data);
    return data;
  };
  return {
    kind: "native",
    post: (path, body) => call("POST", path, body),
    get: (path) => call("GET", path),
    stream(path, handlers) {
      let stop: (() => void) | null = null;
      let stopped = false;
      let silent: ReturnType<typeof setTimeout> | undefined;
      const close = () => {
        stopped = true;
        clearTimeout(silent);
        stop?.();
      };
      const closed = (reason: "ended" | "error", status?: number) => {
        if (stopped) return;
        close();
        handlers.closed(reason, status);
      };
      const heard = () => {
        clearTimeout(silent);
        silent = setTimeout(() => closed("error"), SILENT_MS);
      };
      const parse = parseSse((data) => handlers.message(data));
      void headers(false).then(
        (h) => {
          if (stopped) return;
          if (!allowedRequest("GET", path) || !callTokenPath(path)) return closed("error");
          heard();
          const onText = (text: string) => {
            if (stopped) return;
            heard();
            parse(text);
          };
          stop = deps.streamText(`${deps.origin}${path}`, { ...h, Accept: "text/event-stream" }, onText, (ok, status) => closed(ok ? "ended" : "error", status));
        },
        () => closed("error"),
      );
      return close;
    },
  };
}
