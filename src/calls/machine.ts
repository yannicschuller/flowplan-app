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

// `key`: the ring's (ringKey), once joined the context's. `systemKey`: the
// one the system's call UI knows the call by, as it was reported – an
// answered ring keeps its own for the whole call.
export type CallState =
  | { phase: "idle" }
  | { phase: "ringing"; ring: Ring; key: string; systemKey: string; since: number }
  | { phase: "joining"; context: CallContext | null; ring: Ring | null; from: JoinedFrom; since: number; key: string; systemKey: string }
  | { phase: "active"; context: CallContext; callId: string; from: JoinedFrom; since: number; key: string; systemKey: string; waiting: Ring | null }
  | { phase: "reconnecting"; context: CallContext; callId: string; from: JoinedFrom; since: number; lostAt: number; key: string; systemKey: string; waiting: Ring | null }
  | { phase: "ended"; reason: EndReason; context: CallContext | null; error: string | null; at: number; key: string; systemKey: string };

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
const rings = (ring: Ring, now: number): CallState => ({ phase: "ringing", ring, key: ringKey(ring), systemKey: ringKey(ring), since: now });
const joins = (ring: Ring, now: number): CallState => ({ phase: "joining", context: ring.context, ring, from: "ring", since: now, key: ringKey(ring), systemKey: ringKey(ring) });
type Ringing = Extract<CallState, { phase: "ringing" }>;
type InCall = Extract<CallState, { phase: "joining" | "active" | "reconnecting" }>;
const end = (state: Ringing | InCall, reason: EndReason, now: number, error: string | null = null): CallState => ({
  phase: "ended",
  reason,
  context: state.phase === "ringing" ? state.ring.context : state.context,
  error,
  at: now,
  key: state.key,
  systemKey: state.systemKey,
});
const inCall = (s: CallState): s is InCall => s.phase === "joining" || s.phase === "active" || s.phase === "reconnecting";
// The call is over: a ring that waited meanwhile rings on ("End & Accept"
// ends the call first and answers then).
const over = (state: InCall, reason: EndReason, now: number, error: string | null = null) => ("waiting" in state && state.waiting ? rings(state.waiting, now) : end(state, reason, now, error));

export function next(state: CallState, event: CallEvent): CallState {
  switch (event.type) {
    case "ring": {
      const key = ringKey(event.ring);
      // A ring for the call this phone is in, or already ringing: nothing new.
      if (state.phase === "ringing" && state.key === key) return state;
      if (inCall(state)) {
        if (state.systemKey === key || (event.ring.context && keyOf(event.ring.context) === state.key)) return state;
        // In another call: the system shows it as waiting (CallKit's call waiting).
        return state.phase === "joining" ? state : { ...state, waiting: event.ring };
      }
      return rings(event.ring, event.now);
    }
    case "accept": {
      if (state.phase === "ringing" && (!event.key || event.key === state.key)) return joins(state.ring, event.now);
      // Accepting the waiting call: this one ends, the other joins.
      if ((state.phase === "active" || state.phase === "reconnecting") && state.waiting && (!event.key || event.key === ringKey(state.waiting))) return joins(state.waiting, event.now);
      return state;
    }
    case "decline":
      if (state.phase === "ringing" && (!event.key || event.key === state.key)) return end(state, "declined", event.now);
      if ((state.phase === "active" || state.phase === "reconnecting") && state.waiting && (!event.key || event.key === ringKey(state.waiting))) return { ...state, waiting: null };
      return state;
    case "ringTimeout":
      if (state.phase === "ringing" && state.key === event.key) return end(state, "missed", event.now);
      if ((state.phase === "active" || state.phase === "reconnecting") && state.waiting && ringKey(state.waiting) === event.key) return { ...state, waiting: null };
      return state;
    case "ringEnded":
      // Only a ring still ringing here: a call this phone answered goes on.
      if (state.phase === "ringing" && state.key === event.key)
        return end(state, event.reason === "answered" ? "replaced" : event.reason === "declined" ? "declined" : "remote", event.now);
      if ((state.phase === "active" || state.phase === "reconnecting") && state.waiting && ringKey(state.waiting) === event.key) return { ...state, waiting: null };
      return state;
    case "join": {
      const key = keyOf(event.context);
      if ((state.phase === "active" || state.phase === "reconnecting") && state.key === key) return state;
      if (state.phase === "joining" && state.key === key) return state;
      return { phase: "joining", context: event.context, ring: null, from: event.from, since: event.now, key, systemKey: key };
    }
    case "joined":
      if (state.phase !== "joining") return state;
      return { phase: "active", context: event.context, callId: event.callId, from: state.from, since: event.now, key: keyOf(event.context), systemKey: state.systemKey, waiting: null };
    case "lost":
      if (state.phase !== "active") return state;
      return { ...state, phase: "reconnecting", lostAt: event.now };
    case "back":
      if (state.phase !== "reconnecting") return state;
      return { phase: "active", context: state.context, callId: state.callId, from: state.from, since: state.since, key: state.key, systemKey: state.systemKey, waiting: state.waiting };
    case "ended":
      if (state.phase === "idle" || state.phase === "ended") return state;
      if (state.phase === "ringing") return end(state, event.reason === "remote" ? "missed" : event.reason, event.now, event.error ?? null);
      return over(state, event.reason, event.now, event.error ?? null);
    case "leave":
      if (state.phase === "ringing") return end(state, "declined", event.now);
      if (!inCall(state)) return state;
      return over(state, "left", event.now);
    case "reset":
      return state.phase === "ended" ? idle : state;
  }
}

