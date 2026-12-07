// The call's life in the app (flowplan#955) as a state machine: one call at
// a time, an incoming ring, joining, in the call, reconnecting, ended. The
// native side (CallKit, Android's ConnectionService, the foreground service,
// picture in picture) and the call screen follow the state; the session
// (session.ts) and the ring handling (ring.ts) send the events.
//
// Pure: `next(state, event)` returns the new state, `systemEffects(prev,
// next)` what the system's call UI must be told.
import type { CallContext } from "./types";
import { ringKey, type Ring } from "./ring";

export type EndReason =
  // the person hung up / declined / did not answer in time
  | "left"
  | "declined"
  | "missed"
  // the call ended, or another device of theirs took it
  | "remote"
  | "replaced"
  // lost the right to take part, or signed out
  | "revoked"
  // the connection did not come back, or joining failed
  | "failed";

export type JoinedFrom = "ring" | "page" | "link" | "share";

export type CallState =
  | { phase: "idle" }
  | { phase: "ringing"; ring: Ring; key: string; since: number }
  | { phase: "joining"; context: CallContext | null; ring: Ring | null; from: JoinedFrom; since: number; key: string }
  | { phase: "active"; context: CallContext; callId: string; from: JoinedFrom; since: number; key: string; waiting: Ring | null }
  | { phase: "reconnecting"; context: CallContext; callId: string; from: JoinedFrom; since: number; lostAt: number; key: string; waiting: Ring | null }
  | { phase: "ended"; reason: EndReason; context: CallContext | null; error: string | null; at: number; key: string | null };

export type CallEvent =
  | { type: "ring"; ring: Ring; now: number }
  | { type: "accept"; key?: string; now: number }
  | { type: "decline"; key?: string; now: number }
  | { type: "ringTimeout"; key: string; now: number }
  // The instance says the ring is over (relay `call_end`, flowplan#955).
  | { type: "ringEnded"; key: string; reason: "answered" | "declined" | "cancelled" | "ended"; now: number }
  | { type: "join"; context: CallContext; from: JoinedFrom; now: number }
  | { type: "joined"; context: CallContext; callId: string; now: number }
  | { type: "lost"; now: number }
  | { type: "back"; now: number }
  | { type: "ended"; reason: EndReason; error?: string | null; now: number }
  | { type: "leave"; now: number }
  | { type: "reset" };

// How long the call may be without its event stream before it counts as
// failed (the server drops a participant after 70 s without a keepalive).
export const RECONNECT_MS = 60_000;

export const idle: CallState = { phase: "idle" };
const keyOf = (context: CallContext) => `${context.kind}:${context.id}`;
const end = (reason: EndReason, context: CallContext | null, key: string | null, now: number, error: string | null = null): CallState => ({ phase: "ended", reason, context, error, at: now, key });
const inCall = (s: CallState): s is Extract<CallState, { phase: "joining" | "active" | "reconnecting" }> => s.phase === "joining" || s.phase === "active" || s.phase === "reconnecting";

