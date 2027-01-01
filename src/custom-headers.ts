// Custom HTTP headers per profile (flowplan#860): an instance behind
// Cloudflare Access or Pangolin with authentication answers the app with the
// proxy's sign-in page. With the headers the proxy expects – a Cloudflare
// Access service token (CF-Access-Client-Id, CF-Access-Client-Secret), a
// Pangolin access token (P-Access-Token-Id, P-Access-Token) – it lets the app
// through. They go with every request of the app to exactly the profile's
// instance (scheme, host and port), and with the first load of its window;
// the proxy's session cookie covers what the page asks afterwards. Never to
// any other host: not the push relay, not the update checks, not another
// profile's instance.
//
// The values are secrets: kept in the keychain / Keystore under the profile's
// own key (flowplan.profile.<id>.headers, store.ts), never logged and never
// in a message, a detail line or a copy for a bug report – those may name
// the headers, never their values.
//
// Pure functions; store.ts hands in the keychain and registers where the
// headers of an instance come from (setHeaderSource), the tests a Map.

import { isForm, sendForm } from "./form-request";
import type { SentBytes } from "./time-limit";

export type CustomHeader = { name: string; value: string };

export const MAX_HEADERS = 10;
export const MAX_NAME_LENGTH = 64;
export const MAX_VALUE_LENGTH = 4096;

// An HTTP field name (RFC 9110 token).
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

// Names the app cannot let a profile set:
// - the network stack's own and hop-by-hop fields (Host, Content-Length,
//   Connection, Transfer-Encoding …) – a wrong one breaks every request;
// - what the web view and the system decide (Cookie, Origin, Referer,
//   User-Agent – the instance recognises the app by it –, Accept-Encoding);
// - what the app itself sends to the instance: Authorization carries the
//   device token of widgets, push, capture and the share extension
//   ("Bearer …"), so a profile's own Authorization would replace it (or the
//   instance would read a proxy's password as a token). Cloudflare Access
//   and Pangolin need no Authorization: their tokens have headers of their
//   own. Content-Type, Accept, Cache-Control and Idempotency-Key are the
//   app's too;
// - what proxies set for the instance (Forwarded, X-Forwarded-*, X-Real-IP):
//   a client must not claim them.
const RESERVED = new Set([
  "accept",
  "accept-charset",
  "accept-encoding",
  "authorization",
  "cache-control",
  "connection",
  "content-length",
  "content-type",
  "cookie",
  "cookie2",
  "date",
  "dnt",
  "expect",
  "forwarded",
  "host",
  "http2-settings",
  "idempotency-key",
  "keep-alive",
  "origin",
  "referer",
  "set-cookie",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "user-agent",
  "via",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-real-ip",
]);
const RESERVED_PREFIXES = ["sec-", "proxy-", "access-control-"];

export type HeaderProblem = "nameEmpty" | "nameInvalid" | "nameReserved" | "nameDuplicate" | "valueEmpty" | "valueInvalid" | "tooMany";

