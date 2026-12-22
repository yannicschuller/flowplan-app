// Focus sessions as mindful minutes (flowplan#1471): with the person's
// switch on (off by default) every focus session the app sees end is
// written once to Health Connect (Android) as a mindfulness session – write
// only, nothing is ever read back. Pure functions, tested in
// test/mindful.test.ts; native/mindful.ts keeps the state and writes.
//
// The app learns about focus from the instance's widget answer (kind
// "focus": phase, startedAt, focusEndsAt – lib/mobile-widgets.ts focusState
// in Flowplan), asked while the app is in front, in the background task and
// after its own actions. A session counts:
//
// - to its planned end when its focus time is over (the answer shows the
//   break, or nothing any more after the planned end – the instance stops
//   the focus timer at that moment, finishFocus);
// - to the moment the app stopped it itself (its "End" button, the
//   notification's), exactly;
// - stopped early elsewhere: to the last time the app saw it running – it
//   rather counts too little than too much.
//
// Sessions shorter than a minute are not written. Each is written with a
// client id of its profile and start, so Health Connect keeps one record per
// session even if it is written twice. Nothing of the task (its title may be
// end-to-end encrypted) goes to Health Connect: only start, end and a title
// in the app's words.

export const MIN_SESSION_MS = 60_000;
// A session seen last longer ago is not finished any more (the phone was off).
export const MAX_SESSION_MS = 6 * 3_600_000;

export type FocusSeen = { profile: string; startedAt: number; focusEndsAt: number; lastSeen: number };
export type MindfulSession = { id: string; start: number; end: number };

type Data = Record<string, unknown> | null | undefined;
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);

// The focus of the instance's answer: null when no focus runs (idle, or a
// break without a known focus); undefined when the answer is not usable.
export function focusOf(data: Data): { phase: "focus" | "break"; startedAt: number; focusEndsAt: number } | null | undefined {
  if (!data || typeof data !== "object") return undefined;
  if (data.phase === "idle") return null;
  if (data.phase !== "focus" && data.phase !== "break") return undefined;
  const startedAt = num(data.startedAt),
    focusEndsAt = num(data.focusEndsAt);
  if (startedAt === null || focusEndsAt === null || focusEndsAt <= startedAt) return undefined;
  return { phase: data.phase, startedAt, focusEndsAt };
}

export const sessionId = (profile: string, startedAt: number) => `flowplan-focus-${profile}-${Math.round(startedAt)}`;

function session(profile: string, start: number, end: number): MindfulSession | null {
  if (end - start < MIN_SESSION_MS || end - start > MAX_SESSION_MS) return null;
  return { id: sessionId(profile, start), start, end };
}

// The end of a session the app no longer sees running.
function finished(seen: FocusSeen, now: number, stoppedAt?: number): MindfulSession | null {
  if (stoppedAt !== undefined && stoppedAt >= seen.startedAt) return session(seen.profile, seen.startedAt, Math.min(stoppedAt, seen.focusEndsAt));
  if (now >= seen.focusEndsAt) return session(seen.profile, seen.startedAt, seen.focusEndsAt);
  return session(seen.profile, seen.startedAt, Math.min(seen.lastSeen, seen.focusEndsAt));
}

export type Observation = { seen: FocusSeen | null; sessions: MindfulSession[] };

// One look at the focus: what to remember and which sessions are over.
// `data` is the instance's focus answer for `profile` (undefined: not
// asked or not answered – nothing changes); `stoppedAt` the moment the app
// itself ended the focus.
export function observeFocus(seen: FocusSeen | null, profile: string | null, data: Data, now: number, stoppedAt?: number): Observation {
  if (!profile) return { seen: null, sessions: seen ? [finished(seen, now, stoppedAt)].filter(isSession) : [] };
  const focus = focusOf(data);
  if (focus === undefined && stoppedAt === undefined) return { seen, sessions: [] };
  const sessions: MindfulSession[] = [];
  // Another profile, another session, or none any more: the old one is over.
  const same = !!seen && seen.profile === profile && !!focus && focus.startedAt === seen.startedAt;
  if (seen && !same) sessions.push(...[finished(seen, now, stoppedAt)].filter(isSession));
  if (!focus) return { seen: null, sessions };
  if (focus.phase === "break") {
    // The focus time is over: the whole session, also one the app never saw running.
    const done = session(profile, focus.startedAt, focus.focusEndsAt);
    if (done && !sessions.some((s) => s.id === done.id)) sessions.push(done);
    return { seen: null, sessions };
  }
  if (same && stoppedAt !== undefined) {
    // Stopped by the app, and the answer was older than the stop.
    sessions.push(...[finished(seen!, now, stoppedAt)].filter(isSession));
    return { seen: null, sessions };
  }
  return { seen: { profile, startedAt: focus.startedAt, focusEndsAt: focus.focusEndsAt, lastSeen: now }, sessions };
}

const isSession = (value: MindfulSession | null): value is MindfulSession => value !== null;

export function parseSeen(raw: string | null | undefined): FocusSeen | null {
  try {
    const data = JSON.parse(raw || "null") as Partial<FocusSeen> | null;
    if (!data || typeof data.profile !== "string" || !data.profile) return null;
    const startedAt = num(data.startedAt),
      focusEndsAt = num(data.focusEndsAt),
      lastSeen = num(data.lastSeen);
    if (startedAt === null || focusEndsAt === null || lastSeen === null) return null;
    return { profile: data.profile, startedAt, focusEndsAt, lastSeen };
  } catch {
    return null;
  }
}

// The ids written lately (so a session is written once; Health Connect
// would replace a second write with the same client id anyway).
export function remember(written: string[], id: string, keep = 50): string[] {
  return [...written.filter((w) => w !== id), id].slice(-keep);
}