// What the system's call UI (CallKit, ConnectionService) must hear when the
// state changes – the native glue runs these.
export type SystemEffect =
  | { kind: "reportIncoming"; key: string; caller: string; video: false }
  // A ring was answered, on the app's own ring screen or the system's (which knows).
  | { kind: "reportAnswered"; key: string }
  | { kind: "reportOutgoing"; key: string; title: string }
  // A call the app reported itself is up (an answered ring counts from its answer).
  | { kind: "reportConnected"; key: string }
  | { kind: "reportEnded"; key: string; reason: "remote" | "unanswered" | "declined" | "failed" | "local" | "answeredElsewhere" }
  | { kind: "foreground"; on: boolean };

// The calls the system knows from this state: the one that rings or runs,
// and the one that waits.
const systemKeys = (s: CallState) => (s.phase === "idle" || s.phase === "ended" ? [] : [s.systemKey, ...("waiting" in s && s.waiting ? [ringKey(s.waiting)] : [])]);

function endReason(prev: CallState, nextState: CallState, key: string): Extract<SystemEffect, { kind: "reportEnded" }>["reason"] {
  if (nextState.phase === "ended") {
    if (nextState.reason === "missed") return "unanswered";
    if (nextState.reason === "declined") return "declined";
    if (nextState.reason === "replaced") return "answeredElsewhere";
    if (nextState.reason === "left") return "local";
    return nextState.reason === "failed" || nextState.reason === "revoked" ? "failed" : "remote";
  }
  // A call left for another one.
  if (inCall(prev) && prev.systemKey === key) return "local";
  // The page joined the very call that rang here.
  if (prev.phase === "ringing" && nextState.phase === "joining" && prev.ring.candidates.some((context) => keyOf(context) === nextState.key)) return "answeredElsewhere";
  // A ring nobody took. (Declined or over elsewhere while it waited: the
  // system said so itself and has forgotten the key.)
  return "unanswered";
}

export function systemEffects(prev: CallState, nextState: CallState): SystemEffect[] {
  const out: SystemEffect[] = [];
  // Whatever the state let go of ends in the system too, first: another
  // call may start only then.
  const kept = systemKeys(nextState);
  for (const key of systemKeys(prev)) if (!kept.includes(key)) out.push({ kind: "reportEnded", key, reason: endReason(prev, nextState, key) });
  if (nextState.phase === "ringing" && (prev.phase !== "ringing" || prev.key !== nextState.key))
    out.push({ kind: "reportIncoming", key: nextState.key, caller: nextState.ring.by, video: false });
  // Joined from the page or a link: the system learns of an outgoing call
  // (CallKit then keeps the audio in the background, Android its service).
  if (nextState.phase === "joining" && (!inCall(prev) || prev.systemKey !== nextState.systemKey))
    out.push(nextState.from === "ring" ? { kind: "reportAnswered", key: nextState.systemKey } : { kind: "reportOutgoing", key: nextState.systemKey, title: "" });
  if (nextState.phase === "active" && prev.phase === "joining" && nextState.from !== "ring") out.push({ kind: "reportConnected", key: nextState.systemKey });
  if (inCall(nextState) !== inCall(prev)) out.push({ kind: "foreground", on: inCall(nextState) });
  return out;
}

// The call screen is shown in these phases.
export const showsCallScreen = (state: CallState) => state.phase === "joining" || state.phase === "active" || state.phase === "reconnecting" || (state.phase === "ended" && state.reason === "failed");