export function reservedName(name: string) {
  const lower = name.toLowerCase();
  return RESERVED.has(lower) || RESERVED_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

// Visible ASCII, spaces and tabs inside: what every HTTP stack (and the
// keychain round trip) carries unchanged. No line breaks – a value never
// adds a header of its own.
const VALUE = /^[\x21-\x7e](?:[\x20-\x7e\t]*[\x21-\x7e])?$/;

// What is wrong with one header (null: nothing).
export function headerProblem(name: string, value: string): HeaderProblem | null {
  if (!name) return "nameEmpty";
  if (name.length > MAX_NAME_LENGTH || !TOKEN.test(name)) return "nameInvalid";
  if (reservedName(name)) return "nameReserved";
  if (!value) return "valueEmpty";
  if (value.length > MAX_VALUE_LENGTH || !VALUE.test(value)) return "valueInvalid";
  return null;
}

// The rows of the form, checked: names and values trimmed, rows left empty
// dropped. `problems` has one entry per row (null: fine); `headers` only
// what may be saved, and only when no row has a problem.
export function checkHeaders(rows: { name?: unknown; value?: unknown }[]): { headers: CustomHeader[]; problems: (HeaderProblem | null)[] } {
  const seen = new Set<string>();
  const headers: CustomHeader[] = [];
  const problems: (HeaderProblem | null)[] = [];
  let count = 0;
  for (const row of rows) {
    const name = String(row?.name ?? "").trim();
    const value = String(row?.value ?? "").trim();
    if (!name && !value) {
      problems.push(null);
      continue;
    }
    let problem = headerProblem(name, value);
    if (!problem && seen.has(name.toLowerCase())) problem = "nameDuplicate";
    if (!problem && ++count > MAX_HEADERS) problem = "tooMany";
    problems.push(problem);
    if (!problem) {
      seen.add(name.toLowerCase());
      headers.push({ name, value });
    }
  }
  return { headers: problems.some(Boolean) ? [] : headers, problems };
}

// What the keychain holds, checked again: anything that would not pass the
// form is dropped.
export function parseHeaders(raw: string | null | undefined): CustomHeader[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  // One bad entry does not take the others along.
  const headers: CustomHeader[] = [];
  for (const pair of data) {
    if (!Array.isArray(pair) || typeof pair[0] !== "string" || typeof pair[1] !== "string") continue;
    const name = pair[0].trim(),
      value = pair[1].trim();
    if (headerProblem(name, value) || headers.some((header) => header.name.toLowerCase() === name.toLowerCase())) continue;
    headers.push({ name, value });
    if (headers.length >= MAX_HEADERS) break;
  }
  return headers;
}

export const serializeHeaders = (headers: CustomHeader[]) => (headers.length ? JSON.stringify(headers.map(({ name, value }) => [name, value])) : null);

// The keychain entry of a profile's headers.
export const headersKey = (id: string) => {
  if (!/^[a-z0-9]{1,32}$/.test(id)) throw new Error("invalid profile");
  return `flowplan.profile.${id}.headers`;
};
export const readHeaders = (read: (key: string) => string | null, id: string) => parseHeaders(read(headersKey(id)));
export function writeHeaders(write: (key: string, value: string | null) => void, id: string, headers: CustomHeader[]) {
  const { headers: checked, problems } = checkHeaders(headers);
  if (problems.some(Boolean)) throw new Error("invalid headers");
  write(headersKey(id), serializeHeaders(checked));
}

// For texts: which headers are set, never their values ("CF-Access-Client-Id,
// CF-Access-Client-Secret").
export const headerNames = (headers: CustomHeader[]) => headers.map((header) => header.name).join(", ");

// The origin of an address (scheme, host, port), or null.
export function originOfUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

// The headers of a request to `url` when it goes to exactly `origin` (the
// profile's instance), otherwise none.
export function headersForUrl(url: string, origin: string | null | undefined, headers: CustomHeader[]): Record<string, string> {
  const target = originOfUrl(url);
  if (!target || !origin || target !== originOfUrl(origin)) return {};
  return Object.fromEntries(headers.map(({ name, value }) => [name, value]));
}

// Where the app looks up the headers of an instance (store.ts: the profile
// with exactly that address). Nothing until it is set – the tests set their own.
type Source = (origin: string) => CustomHeader[];
let source: Source = () => [];
export function setHeaderSource(next: Source) {
  source = next;
}

// The saved headers for a request to `url` (none for any other address).
export function instanceHeadersFor(url: string): Record<string, string> {
  const origin = originOfUrl(url);
  if (!origin) return {};
  let headers: CustomHeader[] = [];
  try {
    headers = source(origin);
  } catch {
    return {};
  }
  return headersForUrl(url, origin, headers);
}

type HeaderList = Record<string, string> | [string, string][] | { forEach(fn: (value: string, name: string) => void): void } | undefined | null;
function plainHeaders(headers: HeaderList): Record<string, string> {
  if (!headers) return {};
  if (Array.isArray(headers)) return Object.fromEntries(headers);
  // A Headers object.
  if (typeof (headers as { forEach?: unknown }).forEach === "function") {
    const out: Record<string, string> = {};
    (headers as { forEach(fn: (value: string, name: string) => void): void }).forEach((value, name) => (out[name] = value));
    return out;
  }
  return { ...(headers as Record<string, string>) };
}

// The request's own headers plus the custom ones; the request's own win
// (the names are reserved anyway, this keeps it so).
export function withHeaders(own: HeaderList, custom: Record<string, string>): Record<string, string> {
  const out = plainHeaders(own);
  const taken = new Set(Object.keys(out).map((name) => name.toLowerCase()));
  for (const [name, value] of Object.entries(custom)) if (!taken.has(name.toLowerCase())) out[name] = value;
  return out;
}

// The app's language is in the address (`?lang=pt-BR`). An instance from
// before it had that variant does not know the name and goes by
// Accept-Language instead – which Android's fetch does not send, so it
// answered in English. With the variant and its base language there, it
// picks the base ("pt" for "pt-BR").
export function languageHeader(url: string): Record<string, string> {
  const lang = /[?&]lang=([A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})+)(?=&|$)/.exec(url)?.[1];
  return lang ? { "Accept-Language": `${lang}, ${lang.split("-")[0]};q=0.9` } : {};
}

// fetch for requests to an instance: with the saved headers of exactly that
// instance (instanceHeadersFor). Every request of the app to an instance goes
// through here (src/server.ts, native/sync.ts, widgets, capture, push …);
// requests to anything else – the push relay, update checks – get nothing.
// A form with files goes through React Native's own networking
// (form-request.ts), which also says how far it is.
export function instanceFetch(url: string, init: RequestInit & { onProgress?: SentBytes } = {}): Promise<Response> {
  const custom = withHeaders(instanceHeadersFor(url), languageHeader(url));
  const { onProgress, ...request } = init;
  if (Object.keys(custom).length) request.headers = withHeaders(init.headers as HeaderList, custom);
  if (isForm(init.body) && typeof XMLHttpRequest === "function")
    return sendForm(url, { method: init.method, headers: plainHeaders(request.headers as HeaderList), body: init.body, signal: init.signal, onProgress });
  return fetch(url, request);
}
