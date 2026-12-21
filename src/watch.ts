// The Apple Watch app on the phone's side (flowplan#1471; the instance's
// API: docs/specs/watch.md in Flowplan). Pure, so the tests run it with a
// fake fetch and fake randomness; src/native/watch.ts hands in the store,
// the native bridge (modules/flowplan-native/src/watch.ts) and expo-crypto.
//
// - Pairing a profile: the app asks the profile's own instance with that
//   profile's own device token (fpd_) for a watch token (POST
//   /api/watch/token) and hands it to the watch; the app keeps only the
//   watch entry's id, name and date (never the token) to disconnect it.
// - The watch's id on an instance (watchId) is stable per watch app
//   installation and profile, derived from both: the same watch and profile
//   again replaces its entry, two profiles of one instance get two entries.
// - "Approve" on the wrist: a random secret for the watch alone; the
//   instance gets its SHA-256 (approvalKey), the watch the secret.
// - Profiles leave the watch with the phone: names, colours and instances
//   only (watchProfiles); signing out or removing a profile takes its watch
//   token along (revoke and unpair).
import type { ProfileState } from "./profiles";
import type { ApiResult, Connection } from "./widgets/api";
import { base64Url } from "./sign-in";
import { toBase64Url } from "./approval-key";

export type WatchInfo = { installation: string; name: string; model: string; appVersion: string; profiles: string[] };
// What the app remembers of a profile's watch (store key "watch").
export type WatchRecord = { entry: string; installation: string; name: string; at: number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const INSTALLATION = /^[A-Za-z0-9-]{8,64}$/;
export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

// The watch app's report of itself (its application context), checked.
export function parseWatchInfo(raw: unknown): WatchInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.installation !== "string" || !INSTALLATION.test(value.installation)) return null;
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\r\n]+/g, " ").trim().slice(0, max) : "");
  return {
    installation: value.installation,
    name: text(value.name, 80),
    model: text(value.model, 80),
    appVersion: text(value.appVersion, 40),
    profiles: Array.isArray(value.profiles) ? value.profiles.filter((id): id is string => typeof id === "string" && /^[a-z0-9]{1,32}$/.test(id)) : [],
  };
}

