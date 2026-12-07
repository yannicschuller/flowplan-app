// Calls in the app (flowplan#955): the shapes of Flowplan's call API
// (/api/calls/*, lib/calls/store.ts and lib/calls/limits.ts in Flowplan) as
// the app reads them, and the checks it applies to everything that comes
// from the page, a push or the server. Pure – no React Native.

export type CallContextKind = "page" | "channel" | "direct" | "meeting";
export const CALL_CONTEXT_KINDS: readonly CallContextKind[] = ["page", "channel", "direct", "meeting"];
export type CallContext = { kind: CallContextKind; id: string };
export type CallRight = "speak" | "listen";
export type CallMedia = { mic: boolean; cam: boolean; screen: boolean; blur?: boolean; camStream?: string; screenStream?: string };
export type Participant = {
  id: string;
  name: string;
  speaker: boolean;
  admitted?: boolean;
  hand: number | null;
  media: CallMedia;
  joinedAt: number;
  guest?: boolean;
};
export type CallView = { id: string; context: string; startedAt: number; startedBy: string | null; people: Participant[] };
export type IceServer = { urls: string | string[]; username?: string; credential?: string };
// me.id / me.name: who joined (instances with flowplan#955's server part;
// older ones leave them out).
export type Joined = { right: CallRight; call: CallView; me: { speaker: boolean; id: string | null; name: string | null }; ice: { iceServers: IceServer[]; turn: boolean } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

// { kind, id } from the page, a push or a link: a known kind and a uuid.
export function parseContext(value: unknown): CallContext | null {
  const v = value as { kind?: unknown; id?: unknown } | null;
  if (!v || typeof v !== "object") return null;
  if (typeof v.kind !== "string" || !(CALL_CONTEXT_KINDS as readonly string[]).includes(v.kind) || !isUuid(v.id)) return null;
  return { kind: v.kind as CallContextKind, id: v.id.toLowerCase() };
}
// "direct:<uuid>" (the server's context key) → a context.
export function contextOfKey(key: unknown): CallContext | null {
  if (typeof key !== "string") return null;
  const [kind, id, ...rest] = key.split(":");
  return rest.length ? null : parseContext({ kind, id });
}
export const contextKey = (context: CallContext) => `${context.kind}:${context.id}`;

// The path of the instance where a call's context is (the page beside it,
// the conversation): what the window shows when the call screen is closed.
export function contextPath(context: CallContext): string {
  if (context.kind === "page") return `/#page=${context.id}`;
  if (context.kind === "channel" || context.kind === "direct") return `/#chat/${context.id}`;
  return `/#meeting/${context.id}`;
}

// What the server's call view says, checked: unknown fields go, wrong
// shapes make the whole view null (the session then waits for the next).
export function parseCallView(value: unknown): CallView | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || !isUuid(v.id) || typeof v.context !== "string" || !Array.isArray(v.people)) return null;
  const people: Participant[] = [];
  for (const raw of v.people.slice(0, 50)) {
    const p = raw as Record<string, unknown> | null;
    if (!p || typeof p !== "object" || !isUuid(p.id)) continue;
    const media = (p.media ?? {}) as Record<string, unknown>;
    const stream = (s: unknown) => (typeof s === "string" && /^[A-Za-z0-9{}_-]{1,100}$/.test(s) ? s : undefined);
    people.push({
      id: p.id.toLowerCase(),
      name: typeof p.name === "string" ? p.name.slice(0, 200) : "",
      speaker: p.speaker === true,
      admitted: p.admitted === true,
      hand: typeof p.hand === "number" && Number.isFinite(p.hand) ? p.hand : null,
      media: { mic: media.mic === true, cam: media.cam === true, screen: media.screen === true, blur: media.blur === true, camStream: stream(media.camStream), screenStream: stream(media.screenStream) },
      joinedAt: typeof p.joinedAt === "number" ? p.joinedAt : 0,
      guest: p.guest === true,
    });
  }
  return {
    id: v.id.toLowerCase(),
    context: v.context,
    startedAt: typeof v.startedAt === "number" ? v.startedAt : 0,
    startedBy: typeof v.startedBy === "string" ? v.startedBy : null,
    people,
  };
}

export function parseJoined(value: unknown): Joined | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object") return null;
  const call = parseCallView(v.call);
  const ice = v.ice as { iceServers?: unknown; turn?: unknown } | null;
  if (!call || (v.right !== "speak" && v.right !== "listen")) return null;
  const iceServers: IceServer[] = [];
  for (const raw of Array.isArray(ice?.iceServers) ? ice.iceServers.slice(0, 10) : []) {
    const s = raw as Record<string, unknown> | null;
    const urls = typeof s?.urls === "string" ? [s.urls] : Array.isArray(s?.urls) ? s.urls.filter((u): u is string => typeof u === "string") : [];
    const ok = urls.filter((u) => /^(stun|stuns|turn|turns):[^\s]{1,300}$/.test(u)).slice(0, 10);
    if (!ok.length) continue;
    iceServers.push({
      urls: ok,
      ...(typeof s?.username === "string" ? { username: s.username } : {}),
      ...(typeof s?.credential === "string" ? { credential: s.credential } : {}),
    });
  }
  const me = v.me as { speaker?: unknown; id?: unknown; name?: unknown } | null;
  return {
    right: v.right,
    call,
    me: { speaker: me?.speaker === true, id: isUuid(me?.id) ? me.id.toLowerCase() : null, name: typeof me?.name === "string" ? me.name.slice(0, 200) : null },
    ice: { iceServers, turn: ice?.turn === true },
  };
}

// The size of a call without a media server (lib/calls/limits.ts in
// Flowplan): full video up to 3 people, reduced from 4, audio only from 7.
export const CALL_REDUCED_FROM = 4;
export const CALL_AUDIO_ONLY_FROM = 7;
export type CallMode = "full" | "reduced" | "audio";
export const callMode = (people: number): CallMode => (people >= CALL_AUDIO_ONLY_FROM ? "audio" : people >= CALL_REDUCED_FROM ? "reduced" : "full");
export type VideoQuality = { width: number; height: number; frameRate: number; maxBitrate: number };
export const CAMERA_QUALITY: Record<CallMode, VideoQuality | null> = {
  full: { width: 1280, height: 720, frameRate: 30, maxBitrate: 1_200_000 },
  reduced: { width: 640, height: 360, frameRate: 15, maxBitrate: 350_000 },
  audio: null,
};
export const SCREEN_QUALITY: Record<CallMode, VideoQuality | null> = {
  full: { width: 1920, height: 1080, frameRate: 15, maxBitrate: 2_000_000 },
  reduced: { width: 1280, height: 720, frameRate: 8, maxBitrate: 800_000 },
  audio: null,
};
export const videoAllowed = (mode: CallMode) => mode !== "audio";

// The reactions the server relays (lib/calls/signal.ts REACTIONS).
export const REACTIONS = ["👍", "👏", "❤️", "😂", "🎉", "🤔", "🙌", "😮"] as const;
export type Reaction = (typeof REACTIONS)[number];
export const isReaction = (value: unknown): value is Reaction => typeof value === "string" && (REACTIONS as readonly string[]).includes(value);
