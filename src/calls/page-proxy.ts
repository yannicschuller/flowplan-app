// The call layer's requests through the window's page (network.ts "page"):
// where the app cannot read the window's session cookie, the signed-in page
// makes the calls' requests itself – fetch with its own cookie and Origin,
// EventSource for the call's events – and posts the answers back. Only the
// paths of network.ts allowedRequest, only with a token that only the app's
// script in the top frame knows (made per window, never shown to the page's
// own code), answers matched by id.
//
// Pure: the scripts as text, the bookkeeping with an injected `run` (the
// web view's injectJavaScript) – tests drive it with fake answers.
import { allowedCommand, allowedRequest, CallHttpError, errorText, type CallNetwork, type StreamHandlers } from "./network";

export const PROXY_TIMEOUT_MS = 20_000;

const json = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

// Installed once per page with the app's other scripts: window.__fpCalls.
export function proxyScript(token: string) {
  return `(function () {
  if (window.__fpCalls || window.top !== window || !window.ReactNativeWebView) return;
  var TOKEN = ${json(token)};
  var post = function (m) { m.token = TOKEN; try { window.ReactNativeWebView.postMessage(JSON.stringify(m)); } catch (e) {} };
  var streams = {};
  Object.defineProperty(window, "__fpCalls", { value: Object.freeze({
    req: function (t, id, method, path, body) {
      if (t !== TOKEN) return;
      fetch(path, { method: method, credentials: "same-origin", headers: body ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" }, body: body ? JSON.stringify(body) : undefined })
        .then(function (r) { return r.text().then(function (text) { var data = null; try { data = JSON.parse(text); } catch (e) {} post({ type: "callProxy", id: id, status: r.status, body: data }); }); })
        .catch(function () { post({ type: "callProxy", id: id, status: 0, body: null }); });
    },
    open: function (t, id, path) {
      if (t !== TOKEN || streams[id]) return;
      var s = new EventSource(path);
      streams[id] = s;
      s.onmessage = function (e) { post({ type: "callStream", id: id, event: "message", data: String(e.data).slice(0, 131072) }); };
      s.onerror = function () { if (s.readyState === 2) { delete streams[id]; post({ type: "callStream", id: id, event: "closed" }); } };
    },
    close: function (t, id) {
      if (t !== TOKEN || !streams[id]) return;
      streams[id].close();
      delete streams[id];
    }
  }) });
})(); true;`;
}
export const requestScript = (token: string, id: number, method: string, path: string, body: unknown) =>
  `window.__fpCalls && window.__fpCalls.req(${json(token)}, ${id}, ${json(method)}, ${json(path)}, ${body === undefined ? "undefined" : json(body)}); true;`;
export const openScript = (token: string, id: number, path: string) => `window.__fpCalls && window.__fpCalls.open(${json(token)}, ${id}, ${json(path)}); true;`;
export const closeScript = (token: string, id: number) => `window.__fpCalls && window.__fpCalls.close(${json(token)}, ${id}); true;`;

export type ProxyMessage =
  | { type: "callProxy"; id: number; status: number; body: unknown }
  | { type: "callStream"; id: number; event: "message"; data: string }
  | { type: "callStream"; id: number; event: "closed" };

// A message from the page: only with the window's token and the right shape.
export function parseProxyMessage(value: unknown, token: string): ProxyMessage | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || v.token !== token || typeof v.id !== "number" || !Number.isInteger(v.id)) return null;
  if (v.type === "callProxy" && typeof v.status === "number") return { type: "callProxy", id: v.id, status: v.status, body: v.body ?? null };
  if (v.type === "callStream" && v.event === "message" && typeof v.data === "string") return { type: "callStream", id: v.id, event: "message", data: v.data };
  if (v.type === "callStream" && v.event === "closed") return { type: "callStream", id: v.id, event: "closed" };
  return null;
}

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: unknown };

export class PageProxy {
  private next = 1;
  private pending = new Map<number, Pending>();
  private streams = new Map<number, StreamHandlers>();
  constructor(
    private token: string,
    private run: (script: string) => boolean,
    private timers: { set: (fn: () => void, ms: number) => unknown; clear: (t: unknown) => void } = {
      set: (fn, ms) => setTimeout(fn, ms),
      clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
    },
  ) {}

  request(method: "GET" | "POST", path: string, body?: Record<string, unknown>): Promise<unknown> {
    if (!allowedRequest(method, path) || (path === "/api/command" && (!body || !allowedCommand(body)))) return Promise.reject(new CallHttpError(400, "path"));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const timer = this.timers.set(() => {
        this.pending.delete(id);
        reject(new CallHttpError(0, "timeout"));
      }, PROXY_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      if (!this.run(requestScript(this.token, id, method, path, body))) {
        this.timers.clear(timer);
        this.pending.delete(id);
        reject(new CallHttpError(0, "noPage"));
      }
    });
  }

  stream(path: string, handlers: StreamHandlers): () => void {
    if (!allowedRequest("GET", path)) {
      handlers.closed("error");
      return () => {};
    }
    const id = this.next++;
    this.streams.set(id, handlers);
    if (!this.run(openScript(this.token, id, path))) {
      this.streams.delete(id);
      handlers.closed("error");
      return () => {};
    }
    return () => {
      if (this.streams.delete(id)) this.run(closeScript(this.token, id));
    };
  }

  // A message the page posted (Shell hands every callProxy/callStream here).
  deliver(raw: unknown) {
    const message = parseProxyMessage(raw, this.token);
    if (!message) return false;
    if (message.type === "callProxy") {
      const entry = this.pending.get(message.id);
      if (!entry) return true;
      this.pending.delete(message.id);
      this.timers.clear(entry.timer);
      if (message.status >= 200 && message.status < 300) entry.resolve(message.body);
      else entry.reject(new CallHttpError(message.status, message.status ? errorText(message.body, message.status) : "unreachable"));
      return true;
    }
    const handlers = this.streams.get(message.id);
    if (!handlers) return true;
    if (message.event === "closed") {
      this.streams.delete(message.id);
      handlers.closed("error");
      return true;
    }
    try {
      const data = JSON.parse(message.data);
      if (data && typeof data === "object" && !Array.isArray(data)) handlers.message(data as Record<string, unknown>);
    } catch {}
    return true;
  }

  // The page went away (reload, another profile, signed out): everything open fails.
  reset() {
    for (const [id, entry] of this.pending) {
      this.timers.clear(entry.timer);
      entry.reject(new CallHttpError(0, "pageGone"));
      this.pending.delete(id);
    }
    for (const [id, handlers] of this.streams) {
      this.streams.delete(id);
      handlers.closed("error");
    }
  }

  network(): CallNetwork {
    return {
      kind: "page",
      post: (path, body) => this.request("POST", path, body),
      get: (path) => this.request("GET", path),
      stream: (path, handlers) => this.stream(path, handlers),
    };
  }
}
