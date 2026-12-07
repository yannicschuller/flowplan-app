// Incoming calls (flowplan#955): what a ring's push says, whether it is
// still worth ringing, and how the phone rings.
//
// A ring reaches the app as a push of Flowplan's notification "call_ring"
// (direct messages, and mentions in a channel's call announcement), end-to-end
// encrypted through the push relay: on iPhones as a VoIP push (PushKit →
// CallKit), on Android as an FCM or UnifiedPush message of type "call"
// (→ the self-managed ConnectionService with a full-screen notification).
// Its decrypted data names the call: { type: "call", call, context, by }
// (instances before that only say `type: "call"` and link to the
// conversation, "#chat/<id>" – the app then asks the instance which call
// runs there). The server already leaves out people who do not want to be
// disturbed now (do not disturb, quiet hours).
//
// Pure: the native side (modules/flowplan-calls, src/native/calls.ts) and
// the tests hand in time and state.
import { contextOfKey, isUuid, type CallContext } from "./types";

// The server sends a ring with a TTL of 60 s; the phone rings at most this
// long (and a ring older than RING_TTL_MS is not shown at all).
export const RING_TTL_MS = 60_000;
export const RING_SHOW_MS = 45_000;

export type Ring = {
  // The call's id – null for an older instance that only links the
  // conversation (`candidates` then lists the contexts to ask).
  call: string | null;
  context: CallContext | null;
  candidates: CallContext[];
  by: string;
  // When the instance sent it (seconds of the push, else when it arrived).
  at: number;
  // The notification's id (for "Mark as read" after declining) and origin.
  notificationId: string | null;
  origin: string | null;
  // The one-time answer ticket of this installation (instances with
  // flowplan#955's follow-ups, relay pushes only): answering or declining
  // without the web view (POST /api/calls/answer | decline).
  ticket: string | null;
};

const TICKET = /^fpa_[A-Za-z0-9_-]{40}$/;
export const isTicket = (value: unknown): value is string => typeof value === "string" && TICKET.test(value);

// The data of a decrypted notification (expo-notifications' `data`, the
// native module's event): a ring, or null for anything else.
export function parseRing(data: unknown, now = Date.now()): Ring | null {
  const d = data as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || d.type !== "call") return null;
  const at = typeof d.sentAt === "number" && Number.isFinite(d.sentAt) ? d.sentAt * 1000 : now;
  const by = typeof d.by === "string" ? d.by.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 100) : "";
  const notificationId = typeof d.notificationId === "string" && d.notificationId.length <= 128 ? d.notificationId : null;
  const origin = typeof d.origin === "string" ? d.origin : null;
  const context = contextOfKey(d.context);
  const ticket = isTicket(d.ticket) ? d.ticket : null;
  if (context && isUuid(d.call)) return { call: d.call.toLowerCase(), context, candidates: [context], by, at, notificationId, origin, ticket };
  // An older instance: the conversation from its link.
  const link = typeof d.url === "string" ? d.url : "";
  const id = /#chat\/([0-9a-f-]{36})$/i.exec(link)?.[1];
  if (!id || !isUuid(id)) return null;
  const conversation = id.toLowerCase();
  return { call: null, context: null, candidates: [{ kind: "direct", id: conversation }, { kind: "channel", id: conversation }], by, at, notificationId, origin, ticket: null };
}

// The end of a ring (relay PROTOCOL §6.13, `call_end`): answered on another
// device, declined, the caller hung up, or the call ended. Its decrypted
// data names the call; the ring's key is the call's id.
export type RingEndReason = "answered" | "declined" | "cancelled" | "ended";
export type RingEnd = { call: string; reason: RingEndReason };
export function parseRingEnd(data: unknown): RingEnd | null {
  const d = data as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || d.type !== "call_end" || !isUuid(d.call)) return null;
  const reason = d.reason === "answered" || d.reason === "declined" || d.reason === "cancelled" ? d.reason : "ended";
  return { call: d.call.toLowerCase(), reason };
}

export const ringFresh = (ring: Pick<Ring, "at">, now = Date.now()) => now - ring.at < RING_TTL_MS && ring.at - now < 5 * 60_000;
// How much longer it rings.
export const ringLeft = (ring: Pick<Ring, "at">, now = Date.now()) => Math.max(0, Math.min(RING_SHOW_MS, ring.at + RING_TTL_MS - now));
// The key of a ring for CallKit / Android: the call, else the conversation.
export const ringKey = (ring: Pick<Ring, "call" | "candidates">) => ring.call ?? `conversation:${ring.candidates[0]?.id ?? ""}`;

// Rings already answered, declined or missed are not shown again (a push
// may arrive twice: the relay's retry, FCM and the live signal).
export class RingMemory {
  private seen = new Map<string, number>();
  constructor(private keepMs = 3 * 60_000) {}
  // true: new – ring; false: seen before.
  remember(key: string, now = Date.now()): boolean {
    for (const [k, at] of this.seen) if (now - at > this.keepMs) this.seen.delete(k);
    if (this.seen.has(key)) return false;
    this.seen.set(key, now);
    return true;
  }
  forget(key: string) {
    this.seen.delete(key);
  }
}

// How the phone shows a ring. iOS: CallKit always (a VoIP push must be
// reported to CallKit, Apple's rule – also in front, where CallKit shows its
// banner). Android: the self-managed ConnectionService with the call
// notification; in front of the app's own window only a heads-up, behind it
// a full-screen notification – when Android lets the app use full-screen
// intents (from Android 14 a sideloaded APK may need the person's OK).
export type RingWay = "callkit" | "fullscreen" | "headsUp";
export function ringWay(input: { platform: "ios" | "android"; foreground: boolean; fullScreenAllowed: boolean }): RingWay {
  if (input.platform === "ios") return "callkit";
  if (input.foreground) return "headsUp";
  return input.fullScreenAllowed ? "fullscreen" : "headsUp";
}

// Android 14+: whether to lead the person to "Full-screen notifications"
// (Settings → Apps → Flowplan). Asked once the app learned calls are on for
// this person, not again for a week after "Not now".
export function fullScreenHint(input: { platform: "ios" | "android"; sdk: number; allowed: boolean; dismissedAt: number | null; callsOn: boolean }, now = Date.now()) {
  if (input.platform !== "android" || input.sdk < 34 || input.allowed || !input.callsOn) return false;
  return input.dismissedAt === null || now - input.dismissedAt > 7 * 86_400_000;
}