// The instance's watchId: a UUID made from the installation and the profile
// (SHA-256, the first 16 bytes, shaped as a version-5 style UUID).
export async function watchIdFor(installation: string, profileId: string, sha256Hex: (value: string) => Promise<string>): Promise<string> {
  const hex = (await sha256Hex(`flowplan-watch:${installation}:${profileId}`)).toLowerCase().slice(0, 32);
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new Error("no digest");
  const version = `5${hex.slice(13, 16)}`;
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16) + hex.slice(17, 20);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${version}-${variant}-${hex.slice(20, 32)}`;
}

// The secret behind "Approve" on the watch and its verifier for the instance.
export async function watchApprovalKey(random: (bytes: number) => Uint8Array, sha256Base64: (value: string) => Promise<string>) {
  const secret = base64Url(random(32));
  if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) throw new Error("no randomness");
  return { secret, approvalKey: toBase64Url(await sha256Base64(secret)) };
}

export type TokenRequest = { watchId: string; name: string; model: string; platform: "watchos"; appVersion: string; approvalKey?: string };
export type TokenAnswer = { id: string; token: string; scopes: string[]; approvals: boolean; createdAt: number };

export function tokenRequest(info: WatchInfo, watchId: string, approvalKey: string | null, fallbackName: string): TokenRequest {
  const body: TokenRequest = { watchId, name: (info.name || fallbackName).slice(0, 80), model: info.model.slice(0, 80), platform: "watchos", appVersion: info.appVersion.slice(0, 40) };
  if (approvalKey) body.approvalKey = approvalKey;
  return body;
}

// POST /api/watch/token's answer, checked: a watch token and its entry.
export function parseTokenAnswer(raw: unknown): TokenAnswer | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.token !== "string" || !/^fpw_[A-Za-z0-9_-]{16,}$/.test(value.token)) return null;
  if (typeof value.id !== "string" || !value.id || value.id.length > 64) return null;
  return {
    id: value.id,
    token: value.token,
    scopes: Array.isArray(value.scopes) ? value.scopes.filter((s): s is string => typeof s === "string") : [],
    approvals: value.approvals === true,
    createdAt: typeof value.createdAt === "number" ? value.createdAt : Date.now(),
  };
}

export function parseWatchRecord(raw: string | null): WatchRecord | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (typeof value.entry !== "string" || !value.entry || typeof value.installation !== "string") return null;
    return { entry: value.entry, installation: value.installation, name: typeof value.name === "string" ? value.name : "", at: typeof value.at === "number" ? value.at : 0 };
  } catch {
    return null;
  }
}
export const serializeWatchRecord = (record: WatchRecord) => JSON.stringify(record);

// Where a profile's watch stands for the settings:
// - "unavailable": no watch, no watch app (or not an iPhone);
// - "paired": the watch holds this profile's token (and the instance lists it);
// - "sending": handed over, not yet confirmed by the watch;
// - "revoked": the instance no longer lists the entry (revoked in Flowplan's
//   settings, or expired) – connect again;
// - "none": not connected.
export type WatchStatus = "unavailable" | "paired" | "sending" | "revoked" | "none";
export function watchStatus(args: {
  available: boolean;
  info: WatchInfo | null;
  record: WatchRecord | null;
  profileId: string;
  // The entries the instance lists (GET /api/watch/devices); null: not asked.
  listed: string[] | null;
}): WatchStatus {
  const { available, info, record, profileId, listed } = args;
  if (!available) return "unavailable";
  if (!record) return "none";
  // Another watch than the one this profile was connected to.
  if (info && info.installation !== record.installation) return "none";
  if (listed && !listed.includes(record.entry)) return "revoked";
  if (info?.profiles.includes(profileId)) return "paired";
  return "sending";
}

// GET /api/watch/devices's entry ids.
export function listedWatches(raw: unknown): string[] | null {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { watches?: unknown }).watches)) return null;
  return ((raw as { watches: unknown[] }).watches ?? []).flatMap((w) => (w && typeof w === "object" && typeof (w as { id?: unknown }).id === "string" ? [(w as { id: string }).id] : []));
}

// The profiles for the watch: names, colours, instance, language, custom
// headers – no tokens (those go with "pair", one profile at a time).
export function watchProfiles(
  state: ProfileState,
  color: (id: string) => { light: string; dark: string },
  lang: string,
  headers: (id: string) => { name: string; value: string }[],
) {
  return state.profiles.map((p) => {
    const c = color(p.id);
    const own = headers(p.id);
    return {
      id: p.id,
      name: p.name,
      color: c.light,
      colorDark: c.dark,
      active: p.id === state.active,
      server: p.server,
      lang,
      ...(own.length ? { headers: Object.fromEntries(own.map((h) => [h.name, h.value])) } : {}),
    };
  });
}

// The titles the page decrypted on this phone, for the watch: only ids of
// the snapshot's shape, short texts.
export function decryptedTitles(raw: unknown): { id: string; title: string; page: string }[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const { id, title, page } = item as Record<string, unknown>;
      if (typeof id !== "string" || !/^(?:d|r):/.test(id) || id.length > 300 || typeof title !== "string" || !title.trim()) return [];
      return [{ id, title: title.trim().slice(0, 300), page: typeof page === "string" ? page.slice(0, 120) : "" }];
    })
    .slice(0, 100);
}

type Fetch = (url: string, init: { method?: string; headers: Record<string, string>; body?: string | FormData; signal?: AbortSignal }) => Promise<{ status: number; ok: boolean; json(): Promise<unknown> }>;
type Call = <T>(connection: Connection, path: string, init: { method?: string; body?: string | FormData; idempotencyKey?: string }, fetcher: Fetch) => Promise<ApiResult<T>>;

// What connecting did: the pairing for the native bridge and the record to
// keep, or why not.
export type PairOutcome =
  | { ok: true; record: WatchRecord; pairing: { profile: string; server: string; lang: string; token: string; entry: string; approvalSecret?: string } }
  | { ok: false; reason: "signedOut" | "unsupported" | "tooMany" | "rateLimited" | "failed"; status: number; error: string };

export async function connectWatch(args: {
  connection: Connection;
  profileId: string;
  info: WatchInfo;
  fallbackName: string;
  call: Call;
  fetcher: Fetch;
  sha256Hex: (value: string) => Promise<string>;
  sha256Base64: (value: string) => Promise<string>;
  random: (bytes: number) => Uint8Array;
  now?: number;
}): Promise<PairOutcome> {
  const { connection, profileId, info } = args;
  const watchId = await watchIdFor(info.installation, profileId, args.sha256Hex);
  const key = await watchApprovalKey(args.random, args.sha256Base64);
  const answer = await args.call<unknown>(connection, "/api/watch/token", { method: "POST", body: JSON.stringify(tokenRequest(info, watchId, key.approvalKey, args.fallbackName)) }, args.fetcher);
  if (!answer.ok) {
    if ("signedOut" in answer) return { ok: false, reason: "signedOut", status: 401, error: "" };
    const reason = answer.status === 404 ? "unsupported" : answer.status === 409 ? "tooMany" : answer.status === 429 ? "rateLimited" : "failed";
    return { ok: false, reason, status: answer.status, error: answer.error };
  }
  const token = parseTokenAnswer(answer.value);
  if (!token) return { ok: false, reason: "failed", status: 200, error: "" };
  return {
    ok: true,
    record: { entry: token.id, installation: info.installation, name: info.name, at: args.now ?? Date.now() },
    pairing: { profile: profileId, server: connection.server, lang: connection.lang, token: token.token, entry: token.id, ...(token.approvals ? { approvalSecret: key.secret } : {}) },
  };
}

// Revokes the profile's watch entry on its instance (DELETE /api/watch/token?id=…).
// true also when the instance no longer knew it or the profile is signed out.
export async function revokeWatch(connection: Connection, record: WatchRecord, call: Call, fetcher: Fetch): Promise<boolean> {
  const answer = await call<unknown>(connection, `/api/watch/token?id=${encodeURIComponent(record.entry)}`, { method: "DELETE" }, fetcher);
  if (answer.ok || "signedOut" in answer) return true;
  return answer.status === 404;
}