export function next(state: CallState, event: CallEvent): CallState {
  switch (event.type) {
    case "ring": {
      const key = ringKey(event.ring);
      // A ring for the call this phone is in, or already ringing: nothing new.
      if (state.phase === "ringing" && state.key === key) return state;
      if (inCall(state)) {
        if (state.key === key || (event.ring.context && keyOf(event.ring.context) === state.key)) return state;
        // In another call: the system shows it as waiting (CallKit's call waiting).
        return state.phase === "joining" ? state : { ...state, waiting: event.ring };
      }
      return { phase: "ringing", ring: event.ring, key, since: event.now };
    }
    case "accept": {
      if (state.phase === "ringing" && (!event.key || event.key === state.key))
        return { phase: "joining", context: state.ring.context, ring: state.ring, from: "ring", since: event.now, key: state.key };
      // Accepting the waiting call: this one ends, the other joins.
      if ((state.phase === "active" || state.phase === "reconnecting") && state.waiting && (!event.key || event.key === ringKey(state.waiting)))
        return { phase: "joining", context: state.waiting.context, ring: state.waiting, from: "ring", since: event.now, key: ringKey(state.waiting) };
      return state;
    }
    case "decline":
      if (state.phase === "ringing" && (!event.key || event.key === state.key)) return end("declined", state.ring.context, state.key, event.now);
      if ((state.phase === "active" || state.phase === "reconnecting") && state.waiting && (!event.key || event.key === ringKey(state.waiting))) return { ...state, waiting: null };
      return state;
    case "ringTimeout":
      if (state.phase === "ringing" && state.key === event.key) return end("missed", state.ring.context, state.key, event.now);
      if ((state.phase === "active" || state.phase === "reconnecting") && state.waiting && ringKey(state.waiting) === event.key) return { ...state, waiting: null };
      return state;
    case "ringEnded":
      // Only a ring still ringing here: a call this phone answered goes on.
      if (state.phase === "ringing" && state.key === event.key)
        return end(event.reason === "answered" ? "replaced" : event.reason === "declined" ? "declined" : "remote", state.ring.context, state.key, event.now);
      if ((state.phase === "active" || state.phase === "reconnecting") && state.waiting && ringKey(state.waiting) === event.key) return { ...state, waiting: null };
      return state;
    case "join": {
      const key = keyOf(event.context);
      if ((state.phase === "active" || state.phase === "reconnecting") && state.key === key) return state;
      if (state.phase === "joining" && state.key === key) return state;
      return { phase: "joining", context: event.context, ring: null, from: event.from, since: event.now, key };
    }
    case "joined":
      if (state.phase !== "joining") return state;
      return { phase: "active", context: event.context, callId: event.callId, from: state.from, since: event.now, key: keyOf(event.context), waiting: null };
    case "lost":
      if (state.phase !== "active") return state;
      return { ...state, phase: "reconnecting", lostAt: event.now };
    case "back":
      if (state.phase !== "reconnecting") return state;
      return { phase: "active", context: state.context, callId: state.callId, from: state.from, since: state.since, key: state.key, waiting: state.waiting };
    case "ended":
      if (state.phase === "idle" || state.phase === "ended") return state;
      if (state.phase === "ringing") return end(event.reason === "remote" ? "missed" : event.reason, state.ring.context, state.key, event.now, event.error ?? null);
      return end(event.reason, state.context, state.key, event.now, event.error ?? null);
    case "leave":
      if (state.phase === "ringing") return end("declined", state.ring.context, state.key, event.now);
      if (!inCall(state)) return state;
      return end("left", state.context, state.key, event.now);
    case "reset":
      return state.phase === "ended" ? idle : state;
  }
}

// What the system's call UI (CallKit, ConnectionService) must hear when the
// state changes – the native glue runs these.
export type SystemEffect =
  | { kind: "reportIncoming"; key: string; caller: string; video: false }
  | { kind: "reportOutgoing"; key: string; title: string }
  | { kind: "reportConnected"; key: string }
  | { kind: "reportEnded"; key: string; reason: "remote" | "unanswered" | "declined" | "failed" | "local" | "answeredElsewhere" }
  | { kind: "foreground"; on: boolean };

export function systemEffects(prev: CallState, nextState: CallState): SystemEffect[] {
  const out: SystemEffect[] = [];
  const keyOfState = (s: CallState) => (s.phase === "idle" ? null : s.key);
  const live = (s: CallState) => s.phase === "joining" || s.phase === "active" || s.phase === "reconnecting";
  if (nextState.phase === "ringing" && (prev.phase !== "ringing" || prev.key !== nextState.key))
    out.push({ kind: "reportIncoming", key: nextState.key, caller: nextState.ring.by, video: false });
  // Joined from the page or a link: the system learns of an outgoing call
  // (CallKit then keeps the audio in the background, Android its service).
  if (nextState.phase === "joining" && nextState.from !== "ring" && (!live(prev) || keyOfState(prev) !== nextState.key))
    out.push({ kind: "reportOutgoing", key: nextState.key, title: "" });
  if (nextState.phase === "active" && prev.phase === "joining") out.push({ kind: "reportConnected", key: nextState.key });
  // A call that was left for the waiting one.
  if (live(prev) && nextState.phase === "joining" && keyOfState(prev) !== nextState.key) {
    const prevKey = keyOfState(prev);
    if (prevKey) out.push({ kind: "reportEnded", key: prevKey, reason: "local" });
  }
  if (nextState.phase === "ended" && prev.phase !== "ended" && nextState.key) {
    const reason =
      nextState.reason === "missed"
        ? "unanswered"
        : nextState.reason === "declined"
          ? "declined"
          : nextState.reason === "replaced"
            ? "answeredElsewhere"
            : nextState.reason === "left"
              ? "local"
              : nextState.reason === "failed" || nextState.reason === "revoked"
                ? "failed"
                : "remote";
    out.push({ kind: "reportEnded", key: nextState.key, reason });
  }
  if (live(nextState) !== live(prev)) out.push({ kind: "foreground", on: live(nextState) });
  return out;
}

// The call screen is shown in these phases.
export const showsCallScreen = (state: CallState) => state.phase === "joining" || state.phase === "active" || state.phase === "reconnecting" || (state.phase === "ended" && state.reason === "failed");
