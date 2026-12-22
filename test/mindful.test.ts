import { test } from "node:test";
import assert from "node:assert/strict";
import { focusOf, observeFocus, parseSeen, remember, sessionId, type FocusSeen } from "../src/mindful";

const MIN = 60_000;
const start = Date.parse("2026-12-21T09:00:00Z");
const focus = (phase: "focus" | "break", startedAt = start, minutes = 25) => ({ phase, startedAt, focusEndsAt: startedAt + minutes * MIN, breakEndsAt: startedAt + (minutes + 5) * MIN, task: null });
const idle = { phase: "idle", startedAt: null, focusEndsAt: null, breakEndsAt: null, task: null };
const seenAt = (lastSeen: number, profile = "p1"): FocusSeen => ({ profile, startedAt: start, focusEndsAt: start + 25 * MIN, lastSeen });

test("focusOf reads the instance's answer, and only a usable one", () => {
  assert.deepEqual(focusOf(focus("focus")), { phase: "focus", startedAt: start, focusEndsAt: start + 25 * MIN });
  assert.equal(focusOf(idle), null);
  assert.equal(focusOf(undefined), undefined);
  assert.equal(focusOf({ phase: "focus", startedAt: "x", focusEndsAt: 1 }), undefined);
  assert.equal(focusOf({ phase: "focus", startedAt: 10, focusEndsAt: 5 }), undefined);
});

test("a running focus is remembered, nothing is written yet", () => {
  const result = observeFocus(null, "p1", focus("focus"), start + 5 * MIN);
  assert.deepEqual(result, { seen: seenAt(start + 5 * MIN), sessions: [] });
  // Seen again: only the time it was last seen moves.
  assert.deepEqual(observeFocus(result.seen, "p1", focus("focus"), start + 9 * MIN).seen, seenAt(start + 9 * MIN));
});

test("the break means the whole focus time, also for a session never seen running", () => {
  const expected = [{ id: sessionId("p1", start), start, end: start + 25 * MIN }];
  assert.deepEqual(observeFocus(seenAt(start + 5 * MIN), "p1", focus("break"), start + 26 * MIN), { seen: null, sessions: expected });
  assert.deepEqual(observeFocus(null, "p1", focus("break"), start + 26 * MIN), { seen: null, sessions: expected });
});

test("idle after the planned end: the planned end; idle before it: when it was last seen", () => {
  assert.deepEqual(observeFocus(seenAt(start + 5 * MIN), "p1", idle, start + 40 * MIN).sessions, [{ id: sessionId("p1", start), start, end: start + 25 * MIN }]);
  assert.deepEqual(observeFocus(seenAt(start + 12 * MIN), "p1", idle, start + 15 * MIN).sessions, [{ id: sessionId("p1", start), start, end: start + 12 * MIN }]);
});

test("stopped by the app: exactly then, even when the answer still shows it running", () => {
  const stoppedAt = start + 17 * MIN;
  assert.deepEqual(observeFocus(seenAt(start + 10 * MIN), "p1", focus("focus"), stoppedAt, stoppedAt), { seen: null, sessions: [{ id: sessionId("p1", start), start, end: stoppedAt }] });
  assert.deepEqual(observeFocus(seenAt(start + 10 * MIN), "p1", undefined, stoppedAt, stoppedAt).sessions, [{ id: sessionId("p1", start), start, end: stoppedAt }]);
});

test("no answer changes nothing; under a minute is not written", () => {
  const seen = seenAt(start + 5 * MIN);
  assert.deepEqual(observeFocus(seen, "p1", undefined, start + 8 * MIN), { seen, sessions: [] });
  assert.deepEqual(observeFocus(seenAt(start + 30_000), "p1", idle, start + MIN).sessions, []);
});

test("another profile or signed out ends the session seen with the old profile", () => {
  const other = observeFocus(seenAt(start + 10 * MIN), "p2", idle, start + 11 * MIN);
  assert.deepEqual(other.sessions, [{ id: sessionId("p1", start), start, end: start + 10 * MIN }]);
  assert.equal(other.seen, null);
  assert.deepEqual(observeFocus(seenAt(start + 10 * MIN), null, undefined, start + 11 * MIN).sessions, [{ id: sessionId("p1", start), start, end: start + 10 * MIN }]);
});

test("a new focus ends the previous one", () => {
  const next = start + 40 * MIN;
  const result = observeFocus(seenAt(start + 10 * MIN), "p1", focus("focus", next), next + MIN);
  assert.deepEqual(result.sessions, [{ id: sessionId("p1", start), start, end: start + 25 * MIN }]);
  assert.equal(result.seen?.startedAt, next);
});

test("parseSeen and remember", () => {
  assert.deepEqual(parseSeen(JSON.stringify(seenAt(5))), seenAt(5));
  assert.equal(parseSeen("{"), null);
  assert.equal(parseSeen(JSON.stringify({ profile: "", startedAt: 1, focusEndsAt: 2, lastSeen: 3 })), null);
  assert.deepEqual(remember(["a", "b"], "a"), ["b", "a"]);
  assert.deepEqual(remember(["a", "b", "c"], "d", 3), ["b", "c", "d"]);
});
