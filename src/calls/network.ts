// How the app's call layer reaches the instance (flowplan#955). Flowplan's
// call API is for browser sessions only (/api/calls/*: no API tokens, the
// session cookie and the Origin check), and the app's device token only
// reads its summary. So the call layer talks to the instance as the signed-in
// window does, in one of two ways:
//
// - native: the app's own requests with the window's session cookie for
//   exactly the profile's origin (read from the web view's cookie store by
//   modules/flowplan-calls, held in memory for the call only, never stored
//   or logged) and the instance's Origin – they go on while the app is in
//   the background, where iOS suspends the web view;
// - page: the window's page makes the requests (page-proxy.ts) – a fallback
//   for builds or systems where the cookie cannot be read.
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
  // A file into a conversation (/api/upload, purpose "chat"): native only –
  // the page cannot be handed a file of the phone.
  upload?: (channelId: string, file: UploadFile) => Promise<unknown>;
};
export type UploadFile = { uri: string; name: string; type: string };
export type StreamHandlers = { message: (data: Record<string, unknown>) => void; closed: (reason: "ended" | "error") => void };

export class CallHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

// Which paths the call layer may use at all – also the page proxy's rule.
const ALLOWED: { method: "GET" | "POST"; path: RegExp }[] = [
  { method: "GET", path: /^\/api\/calls\/(state|stream)\?[A-Za-z0-9=&%._-]{1,300}$/ },
  { method: "POST", path: /^\/api\/calls\/(join|leave|signal|media|hand|speak|ring|failed)$/ },
  // Share into a conversation (chat-share.ts): its list and chat.send.
  { method: "GET", path: /^\/api\/chat\/channels\?workspace=[0-9a-f-]{36}$/ },
  // Who is signed in, for instances whose join does not say (me.id).
  { method: "GET", path: /^\/api\/bootstrap$/ },
  { method: "POST", path: /^\/api\/command$/ },
];
export function allowedRequest(method: string, path: string): boolean {
  return ALLOWED.some((rule) => rule.method === method && rule.path.test(path));
}
// /api/command only for the chat actions the app sends.
export function allowedCommand(body: Record<string, unknown>): boolean {
  return body.action === "chat.send";
}

// The error text the instance answered ({ error }), shortened.
export function errorText(body: unknown, status: number): string {
  const text = (body as { error?: unknown } | null)?.error;
  return typeof text === "string" && text.trim() ? text.trim().slice(0, 300) : `HTTP ${status}`;
}

// ---- native ----

export type NativeNetworkDeps = {
  origin: string;
  // The window's cookies for exactly this origin as one Cookie header
  // (modules/flowplan-calls sessionCookies); null without.
  cookies: () => Promise<string | null>;
  // instanceFetch (custom headers of the profile, flowplan#860).
  fetch: (url: string, init: { method: string; headers: Record<string, string>; body?: string; credentials: "omit" }) => Promise<{ status: number; ok: boolean; json(): Promise<unknown> }>;
  // A streamed GET: hands every chunk of text as it arrives (XMLHttpRequest
  // with onprogress in React Native), and ends.
  streamText: (url: string, headers: Record<string, string>, onText: (text: string) => void, onEnd: (ok: boolean) => void) => () => void;
  // A multipart upload (React Native's FormData with a file uri).
  upload?: (url: string, headers: Record<string, string>, fields: Record<string, string>, file: UploadFile) => Promise<{ status: number; ok: boolean; json(): Promise<unknown> }>;
};

export function nativeNetwork(deps: NativeNetworkDeps): CallNetwork {
  const headers = async (json: boolean) => {
    const cookie = await deps.cookies();
    if (!cookie) throw new CallHttpError(401, "signedOut");
    return {
      Cookie: cookie,
      // The call API checks the Origin of every change (lib/auth.ts checkOrigin).
      Origin: deps.origin,
      Accept: "application/json",
      ...(json ? { "Content-Type": "application/json" } : {}),
    } as Record<string, string>;
  };
  const call = async (method: "GET" | "POST", path: string, body?: Record<string, unknown>) => {
    if (!allowedRequest(method, path) || (path === "/api/command" && (!body || !allowedCommand(body)))) throw new CallHttpError(400, "path");
    const answer = await deps.fetch(`${deps.origin}${path}`, {
      method,
      headers: await headers(method === "POST"),
      ...(body ? { body: JSON.stringify(body) } : {}),
      credentials: "omit",
    });
    const data = await answer.json().catch(() => null);
    if (!answer.ok) throw new CallHttpError(answer.status, errorText(data, answer.status));
    return data;
  };
  const upload = deps.upload;
  return {
    kind: "native",
    ...(upload
      ? {
          upload: async (channelId: string, file: UploadFile) => {
            const h = await headers(false);
            const answer = await upload(`${deps.origin}/api/upload`, h, { purpose: "chat", channelId }, file);
            const data = await answer.json().catch(() => null);
            if (!answer.ok) throw new CallHttpError(answer.status, errorText(data, answer.status));
            return data;
          },
        }
      : {}),
    post: (path, body) => call("POST", path, body),
    get: (path) => call("GET", path),
    stream(path, handlers) {
      let stop: (() => void) | null = null;
      let stopped = false;
      const parse = parseSse((data) => handlers.message(data));
      void headers(false).then(
        (h) => {
          if (stopped) return;
          if (!allowedRequest("GET", path)) return handlers.closed("error");
          stop = deps.streamText(`${deps.origin}${path}`, { ...h, Accept: "text/event-stream" }, parse, (ok) => {
            if (!stopped) handlers.closed(ok ? "ended" : "error");
          });
        },
        () => !stopped && handlers.closed("error"),
      );
      return () => {
        stopped = true;
        stop?.();
      };
    },
  };
}
