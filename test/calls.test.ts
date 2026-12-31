// Calls in the app (flowplan#955): the state machine, rings, the checks of
// what the server and the page say, the event stream, the two ways to the
// instance (native with a call token, the page proxy), the session
// with fake network, media and transport, the WebRTC mesh with fake peer
// connections, and the audio routes.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { load, phone, show, stubs } from "./screen";
import { idle, next, RECONNECT_MS, showsCallScreen, systemEffects, type CallState } from "../src/calls/machine";
import { fullScreenHint, isTicket, parseRing, parseRingEnd, ringFresh, ringKey, ringLeft, RingMemory, ringWay, RING_SHOW_MS, RING_TTL_MS } from "../src/calls/ring";
import { callMode, contextKey, contextOfKey, contextPath, parseCallView, parseContext, parseJoined } from "../src/calls/types";
import { parseSse } from "../src/calls/sse";
import { allowedRequest, CallHttpError, isCallToken, nativeNetwork, SILENT_MS, told, type CallNetwork, type StreamHandlers } from "../src/calls/network";
import { PageProxy, parseProxyMessage, proxyScript, requestScript } from "../src/calls/page-proxy";
import { alreadyInCallOptions, startCallSession, streamRetryMs, type SessionDeps } from "../src/calls/session";
import { identityUser, liveKitAccess, livekitTransport, type LkParticipant, type LkPublication, type LkRoom } from "../src/calls/livekit";
import { LEVEL_EVERY_MS, meshTransport, OFFER_RESEND_MS } from "../src/calls/mesh";
import { showsVideo, SPEAKER_HOLD_MS, stageOf } from "../src/calls/stage";
import type { CallTransport, TransportPeer } from "../src/calls/transport";
import { parseOutputs, routeAfterChange, routeMenu, startRoute } from "../src/calls/audio";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const CALL = "44444444-4444-4444-8444-444444444444";
const DM = "55555555-5555-4555-8555-555555555555";
const tick = () => new Promise((r) => setImmediate(r));

// ---- types ----

test("contexts: only known kinds and uuids, keys both ways, the path beside the call", () => {
  assert.deepEqual(parseContext({ kind: "direct", id: DM.toUpperCase() }), { kind: "direct", id: DM });
  assert.equal(parseContext({ kind: "space", id: DM }), null);
  assert.equal(parseContext({ kind: "page", id: "x" }), null);
  assert.deepEqual(contextOfKey(`channel:${DM}`), { kind: "channel", id: DM });
  assert.equal(contextOfKey(`channel:${DM}:x`), null);
  assert.equal(contextKey({ kind: "page", id: A }), `page:${A}`);
  assert.equal(contextPath({ kind: "page", id: A }), `/#page=${A}`);
  assert.equal(contextPath({ kind: "direct", id: A }), `/#chat/${A}`);
  assert.equal(contextPath({ kind: "meeting", id: A }), `/#meeting/${A}`);
});

test("the join's answer is checked: ICE servers only stun/turn, me.id when the instance says", () => {
  const joined = parseJoined({
    right: "speak",
    call: { id: CALL, context: `direct:${DM}`, startedAt: 1, startedBy: A, people: [{ id: A, name: "Anna", speaker: true, hand: null, media: { mic: true, cam: false, screen: false, camStream: "bad stream!" }, joinedAt: 1 }, { id: "nope" }] },
    me: { speaker: true, id: A, name: "Anna" },
    ice: { iceServers: [{ urls: ["stun:stun.example.org:3478", "javascript:alert(1)"] }, { urls: "turn:turn.example.org", username: "u", credential: "c" }, { urls: [] }], turn: true },
  });
  assert.ok(joined);
  assert.equal(joined.call.people.length, 1, "a person without a uuid is dropped");
  assert.equal(joined.call.people[0].media.camStream, undefined);
  assert.deepEqual(joined.ice.iceServers, [{ urls: ["stun:stun.example.org:3478"] }, { urls: ["turn:turn.example.org"], username: "u", credential: "c" }]);
  assert.deepEqual(joined.me, { speaker: true, id: A, name: "Anna" });
  assert.equal(parseJoined({ right: "admin", call: { id: CALL, context: "x", people: [] } }), null);
  assert.equal(parseJoined({ right: "listen", call: { id: CALL, context: "x", people: [] }, me: { speaker: false } })?.me.id, null);
  assert.equal(parseCallView({ id: "x", people: [] }), null);
  assert.equal(callMode(3), "full");
  assert.equal(callMode(4), "reduced");
  assert.equal(callMode(7), "audio");
});

// ---- rings ----

test("a ring's push: the call, its context and the caller; an older instance's link; nothing else", () => {
  const now = 1_000_000;
  const ring = parseRing({ type: "call", call: CALL, context: `direct:${DM}`, by: "Anna\u0007", notificationId: "n1", origin: "https://f.example" }, now);
  assert.deepEqual(ring, { call: CALL, context: { kind: "direct", id: DM }, candidates: [{ kind: "direct", id: DM }], by: "Anna", at: now, notificationId: "n1", origin: "https://f.example", ticket: null });
  const old = parseRing({ type: "call", url: `/#chat/${DM}` }, now);
  assert.equal(old?.call, null);
  assert.deepEqual(old?.candidates, [{ kind: "direct", id: DM }, { kind: "channel", id: DM }]);
  assert.equal(parseRing({ type: "comment", url: `/#chat/${DM}` }, now), null);
  assert.equal(parseRing({ type: "call", url: "/#inbox" }, now), null);
  assert.equal(parseRing({ type: "call", call: CALL, context: "space:x", url: "" }, now), null);
  // sentAt (seconds) from the push itself.
  assert.equal(parseRing({ type: "call", call: CALL, context: `direct:${DM}`, sentAt: 900 }, now)?.at, 900_000);
  assert.equal(ringKey(ring!), CALL);
  assert.equal(ringKey(old!), `conversation:${DM}`);
});

test("a ring rings at most 45 s and not at all after 60 s; repeats are not shown twice", () => {
  const at = 5_000_000;
  assert.ok(ringFresh({ at }, at + RING_TTL_MS - 1));
  assert.ok(!ringFresh({ at }, at + RING_TTL_MS));
  assert.equal(ringLeft({ at }, at), RING_SHOW_MS);
  assert.equal(ringLeft({ at }, at + 50_000), 10_000);
  const memory = new RingMemory(1000);
  assert.ok(memory.remember("a", 0));
  assert.ok(!memory.remember("a", 500));
  assert.ok(memory.remember("a", 2000), "forgotten after a while");
});

test("how the phone rings, and when to lead to Android 14's full-screen setting", () => {
  assert.equal(ringWay({ platform: "ios", foreground: true, fullScreenAllowed: false }), "callkit");
  assert.equal(ringWay({ platform: "android", foreground: false, fullScreenAllowed: true }), "fullscreen");
  assert.equal(ringWay({ platform: "android", foreground: false, fullScreenAllowed: false }), "headsUp");
  assert.equal(ringWay({ platform: "android", foreground: true, fullScreenAllowed: true }), "headsUp");
  const base = { platform: "android" as const, sdk: 34, allowed: false, dismissedAt: null, callsOn: true };
  assert.ok(fullScreenHint(base));
  assert.ok(!fullScreenHint({ ...base, sdk: 33 }), "Android 13 grants it with the manifest");
  assert.ok(!fullScreenHint({ ...base, allowed: true }));
  assert.ok(!fullScreenHint({ ...base, callsOn: false }), "only where calls are switched on");
  assert.ok(!fullScreenHint({ ...base, dismissedAt: 1000 }, 1000 + 86_400_000));
  assert.ok(fullScreenHint({ ...base, dismissedAt: 1000 }, 1000 + 8 * 86_400_000));
  assert.ok(!fullScreenHint({ ...base, platform: "ios" }));
});

// ---- the state machine ----

const ring = parseRing({ type: "call", call: CALL, context: `direct:${DM}`, by: "Anna" }, 0)!;

test("machine: ring → accept → joined → lost → back → leave", () => {
  let s: CallState = idle;
  s = next(s, { type: "ring", ring, now: 1 });
  assert.equal(s.phase, "ringing");
  assert.deepEqual(systemEffects(idle, s), [{ kind: "reportIncoming", key: CALL, caller: "Anna", video: false }]);
  assert.equal(next(s, { type: "ring", ring, now: 2 }), s, "the same ring again changes nothing");
  const ringing = s;
  s = next(s, { type: "accept", now: 3 });
  assert.equal(s.phase, "joining");
  assert.deepEqual(systemEffects(ringing, s), [{ kind: "reportAnswered", key: CALL }, { kind: "foreground", on: true }], "the system reported the call already");
  const joining = s;
  s = next(s, { type: "joined", context: { kind: "direct", id: DM }, callId: CALL, now: 4 });
  assert.equal(s.phase, "active");
  assert.deepEqual([s.phase === "active" && s.key, s.phase === "active" && s.systemKey], [`direct:${DM}`, CALL]);
  assert.deepEqual(systemEffects(joining, s), [], "the system counts from the answer");
  s = next(s, { type: "lost", now: 5 });
  assert.equal(s.phase, "reconnecting");
  s = next(s, { type: "back", now: 6 });
  assert.equal(s.phase, "active");
  const active = s;
  s = next(s, { type: "leave", now: 7 });
  assert.deepEqual(s.phase === "ended" && s.reason, "left");
  assert.deepEqual(systemEffects(active, s), [
    { kind: "reportEnded", key: CALL, reason: "local" },
    { kind: "foreground", on: false },
  ]);
  assert.ok(!showsCallScreen(s));
  assert.equal(next(s, { type: "reset" }), idle);
  assert.ok(RECONNECT_MS < 70_000, "gives up before the server drops the participant");
});

test("machine: declined, missed, and a call that ended before it was answered", () => {
  const ringing = next(idle, { type: "ring", ring, now: 1 });
  const declined = next(ringing, { type: "decline", now: 2 });
  assert.equal(declined.phase === "ended" && declined.reason, "declined");
  assert.deepEqual(systemEffects(ringing, declined), [{ kind: "reportEnded", key: CALL, reason: "declined" }]);
  const missed = next(ringing, { type: "ringTimeout", key: CALL, now: 3 });
  assert.equal(missed.phase === "ended" && missed.reason, "missed");
  assert.deepEqual(systemEffects(ringing, missed)[0], { kind: "reportEnded", key: CALL, reason: "unanswered" });
  assert.equal(next(ringing, { type: "ringTimeout", key: "other", now: 3 }), ringing, "another ring's timer");
  const over = next(ringing, { type: "ended", reason: "remote", now: 4 });
  assert.equal(over.phase === "ended" && over.reason, "missed");
});

test("machine: joining from the page reports an outgoing call; a second ring waits while in a call", () => {
  const joining = next(idle, { type: "join", context: { kind: "page", id: A }, from: "page", now: 1 });
  assert.deepEqual(systemEffects(idle, joining), [
    { kind: "reportOutgoing", key: `page:${A}`, title: "" },
    { kind: "foreground", on: true },
  ]);
  const active = next(joining, { type: "joined", context: { kind: "page", id: A }, callId: CALL, now: 2 });
  const waiting = next(active, { type: "ring", ring, now: 3 });
  assert.equal(waiting.phase === "active" && waiting.waiting?.call, CALL);
  // Accepting the waiting one leaves the page's call.
  const switched = next(waiting, { type: "accept", key: CALL, now: 4 });
  assert.equal(switched.phase, "joining");
  assert.deepEqual(systemEffects(waiting, switched), [
    { kind: "reportEnded", key: `page:${A}`, reason: "local" },
    { kind: "reportAnswered", key: CALL },
  ]);
  // Declining it keeps the call.
  const kept = next(waiting, { type: "decline", key: CALL, now: 4 });
  assert.equal(kept.phase === "active" && kept.waiting, null);
  // Joining the same call again changes nothing.
  assert.equal(next(active, { type: "join", context: { kind: "page", id: A }, from: "page", now: 5 }), active);
  // Taken on another device.
  const replaced = next(active, { type: "ended", reason: "replaced", now: 6 });
  assert.deepEqual(systemEffects(active, replaced)[0], { kind: "reportEnded", key: `page:${A}`, reason: "answeredElsewhere" });
});

test("machine: whatever the system knows of ends there under its own key: a waiting ring too, however the call before it ends", () => {
  const other = parseRing({ type: "call", call: C, context: `direct:${B}`, by: "Ben" }, 0)!;
  const joined = next(next(next(idle, { type: "ring", ring, now: 1 }), { type: "accept", now: 2 }), { type: "joined", context: { kind: "direct", id: DM }, callId: CALL, now: 3 });
  const waiting = next(joined, { type: "ring", ring: other, now: 4 });
  // "End & Accept": the first is over, the other still rings and can be answered.
  for (const over of [{ type: "leave", now: 5 }, { type: "ended", reason: "remote", now: 5 }] as const) {
    const ringing = next(waiting, over);
    assert.deepEqual([ringing.phase, ringing.phase === "ringing" && ringing.key], ["ringing", C]);
    assert.deepEqual(systemEffects(waiting, ringing).filter((e) => e.kind !== "reportIncoming"), [
      { kind: "reportEnded", key: CALL, reason: "local" },
      { kind: "foreground", on: false },
    ]);
    assert.equal(next(ringing, { type: "accept", key: C, now: 6 }).phase, "joining");
  }
  // Nobody took it: missed, and the call goes on.
  const missed = next(waiting, { type: "ringTimeout", key: C, now: 5 });
  assert.equal(missed.phase, "active");
  assert.deepEqual(systemEffects(waiting, missed), [{ kind: "reportEnded", key: C, reason: "unanswered" }]);
  // Answered while the first runs: that one ends under the key it rang with.
  assert.deepEqual(systemEffects(waiting, next(waiting, { type: "accept", key: C, now: 5 })), [
    { kind: "reportEnded", key: CALL, reason: "local" },
    { kind: "reportAnswered", key: C },
  ]);
  // The page joins the very call that rings, or another one.
  const ringing = next(idle, { type: "ring", ring, now: 1 });
  const viaPage = (id: string) => systemEffects(ringing, next(ringing, { type: "join", context: { kind: "direct", id }, from: "page", now: 2 }));
  assert.deepEqual(viaPage(DM).slice(0, 2), [
    { kind: "reportEnded", key: CALL, reason: "answeredElsewhere" },
    { kind: "reportOutgoing", key: `direct:${DM}`, title: "" },
  ]);
  assert.deepEqual(viaPage(B)[0], { kind: "reportEnded", key: CALL, reason: "unanswered" });
});

test("machine: a ring that comes while a call still connects waits like in a running one", () => {
  const other = parseRing({ type: "call", call: C, context: `direct:${B}`, by: "Ben" }, 0)!;
  const joining = next(next(idle, { type: "ring", ring, now: 1 }), { type: "accept", now: 2 });
  const waiting = next(joining, { type: "ring", ring: other, now: 3 });
  assert.deepEqual([waiting.phase, waiting.phase === "joining" && waiting.waiting], ["joining", other]);
  assert.equal(next(waiting, { type: "ring", ring, now: 3 }), waiting, "its own ring once more");
  const joined = next(waiting, { type: "joined", context: { kind: "direct", id: DM }, callId: CALL, now: 4 });
  assert.deepEqual([joined.phase, joined.phase === "active" && joined.waiting], ["active", other]);
  for (const [event, phase, ended] of [
    [{ type: "accept", key: C, now: 4 }, "joining", CALL],
    [{ type: "leave", now: 4 }, "ringing", CALL],
    [{ type: "ended", reason: "failed", now: 4 }, "ringing", CALL],
    [{ type: "decline", key: C, now: 4 }, "joining", C],
    [{ type: "ringTimeout", key: C, now: 4 }, "joining", C],
    [{ type: "ringEnded", key: C, reason: "answered", now: 4 }, "joining", C],
  ] as const) {
    const after = next(waiting, event);
    assert.deepEqual([after.phase, systemEffects(waiting, after).flatMap((e) => (e.kind === "reportEnded" ? [e.key] : []))], [phase, [ended]], event.type);
  }
});

// ---- the event stream ----

test("server-sent events: data lines as JSON, comments and junk dropped, chunks joined", () => {
  const got: Record<string, unknown>[] = [];
  const feed = parseSse((d) => got.push(d));
  feed('data: {"type":"ready"}\n\n: ping\n\ndata: {"type":"sig');
  feed('nal","kind":"ice"}\r\n\r\ndata: [1,2]\n\ndata: nope\n\n');
  assert.deepEqual(got, [{ type: "ready" }, { type: "signal", kind: "ice" }]);
  const cumulative: Record<string, unknown>[] = [];
  const whole = parseSse((d) => cumulative.push(d), { cumulative: true });
  whole('data: {"a":1}\n\n');
  whole('data: {"a":1}\n\ndata: {"b":2}\n\n');
  assert.deepEqual(cumulative, [{ a: 1 }, { b: 2 }]);
});

// ---- the network ----

test("only the call layer's paths; natively with the call token and the device token, never a cookie", async () => {
  assert.ok(allowedRequest("POST", "/api/calls/join"));
  assert.ok(allowedRequest("POST", "/api/calls/refresh"));
  assert.ok(allowedRequest("POST", "/api/calls/token"));
  assert.ok(allowedRequest("GET", `/api/calls/stream?call=${CALL}&client=${A}`));
  assert.ok(!allowedRequest("POST", "/api/calls/../admin"));
  assert.ok(!allowedRequest("GET", "/api/calls/join"));
  assert.ok(!allowedRequest("POST", "/api/pages"));
  assert.ok(!allowedRequest("POST", "/api/command"), "no chat through the call layer any more");
  assert.ok(!allowedRequest("GET", `/api/chat/channels?workspace=${A}`));
  const token = `fpc_${"a".repeat(40)}`;
  assert.ok(isCallToken(token));
  assert.ok(!isCallToken("fpc_short"));
  const calls: { url: string; init: { method: string; headers: Record<string, string>; body?: string } }[] = [];
  const network = nativeNetwork({
    origin: "https://f.example",
    credentials: () => ({ token, device: "fpd_device" }),
    fetch: async (url, init) => {
      calls.push({ url, init });
      return url.endsWith("/leave") ? { status: 409, ok: false, json: async () => ({ error: "Du bist nicht mehr im Anruf.", code: "x" }) } : { status: 200, ok: true, json: async () => ({ ok: true }) };
    },
    streamText: () => () => {},
  });
  assert.deepEqual(await network.post("/api/calls/join", { kind: "direct", id: DM }), { ok: true });
  assert.equal(calls[0].url, "https://f.example/api/calls/join");
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${token}`);
  assert.equal(calls[0].init.headers["Flowplan-Device"], "Bearer fpd_device");
  assert.equal(calls[0].init.headers.Cookie, undefined, "never the web view's session");
  await assert.rejects(network.post("/api/calls/leave", {}), (e: CallHttpError) => e.status === 409 && e.message === "Du bist nicht mehr im Anruf." && (e.body as { code?: string }).code === "x");
  await assert.rejects(network.get("/api/bootstrap"), (e: CallHttpError) => e.status === 400, "a call token opens nothing but /api/calls/*");
  await assert.rejects(network.post("/api/pages", {}), (e: CallHttpError) => e.status === 400);
  assert.equal(calls.length, 2, "refused paths never leave the phone");
  const signedOut = nativeNetwork({ origin: "https://f.example", credentials: () => null, fetch: async () => ({ status: 200, ok: true, json: async () => ({}) }), streamText: () => () => {} });
  await assert.rejects(signedOut.post("/api/calls/join", {}), (e: CallHttpError) => e.status === 401);
});

test("an event stream in which not even a ping arrives any more is given up; one that pings goes on", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const open: { text: (text: string) => void; end: (ok: boolean, status?: number) => void; stopped: boolean }[] = [];
  const network = nativeNetwork({
    origin: "https://f.example",
    credentials: () => ({ token: `fpc_${"a".repeat(40)}`, device: "fpd_device" }),
    fetch: async () => ({ status: 200, ok: true, json: async () => ({}) }),
    streamText: (_url, _headers, text, end) => {
      const entry = { text, end, stopped: false };
      open.push(entry);
      return () => void (entry.stopped = true);
    },
  });
  const heard: unknown[] = [];
  const stream = async () => {
    heard.length = 0;
    const close = network.stream(`/api/calls/stream?call=${CALL}&client=${A}`, { message: (data) => heard.push(data.type), closed: (reason, status) => heard.push([reason, status]) });
    await tick();
    return { close, entry: open.at(-1)! };
  };
  const dead = await stream();
  dead.entry.text('data: {"type":"ready"}\n\n');
  for (let i = 0; i < 8; i++) {
    t.mock.timers.tick(15_000);
    dead.entry.text(": ping\n\n");
  }
  t.mock.timers.tick(SILENT_MS - 1);
  assert.deepEqual([heard, dead.entry.stopped], [["ready"], false]);
  t.mock.timers.tick(1);
  assert.deepEqual([heard, dead.entry.stopped], [["ready", ["error", undefined]], true]);
  // What comes after that belongs to nobody.
  dead.entry.text('data: {"type":"ended"}\n\n');
  dead.entry.end(false, 0);
  assert.equal(heard.length, 2);
  // One that never answered at all; a refusal with its status; one closed here says nothing.
  await stream();
  t.mock.timers.tick(SILENT_MS);
  assert.deepEqual(heard, [["error", undefined]]);
  (await stream()).entry.end(false, 409);
  assert.deepEqual(heard, [["error", 409]]);
  const mine = await stream();
  mine.close();
  t.mock.timers.tick(SILENT_MS);
  assert.deepEqual([heard, mine.entry.stopped], [[], true]);
});

test("the page proxy: answers by id with the window's token, timeouts, streams, a page that went away", async () => {
  const scripts: string[] = [];
  const timers: (() => void)[] = [];
  const proxy = new PageProxy("tok", (script) => (scripts.push(script), true), { set: (fn) => (timers.push(fn), timers.length), clear: () => {} });
  assert.match(proxyScript("tok"), /window\.top !== window/, "only the top frame");
  assert.ok(!requestScript("t", 1, "POST", "/api/calls/join", { x: "</script>" }).includes("</script>"));
  const joined = proxy.request("POST", "/api/calls/join", { kind: "direct", id: DM });
  assert.match(scripts[0], /__fpCalls\.req\("tok", 1, "POST", "\/api\/calls\/join"/);
  assert.equal(proxy.deliver({ type: "callProxy", token: "other", id: 1, status: 200, body: {} }), false, "another token is ignored");
  assert.ok(proxy.deliver({ type: "callProxy", token: "tok", id: 1, status: 200, body: { ok: 1 } }));
  assert.deepEqual(await joined, { ok: 1 });
  const refused = proxy.request("POST", "/api/calls/leave", {});
  proxy.deliver({ type: "callProxy", token: "tok", id: 2, status: 403, body: { error: "Nur im Browser verfügbar." } });
  await assert.rejects(refused, (e: CallHttpError) => e.status === 403 && /Browser/.test(e.message));
  const slow = proxy.request("POST", "/api/calls/hand", {});
  timers.at(-1)!();
  await assert.rejects(slow, (e: CallHttpError) => e.message === "timeout");
  await assert.rejects(proxy.request("POST", "/api/admin/users", {}), (e: CallHttpError) => e.status === 400);
  const events: unknown[] = [];
  let closed = "";
  proxy.stream(`/api/calls/stream?call=${CALL}&client=${A}`, { message: (d) => events.push(d), closed: (r) => (closed = r) });
  const id = Number(/open\("tok", (\d+)/.exec(scripts.at(-1)!)?.[1]);
  proxy.deliver({ type: "callStream", token: "tok", id, event: "message", data: '{"type":"ready"}' });
  proxy.deliver({ type: "callStream", token: "tok", id, event: "message", data: "not json" });
  assert.deepEqual(events, [{ type: "ready" }]);
  const pending = proxy.request("POST", "/api/calls/media", {});
  proxy.reset();
  assert.equal(closed, "error");
  await assert.rejects(pending, (e: CallHttpError) => e.message === "pageGone");
  assert.equal(parseProxyMessage({ type: "callStream", token: "tok", id: 1.5, event: "closed" }, "tok"), null);
});

// ---- the session ----

type FakeTransport = CallTransport & { peers: TransportPeer[]; selfSpeaker: boolean; local: unknown; received: unknown[]; closed: boolean; restarted: number };
function fakeTransport(): FakeTransport {
  const t: FakeTransport = {
    kind: "mesh",
    streamIds: { camera: "cam1", screen: "scr1" },
    peers: [],
    selfSpeaker: false,
    local: null,
    received: [],
    closed: false,
    restarted: 0,
    setPeers(peers, speaker) {
      t.peers = peers;
      t.selfSpeaker = speaker;
    },
    async setLocal(tracks) {
      t.local = tracks;
    },
    setMode() {},
    receive(from, signal) {
      t.received.push({ from, ...signal });
    },
    remote: () => [],
    onChange: () => () => {},
    restartIce() {
      t.restarted++;
    },
    close() {
      t.closed = true;
    },
  };
  return t;
}
function fakeTrack(kind: string) {
  const track = { kind, stopped: false, stop: () => void (track.stopped = true), addEventListener() {} };
  return track as unknown as MediaStreamTrack & { stopped: boolean };
}
const state = (people: { id: string; speaker?: boolean }[]) => ({
  type: "state",
  call: { id: CALL, context: `direct:${DM}`, startedAt: 1, startedBy: A, people: people.map((p) => ({ id: p.id, name: p.id === A ? "Anna" : "Ben", speaker: p.speaker ?? true, hand: null, media: { mic: false, cam: false, screen: false }, joinedAt: 1 })) },
});

function fakeNetwork() {
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  const streams: { path: string; handlers: StreamHandlers; closed: boolean }[] = [];
  const network: CallNetwork = {
    kind: "native",
    async post(path, body) {
      posts.push({ path, body });
      if (path === "/api/calls/join")
        return { right: "speak", call: state([{ id: A }, { id: B }]).call, me: { speaker: true, id: A, name: "Anna" }, ice: { iceServers: [{ urls: "stun:s.example" }], turn: false } };
      return { ok: true };
    },
    async get() {
      return {};
    },
    stream(path, handlers) {
      const entry = { path, handlers, closed: false };
      streams.push(entry);
      return () => void (entry.closed = true);
    },
  };
  return { network, posts, streams };
}

test("session: joins, listens before connecting, publishes media, ends with the server", async () => {
  const { network, posts, streams } = fakeNetwork();
  const transport = fakeTransport();
  const ends: string[] = [];
  const joinedIds: string[] = [];
  let uuid = 0;
  const deps: SessionDeps = {
    network,
    media: { microphone: async () => fakeTrack("audio"), camera: async () => fakeTrack("video"), screen: async () => Promise.reject(new Error("no screen")) },
    transport: (options) => {
      assert.equal(options.selfId, A);
      assert.deepEqual(options.iceServers, [{ urls: ["stun:s.example"] }]);
      return transport;
    },
    uuid: () => `0000000${++uuid}-0000-4000-8000-000000000000`,
    onJoined: (id) => joinedIds.push(id),
    onEnd: (reason) => ends.push(reason),
    micOnJoin: true,
  };
  const session = startCallSession({ kind: "direct", id: DM }, null, deps);
  await tick();
  assert.equal(posts[0].path, "/api/calls/join");
  assert.deepEqual(joinedIds, [CALL]);
  assert.equal(session.snapshot().self.id, A, "who joined, from the answer");
  assert.equal(streams.length, 1);
  assert.match(streams[0].path, new RegExp(`^/api/calls/stream\\?call=${CALL}&client=`));
  assert.equal(transport.peers.length, 0, "no connections before the stream listens");
  streams[0].handlers.message({ type: "ready" });
  await tick();
  await tick();
  assert.deepEqual(transport.peers.map((p) => p.id), [A, B]);
  assert.equal(transport.selfSpeaker, true);
  assert.equal(session.snapshot().mic, true, "an answered call starts with the microphone on");
  assert.deepEqual(posts.find((p) => p.path === "/api/calls/media")?.body.media, { mic: true, cam: false, screen: false, camStream: "cam1", screenStream: "scr1" });
  // Signalling goes to the transport.
  streams[0].handlers.message({ type: "signal", from: B, kind: "offer", sdp: "v=0" });
  assert.deepEqual(transport.received, [{ from: B, type: "signal", kind: "offer", sdp: "v=0" }]);
  // Camera on and off; raising the hand; a reaction that is not allowed.
  await session.setCam(true);
  assert.equal(session.snapshot().cam, true);
  await session.setCam(false);
  await session.setHand(true);
  assert.deepEqual(posts.at(-1), { path: "/api/calls/hand", body: { call: CALL, client: posts[0].body.client, up: true } });
  const before = posts.length;
  await session.react("💣");
  assert.equal(posts.length, before, "only the server's reactions");
  await session.react("👍");
  assert.equal(posts.at(-1)?.body.emoji, "👍");
  // A screen that cannot be shared leaves an error, not a crash.
  await session.setScreen(true);
  assert.equal(session.snapshot().error, "callError", "not the system's English words");
  // The call ends on the server.
  streams[0].handlers.message({ type: "ended" });
  assert.deepEqual(ends, ["remote"]);
  assert.ok(transport.closed);
  assert.equal(session.snapshot().status, "ended");
});

test("session: the stream drops and comes back (lost / back, new paths); losing the right to speak stops the microphone", async () => {
  const { network, streams, posts } = fakeNetwork();
  const transport = fakeTransport();
  const timers: { fn: () => void; ms: number }[] = [];
  const log: string[] = [];
  const mic = fakeTrack("audio");
  const session = startCallSession({ kind: "direct", id: DM }, { id: A, name: "Anna" }, {
    network,
    media: { microphone: async () => mic, camera: async () => fakeTrack("video"), screen: async () => fakeTrack("video") },
    transport: () => transport,
    uuid: () => C,
    setTimeout: (fn, ms) => (timers.push({ fn, ms }), timers.length),
    clearTimeout: () => {},
    onLost: () => log.push("lost"),
    onBack: () => log.push("back"),
  });
  await tick();
  streams[0].handlers.message({ type: "ready" });
  await tick();
  await session.setMic(true);
  assert.equal(session.snapshot().mic, true);
  streams[0].handlers.closed("error");
  assert.deepEqual(log, ["lost"]);
  assert.equal(session.snapshot().offline, true);
  const retry = timers.find((t) => t.ms === streamRetryMs(1));
  assert.ok(retry, "tries again after a second");
  retry.fn();
  assert.equal(streams.length, 2);
  streams[1].handlers.message({ type: "ready" });
  assert.deepEqual(log, ["lost", "back"]);
  assert.equal(transport.restarted, 1, "missed signalling: new paths");
  // Taken back: listening now – the microphone stops.
  streams[1].handlers.message(state([{ id: A, speaker: false }, { id: B }]));
  await tick();
  await tick();
  assert.equal(session.snapshot().speaker, false);
  assert.equal(session.snapshot().mic, false);
  assert.ok((mic as unknown as { stopped: boolean }).stopped);
  await session.setMic(true);
  assert.equal(session.snapshot().mic, false, "a listener cannot switch the microphone on");
  await session.leave();
  assert.equal(posts.at(-1)?.path, "/api/calls/leave");
  assert.ok(streams[1].closed);
  assert.equal(streamRetryMs(10), 15_000);
});

// A call that runs with the microphone on, its timers and clock in the test's hands.
async function runningCall(over: Partial<SessionDeps> = {}) {
  const { network, streams, posts } = fakeNetwork();
  const transport = fakeTransport();
  const timers: { fn: () => void; ms: number }[] = [];
  const clock = { now: 1_000_000 };
  const mic = fakeTrack("audio");
  const log: string[] = [];
  const session = startCallSession({ kind: "direct", id: DM }, null, {
    network,
    media: { microphone: async () => mic, camera: async () => fakeTrack("video"), screen: async () => fakeTrack("video") },
    transport: () => transport,
    uuid: () => C,
    now: () => clock.now,
    setTimeout: (fn, ms) => {
      const timer = { fn, ms };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (timer) => void timers.splice(timers.indexOf(timer as (typeof timers)[number]) >>> 0, 1),
    onLost: () => log.push("lost"),
    onBack: () => log.push("back"),
    onEnd: (reason, error) => log.push([reason, error].filter(Boolean).join(" ")),
    micOnJoin: true,
    ...over,
  });
  await tick();
  streams[0].handlers.message({ type: "ready" });
  await tick();
  await tick();
  posts.length = 0;
  // The next attempt at the stream, when its time has come.
  const retry = () => {
    const [timer] = timers.splice(0);
    clock.now += timer.ms;
    timer.fn();
  };
  return { session, streams, posts, transport, timers, clock, mic, log, retry };
}

test("session: a stream the instance refuses ends the call, with the microphone off; a proxy's answer or none does not", async () => {
  for (const [status, end] of [
    [409, "failed callLost"],
    [401, "remote"],
    [403, "remote"],
    [410, "remote"],
  ] as const) {
    const call = await runningCall();
    assert.equal(call.session.snapshot().mic, true);
    call.streams[0].handlers.closed("error");
    call.retry();
    call.streams[1].handlers.closed("error", status);
    assert.deepEqual([call.log, call.session.snapshot().status, call.mic.stopped, call.transport.closed], [["lost", end], "ended", true, true]);
    assert.deepEqual([call.timers.length, call.streams.length, call.posts.length], [0, 2, 0], "neither tried again nor joined anew");
  }
  for (const status of [undefined, 0, 404, 502, 503]) {
    const call = await runningCall();
    call.streams[0].handlers.closed("error", status);
    call.retry();
    call.streams[1].handlers.message({ type: "ready" });
    assert.deepEqual([call.log, call.mic.stopped], [["lost", "back"], false], String(status));
    await call.session.leave();
  }
});

test("session: a stream that stays away for a minute ends the call; one that comes back in time starts the minute anew", async () => {
  const call = await runningCall();
  call.streams[0].handlers.closed("error");
  const from = call.clock.now;
  while (call.clock.now - from < 45_000) {
    call.retry();
    call.streams.at(-1)!.handlers.closed("error");
  }
  assert.deepEqual(call.log, ["lost"]);
  call.retry();
  call.streams.at(-1)!.handlers.message({ type: "ready" });
  await tick();
  call.posts.length = 0;
  call.streams.at(-1)!.handlers.closed("ended", 200);
  assert.deepEqual(call.log, ["lost", "back", "lost"]);
  const again = call.clock.now;
  for (let i = 0; i < 20 && call.session.snapshot().status !== "ended"; i++) {
    call.retry();
    call.streams.at(-1)!.handlers.closed("error");
  }
  assert.deepEqual([call.log.at(-1), call.mic.stopped, call.timers.length], ["failed callLost", true, 0]);
  assert.ok(call.clock.now - again >= RECONNECT_MS && call.clock.now - again < RECONNECT_MS + 15_000);
  await tick();
  assert.deepEqual(call.posts.map((p) => p.path), ["/api/calls/leave"], "the instance hears it, if it can");
});

test("session: on another network the stream is opened anew at once, though the old one looks fine, and what was missed is made up for", async () => {
  const call = await runningCall();
  // Back in the front on the same network: the stream stays, new paths only.
  call.session.wake();
  assert.deepEqual([call.streams.length, call.transport.restarted], [1, 1]);
  call.session.wake(true);
  assert.deepEqual([call.streams.length, call.streams[0].closed, call.transport.restarted], [2, true, 1], "new paths only when their answers can be heard");
  call.streams[1].handlers.message({ type: "ready" });
  await tick();
  assert.deepEqual([call.transport.restarted, call.log], [2, []], "nothing was lost for the person");
  // Told this one's state, the instance sends everybody the call's.
  assert.deepEqual(call.posts.map((p) => [p.path, (p.body.media as { mic: boolean }).mic]), [["/api/calls/media", true]]);
  // While it waits to try again: at once instead.
  call.streams[1].handlers.closed("error");
  assert.equal(call.timers.length, 1);
  call.session.wake(true);
  assert.deepEqual([call.timers.length, call.streams.length], [0, 3]);
  await call.session.leave();
});

test("session: the network changes before the first stream listens: the join goes on with the next one", async () => {
  const { network, streams, posts } = fakeNetwork();
  const { session } = joinWith(network);
  await tick();
  session.wake(true);
  assert.deepEqual(streams.map((s) => s.closed), [true, false]);
  streams[1].handlers.message({ type: "ready" });
  await tick();
  await tick();
  assert.equal(session.snapshot().mic, true, "without waiting for the time limit");
  assert.ok(posts.some((p) => p.path === "/api/calls/media"));
  await session.leave();
});

test("session: the app comes to the front or the network changes before the first stream: the join opens it, once", async () => {
  const { network, streams } = fakeNetwork();
  const transport = fakeTransport();
  let made = (_: typeof transport) => {};
  const { session } = joinWith(network, { transport: () => new Promise<typeof transport>((resolve) => void (made = resolve)) });
  await tick();
  session.wake();
  session.wake(true);
  assert.equal(streams.length, 0);
  made(transport);
  await tick();
  streams[0].handlers.message({ type: "ready" });
  await tick();
  await tick();
  assert.deepEqual([streams.length, transport.restarted, session.snapshot().mic], [1, 0, true]);
  await session.leave();
});

test("session: a join without any answer is sent once more, as the same device; a refused one is not", async () => {
  for (const [error, joins, ends] of [
    [new Error("Aborted"), 2, []],
    [new CallHttpError(0, "timeout"), 2, []],
    [new CallHttpError(403, "No."), 1, [["failed", "No."]]],
  ] as const) {
    const { network, posts } = fakeNetwork();
    let failed = false;
    const post: CallNetwork["post"] = async (path, body) => {
      const answer = await network.post(path, body);
      if (path === "/api/calls/join" && !failed) {
        failed = true;
        throw error;
      }
      return answer;
    };
    const call = joinWith({ ...network, post });
    await tick();
    await tick();
    const sent = posts.filter((p) => p.path === "/api/calls/join").map((p) => p.body.client);
    assert.deepEqual([sent, call.ends], [Array(joins).fill(C), ends]);
    await call.session.leave();
  }
  // Never answered: twice, then it failed.
  const { network } = fakeNetwork();
  let tried = 0;
  const { ends } = joinWith({ ...network, post: async () => (tried++, Promise.reject(new Error("Network request failed"))) });
  await tick();
  assert.deepEqual([tried, ends], [2, [["failed", "callError"]]]);
});

test("session: a failed join ends it with the reason", async () => {
  const ends: [string, string | null][] = [];
  startCallSession({ kind: "page", id: A }, null, {
    network: {
      kind: "page",
      post: async () => Promise.reject(new CallHttpError(403, "Einen Anruf starten kann, wer hier kommentieren darf.")),
      get: async () => ({}),
      stream: () => () => {},
    },
    media: { microphone: async () => fakeTrack("audio"), camera: async () => fakeTrack("video"), screen: async () => fakeTrack("video") },
    transport: () => fakeTransport(),
    uuid: () => C,
    onEnd: (reason, error) => ends.push([reason, error]),
  });
  await tick();
  assert.deepEqual(ends, [["failed", "Einen Anruf starten kann, wer hier kommentieren darf."]]);
});

// ---- the mesh ----

type FakePc = RTCPeerConnection & { sent: string[]; candidates: unknown[]; closed: boolean; gather(): void; transceivers: { kind: string; direction: string; track: unknown }[] };
function fakePeerConnection(): FakePc {
  let local: RTCSessionDescriptionInit | null = null;
  let remote: RTCSessionDescriptionInit | null = null;
  const pc = {
    sent: [] as string[],
    candidates: [] as unknown[],
    closed: false,
    transceivers: [] as { kind: string; direction: string; track: unknown }[],
    signalingState: "stable",
    connectionState: "new",
    get localDescription() {
      return local;
    },
    get remoteDescription() {
      return remote;
    },
    async setLocalDescription(d?: RTCSessionDescriptionInit) {
      if (d?.type === "rollback") {
        local = null;
        pc.signalingState = "stable";
        return;
      }
      local = remote?.type === "offer" ? { type: "answer", sdp: "answer-sdp" } : { type: "offer", sdp: "offer-sdp" };
      pc.signalingState = local.type === "offer" ? "have-local-offer" : "stable";
    },
    async setRemoteDescription(d: RTCSessionDescriptionInit) {
      remote = d;
      pc.signalingState = d.type === "offer" ? "have-remote-offer" : "stable";
    },
    async addIceCandidate(c: unknown) {
      pc.candidates.push(c);
    },
    addTransceiver(kind: string, init: { direction: string }) {
      const t = { kind, direction: init.direction, track: null as unknown, sender: { track: null as unknown, async replaceTrack(track: unknown) { t.track = track; t.sender.track = track; }, getParameters: () => ({ encodings: [{}] }), setParameters: async () => {} } };
      pc.transceivers.push(t);
      return t;
    },
    restartIce() {
      pc.onnegotiationneeded?.();
    },
    // As in WebRTC: the description's text grows with the candidates.
    gather() {
      if (local) local = { ...local, sdp: `${local.sdp} candidate` };
    },
    close() {
      pc.closed = true;
    },
    onnegotiationneeded: null as null | (() => void),
    onicecandidate: null,
    ontrack: null,
    onconnectionstatechange: null,
  };
  return pc as unknown as FakePc;
}
let streamId = 0;
const fakeStream = () => ({ id: `s${++streamId}`, addTrack() {} }) as unknown as MediaStream;

test("mesh: a speaker gets three send slots per peer, answers offers, queues early candidates, drops who left", async () => {
  const pcs: FakePc[] = [];
  const sent: unknown[] = [];
  const mesh = meshTransport({ selfId: A, iceServers: [], send: (s) => sent.push(s), connection: () => (pcs.push(fakePeerConnection()), pcs.at(-1)!), stream: fakeStream, setTimeout: () => 0, clearTimeout: () => {} });
  mesh.setPeers([{ id: A, speaker: true }, { id: B, speaker: true }], true);
  assert.equal(pcs.length, 1, "never a connection to oneself");
  assert.deepEqual(pcs[0].transceivers.map((t) => `${t.kind}:${t.direction}`), ["audio:sendonly", "video:sendonly", "video:sendonly"]);
  // A candidate before the offer waits; the offer is answered.
  mesh.receive(B, { kind: "ice", candidate: { candidate: "candidate:1" } });
  mesh.receive(B, { kind: "offer", sdp: "remote-offer" });
  await tick();
  await tick();
  assert.deepEqual(pcs[0].candidates, [{ candidate: "candidate:1" }]);
  assert.deepEqual(sent.at(-1), { kind: "answer", to: B, sdp: "answer-sdp" });
  // Tracks are swapped in, not renegotiated.
  const mic = fakeTrack("audio");
  await mesh.setLocal({ audio: mic, camera: null, screen: null });
  assert.equal(pcs[0].transceivers[0].track, mic);
  // Taken back: the slots go inactive.
  mesh.setPeers([{ id: B, speaker: true }], false);
  assert.ok(pcs[0].transceivers.every((t) => t.direction === "inactive"));
  // Left.
  mesh.setPeers([], false);
  assert.ok(pcs[0].closed);
  mesh.receive(C, { kind: "bye" });
  mesh.close();
});

test("mesh: on a collision the impolite side ignores the other's offer", async () => {
  const pcs: FakePc[] = [];
  const sent: unknown[] = [];
  // A < B: A is impolite towards B.
  const mesh = meshTransport({ selfId: A, iceServers: [], send: (s) => sent.push(s), connection: () => (pcs.push(fakePeerConnection()), pcs.at(-1)!), stream: fakeStream, setTimeout: () => 0, clearTimeout: () => {} });
  mesh.setPeers([{ id: B, speaker: true }], true);
  await pcs[0].onnegotiationneeded?.call(pcs[0], new Event("negotiationneeded"));
  assert.deepEqual(sent.at(-1), { kind: "offer", to: B, sdp: "offer-sdp" });
  mesh.receive(B, { kind: "offer", sdp: "their-offer" });
  await tick();
  assert.equal(pcs[0].remoteDescription, null, "ignored: its own offer stands");
  mesh.close();
  assert.deepEqual(sent.at(-1), { kind: "bye", to: B });
});

// Who joins is announced before their event stream stands: an offer sent
// until then is lost, and both sides would wait for each other (flowplan#1626).
test("mesh: a lost offer is sent again, also once candidates were found, then made anew", async () => {
  const pcs: FakePc[] = [];
  const sent: { kind: string; sdp?: string }[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const mesh = meshTransport({ selfId: A, iceServers: [], send: (s) => sent.push(s as { kind: string }), connection: () => (pcs.push(fakePeerConnection()), pcs.at(-1)!), stream: fakeStream, setTimeout: (fn, ms) => timers.push({ fn, ms }), clearTimeout: () => {} });
  const offers = () => sent.filter((s) => s.kind === "offer").map((s) => s.sdp);
  const next = async () => {
    const t = timers.shift()!;
    assert.equal(t.ms, OFFER_RESEND_MS);
    t.fn();
    await tick();
  };
  mesh.setPeers([{ id: B, speaker: true }], true);
  await pcs[0].onnegotiationneeded?.call(pcs[0], new Event("negotiationneeded"));
  pcs[0].gather();
  await next();
  assert.deepEqual(offers(), ["offer-sdp", "offer-sdp candidate"], "the same offer again");
  await next();
  await next();
  await next();
  assert.equal(offers().at(-1), "offer-sdp", "taken back and made anew");
  assert.equal(pcs[0].signalingState, "have-local-offer");
  // Answered: nothing more is sent, and a second answer does no harm.
  mesh.receive(B, { kind: "answer", sdp: "answer 1" });
  mesh.receive(B, { kind: "answer", sdp: "answer 2" });
  await tick();
  assert.equal(pcs[0].remoteDescription?.sdp, "answer 1");
  const count = offers().length;
  await next();
  assert.equal(offers().length, count);
  assert.equal(timers.length, 0);
  mesh.close();
});

// ---- audio routes ----

test("audio routes: a headset wins, video on the loudspeaker, voice at the ear", () => {
  assert.deepEqual(parseOutputs(["speaker", "earpiece", "bluetooth", "hdmi"]), ["bluetooth", "earpiece", "speaker"]);
  assert.equal(startRoute(["earpiece", "speaker", "bluetooth"], false), "bluetooth");
  assert.equal(startRoute(["earpiece", "speaker", "headset"], true), "headset");
  assert.equal(startRoute(["earpiece", "speaker"], true), "speaker");
  assert.equal(startRoute(["earpiece", "speaker"], false), "earpiece");
  assert.equal(startRoute(["speaker"], false), "speaker", "a tablet has no earpiece");
  assert.equal(routeAfterChange("bluetooth", ["earpiece", "speaker"], false), "earpiece");
  assert.equal(routeAfterChange("speaker", ["earpiece", "speaker"], false), "speaker");
  assert.deepEqual(routeMenu(["speaker", "earpiece"]), ["earpiece", "speaker"]);
});

// ---- flowplan#955 follow-ups: tickets, the end of a ring, token refresh, elsewhere, LiveKit ----

test("a ring's ticket and the end of a ring", () => {
  const ticket = `fpa_${"b".repeat(40)}`;
  const ring = parseRing({ type: "call", call: CALL, context: `direct:${DM}`, by: "Ben", ticket }, 1000);
  assert.equal(ring?.ticket, ticket);
  assert.equal(parseRing({ type: "call", call: CALL, context: `direct:${DM}`, ticket: "fpa_nope" }, 1000)?.ticket, null);
  assert.ok(isTicket(ticket));
  assert.deepEqual(parseRingEnd({ type: "call_end", call: CALL.toUpperCase(), reason: "answered" }), { call: CALL, reason: "answered" });
  assert.deepEqual(parseRingEnd({ type: "call_end", call: CALL, reason: "weird" }), { call: CALL, reason: "ended" });
  assert.equal(parseRingEnd({ type: "call", call: CALL }), null);
  assert.equal(parseRingEnd({ type: "call_end", call: "x" }), null);
});

test("machine: a ring ended elsewhere stops ringing; a call answered here goes on", () => {
  const ring = parseRing({ type: "call", call: CALL, context: `direct:${DM}`, by: "Ben" }, 1000)!;
  const ringing = next(idle, { type: "ring", ring, now: 1000 });
  const answeredElsewhere = next(ringing, { type: "ringEnded", key: CALL, reason: "answered", now: 1100 });
  assert.equal(answeredElsewhere.phase, "ended");
  assert.equal(answeredElsewhere.phase === "ended" && answeredElsewhere.reason, "replaced");
  assert.deepEqual(systemEffects(ringing, answeredElsewhere).find((e) => e.kind === "reportEnded"), { kind: "reportEnded", key: CALL, reason: "answeredElsewhere" });
  const cancelled = next(ringing, { type: "ringEnded", key: CALL, reason: "cancelled", now: 1100 });
  assert.equal(cancelled.phase === "ended" && cancelled.reason, "remote");
  assert.equal(next(ringing, { type: "ringEnded", key: "other", reason: "ended", now: 1100 }), ringing);
  const joining = next(ringing, { type: "accept", now: 1050 });
  assert.equal(next(joining, { type: "ringEnded", key: CALL, reason: "answered", now: 1100 }), joining, "the phone that answered keeps its call");
});

test("session: refreshes the call token while in the call; joins with device ask, then add, then transfer", async () => {
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  const timers: (() => void)[] = [];
  let joins = 0;
  const network: CallNetwork = {
    kind: "native",
    async post(path, body) {
      posts.push({ path, body });
      if (path === "/api/calls/join") {
        joins++;
        if (joins === 1) throw new CallHttpError(409, "elsewhere", { error: "Du bist schon im Anruf.", code: "already_in_call", options: ["add", "transfer", "BAD!"], devices: 3 });
        if (joins === 2) throw new CallHttpError(409, "too many", { error: "Du bist schon mit 3 Geräten in diesem Anruf.", code: "too_many_devices", options: ["transfer"], devices: 3 });
        return { right: "speak", call: state([{ id: A }]).call, me: { speaker: true, id: A, name: "Anna" }, ice: { iceServers: [], turn: false } };
      }
      if (path === "/api/calls/refresh") return { expiresAt: 1 };
      return { ok: true };
    },
    async get() {
      return {};
    },
    stream(_path, handlers) {
      setImmediate(() => handlers.message({ type: "ready" }));
      return () => {};
    },
  };
  const asked: [string[], string][] = [];
  const refreshed: unknown[] = [];
  startCallSession({ kind: "direct", id: DM }, null, {
    network,
    media: { microphone: async () => fakeTrack("audio"), camera: async () => fakeTrack("video"), screen: async () => fakeTrack("video") },
    transport: () => fakeTransport(),
    uuid: () => C,
    setTimeout: (fn, ms) => {
      if (ms === 1234) timers.push(fn);
      return 0;
    },
    clearTimeout: () => {},
    refreshEveryMs: 1234,
    onRefreshed: (answer) => refreshed.push(answer),
    askDevice: true,
    alreadyInCall: async (options, code) => {
      asked.push([options, code]);
      return options.includes("add") ? "add" : "transfer";
    },
  });
  for (let i = 0; i < 8; i++) await tick();
  assert.deepEqual(asked, [
    [["add", "transfer"], "already_in_call"],
    [["transfer"], "too_many_devices"],
  ]);
  const joinBodies = posts.filter((p) => p.path === "/api/calls/join").map((p) => p.body.device);
  assert.deepEqual(joinBodies, ["ask", "add", "transfer"]);
  assert.ok(posts.every((p) => !("mode" in p.body)));
  assert.equal(timers.length, 1);
  timers[0]();
  for (let i = 0; i < 3; i++) await tick();
  const refresh = posts.find((p) => p.path === "/api/calls/refresh");
  assert.deepEqual(refresh?.body, { call: state([{ id: A }]).call.id, client: C });
  assert.deepEqual(refreshed, [{ expiresAt: 1 }]);
  assert.equal(timers.length, 2, "and again later");
  assert.equal(alreadyInCallOptions(new CallHttpError(409, "x", { error: "full" })), null);
  assert.equal(alreadyInCallOptions(new CallHttpError(403, "x", { code: "already_in_call" })), null);
});

test("session: without askDevice (an answered ring) the join sends no device – the instance transfers", async () => {
  const bodies: Record<string, unknown>[] = [];
  startCallSession({ kind: "direct", id: DM }, null, {
    network: {
      kind: "native",
      async post(path, body) {
        if (path === "/api/calls/join") bodies.push(body);
        return path === "/api/calls/join" ? { right: "speak", call: state([{ id: A }]).call, me: { speaker: true, id: A, name: "Anna" }, ice: { iceServers: [], turn: false } } : { ok: true };
      },
      get: async () => ({}),
      stream: () => () => {},
    },
    media: { microphone: async () => fakeTrack("audio"), camera: async () => fakeTrack("video"), screen: async () => fakeTrack("video") },
    transport: () => fakeTransport(),
    uuid: () => C,
  });
  await tick();
  assert.equal(bodies.length, 1);
  assert.equal("device" in bodies[0], false);
});

function fakeRoom() {
  const handlers = new Map<string, ((...args: unknown[]) => void)[]>();
  const publishes: string[] = [];
  const pub = (source: string, track: unknown): LkPublication => ({ kind: source === "microphone" ? "audio" : "video", source, isSubscribed: false, isMuted: false, track: { mediaStreamTrack: track as MediaStreamTrack }, setSubscribed(on) { this.isSubscribed = on; } });
  const remote: LkParticipant = {
    identity: `${B}:client-1`,
    trackPublications: new Map([["m", pub("microphone", { id: "mic" })], ["s", pub("screen_share", { id: "screen" })]]),
    getTrackPublication(source) {
      return [...this.trackPublications.values()].find((p) => p.source === source);
    },
  };
  const room: LkRoom & { fire(event: string): void; publishes: string[]; connects: string[] } = {
    state: "disconnected",
    remoteParticipants: new Map(),
    publishes,
    connects: [],
    localParticipant: {
      async publishTrack(_track, options) {
        publishes.push(`+${options.source}`);
      },
      async unpublishTrack() {
        publishes.push("-");
      },
    },
    on(event, listener) {
      handlers.set(event, [...(handlers.get(event) ?? []), listener]);
      return room;
    },
    async connect(url, token) {
      room.connects.push(`${url} ${token}`);
      room.state = "connected";
      room.remoteParticipants.set(B, remote);
    },
    async disconnect() {
      room.state = "disconnected";
    },
    fire(event) {
      for (const h of handlers.get(event) ?? []) h();
    },
  };
  return room;
}

test("LiveKit transport: the join's access, publishes the sources while speaking, receives the screen, reconnects with a fresh token", async () => {
  assert.deepEqual(liveKitAccess({ media: { kind: "livekit", url: "wss://lk.example", token: "t1" } }), { url: "wss://lk.example", token: "t1" });
  assert.equal(liveKitAccess({ media: { kind: "mesh" } }), null);
  assert.equal(liveKitAccess({ media: { kind: "livekit", url: "javascript:x", token: "t" } }), null);
  assert.equal(identityUser(`${B}:c`), B);
  const room = fakeRoom();
  const transport = await livekitTransport(
    { url: "wss://lk.example", token: "t1" },
    { room: () => room, stream: (track) => ({ id: `stream-${(track as unknown as { id: string }).id}` }) as unknown as MediaStream, freshAccess: async () => ({ url: "wss://lk.example", token: "t2" }) },
  );
  assert.equal(transport.kind, "livekit");
  const screen = fakeTrack("video");
  await transport.setLocal({ audio: fakeTrack("audio"), camera: null, screen });
  assert.deepEqual(room.publishes, [], "a listener publishes nothing");
  transport.setPeers([], true);
  await tick();
  await tick();
  assert.deepEqual(room.publishes.sort(), ["+microphone", "+screen_share"]);
  const [remote] = transport.remote();
  assert.equal(remote.userId, B);
  assert.equal((remote.screen as unknown as { id: string }).id, "stream-screen");
  assert.equal(remote.camera, null);
  room.state = "disconnected";
  room.fire("disconnected");
  for (let i = 0; i < 5; i++) await tick();
  assert.deepEqual(room.connects, ["wss://lk.example t1", "wss://lk.example t2"]);
  transport.close();
});

test("iOS screen sharing: the broadcast extension's target, plist keys and signing", async () => {
  const { readFileSync } = await import("node:fs");
  const plugin = (await import("../plugins/with-broadcast.js")) as unknown as { default?: unknown; TARGET: string; infoPlist: (group: string) => string; withAppKeys: (p: Record<string, unknown>, o: { appGroup: string; bundleIdentifier: string }) => Record<string, unknown> };
  const mod = (plugin.default ?? plugin) as typeof plugin;
  assert.equal(mod.TARGET, "FlowplanBroadcast");
  const info = mod.infoPlist("group.app.flowplan.mobile");
  assert.match(info, /com\.apple\.broadcast-services-upload/);
  assert.match(info, /RPBroadcastProcessModeSampleBuffer/);
  assert.match(info, /SampleHandler/);
  assert.deepEqual(mod.withAppKeys({ A: 1 }, { appGroup: "group.x", bundleIdentifier: "x.broadcast" }), { A: 1, RTCAppGroupIdentifier: "group.x", RTCScreenSharingExtension: "x.broadcast" });
  const fastfile = readFileSync(new URL("../fastlane/Fastfile", import.meta.url), "utf8");
  assert.match(fastfile, /target: "FlowplanBroadcast", bundle_id: BROADCAST_ID/);
  assert.match(fastfile, /"FlowplanBroadcast" => \[BROADCAST_ID, "IOS_BROADCAST_PROVISIONING_PROFILE"/);
  const handler = readFileSync(new URL("../plugins/broadcast/SampleHandler.swift", import.meta.url), "utf8");
  assert.match(handler, /rtc_SSFD/);
});

// ---- who is shown large, and the small window (flowplan#2010) ----

const person = (id: string, media: Partial<{ mic: boolean; cam: boolean; screen: boolean }> = {}) => ({ id, name: id.slice(0, 2), speaker: true, hand: null, joinedAt: 0, media: { mic: true, cam: false, screen: false, ...media } });
const callOf = (...people: ReturnType<typeof person>[]) => ({ id: CALL, context: `direct:${DM}`, startedAt: 0, startedBy: null, people });
const remoteOf = (userId: string, media: { camera?: unknown; screen?: unknown } = {}) => ({ userId, audio: null, camera: (media.camera ?? null) as MediaStream | null, screen: (media.screen ?? null) as MediaStream | null, state: "connected" as const });

test("stage: a shared screen first, then who speaks, then the first of the others, also without a picture", () => {
  assert.equal(stageOf(null, A, [], null), null);
  assert.equal(stageOf(callOf(person(A)), A, [], null), null, "alone");
  const call = callOf(person(A), person(B, { cam: true }), person(C));
  const remote = [remoteOf(B, { camera: "b" }), remoteOf(C)];
  assert.deepEqual([stageOf(call, A, remote, null)?.person.id, stageOf(call, A, remote, null)?.media], [B, "b"]);
  assert.deepEqual([stageOf(call, A, remote, C)?.person.id, stageOf(call, A, remote, C)?.media], [C, null]);
  assert.equal(stageOf(call, A, remote, "gone")?.person.id, B);
  const sharing = callOf(person(A), person(B), person(C, { screen: true }));
  const shown = stageOf(sharing, A, [remoteOf(B), remoteOf(C, { screen: "s" })], B);
  assert.deepEqual([shown?.person.id, shown?.media, shown?.screen], [C, "s", true]);
});

test("a call with pictures: anyone's camera or screen, never in audio-only mode", () => {
  const off = { cam: false, screen: false };
  assert.equal(showsVideo(callOf(person(A), person(B)), off, "full"), false);
  assert.equal(showsVideo(callOf(person(A), person(B, { cam: true })), off, "full"), true);
  assert.equal(showsVideo(callOf(person(A), person(B)), { cam: true, screen: false }, "reduced"), true);
  assert.equal(showsVideo(callOf(person(A), person(B, { cam: true })), off, "audio"), false);
});

test("session: the picture follows whoever speaks for a moment, not a cough", async () => {
  const { network } = fakeNetwork();
  let loud: string[] = [];
  let changed = () => {};
  const transport: CallTransport = { ...fakeTransport(), speaking: () => loud, onChange: (listener) => ((changed = listener), () => {}) };
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let n = 0;
  const session = startCallSession({ kind: "direct", id: DM }, null, {
    network,
    media: { microphone: async () => fakeTrack("audio"), camera: async () => fakeTrack("video"), screen: async () => fakeTrack("video") },
    transport: () => transport,
    uuid: () => "00000001-0000-4000-8000-000000000000",
    setTimeout: (fn, ms) => (timers.set(++n, { fn, ms }), n),
    clearTimeout: (t) => void timers.delete(t as number),
  });
  await tick();
  const speak = (...ids: string[]) => ((loud = ids), changed());
  const held = () => [...timers.values()].filter((t) => t.ms === SPEAKER_HOLD_MS);
  speak(B);
  assert.equal(held().length, 1);
  speak();
  assert.equal(held().length, 0, "too short");
  assert.equal(session.snapshot().speaking, null);
  speak(B);
  held()[0].fn();
  assert.equal(session.snapshot().speaking, B);
  speak();
  assert.equal(session.snapshot().speaking, B, "stays while nobody speaks");
  await session.leave();
});

test("mesh: who speaks comes from the connections' sound levels, only with several others", async () => {
  const pcs: FakePc[] = [];
  const level = new Map<number, number>();
  const timers: { fn: () => void; ms: number }[] = [];
  const connection = () => {
    const pc = fakePeerConnection();
    const at = pcs.push(pc) - 1;
    (pc as unknown as { getStats: unknown }).getStats = async () => new Map([["a", { type: "inbound-rtp", kind: "audio", audioLevel: level.get(at) ?? 0 }]]);
    return pc;
  };
  const mesh = meshTransport({ selfId: A, iceServers: [], send: () => {}, connection, stream: fakeStream, setTimeout: (fn, ms) => timers.push({ fn, ms }), clearTimeout: () => {} });
  let changes = 0;
  mesh.onChange(() => changes++);
  mesh.setPeers([{ id: B, speaker: true }], true);
  assert.equal(timers.filter((t) => t.ms === LEVEL_EVERY_MS).length, 0, "one other person: nothing to choose");
  mesh.setPeers([{ id: B, speaker: true }, { id: C, speaker: true }], true);
  changes = 0;
  level.set(0, 0.01);
  level.set(1, 0.3);
  timers.find((t) => t.ms === LEVEL_EVERY_MS)!.fn();
  await tick();
  await tick();
  assert.deepEqual(mesh.speaking?.(), [C]);
  assert.equal(changes, 1);
  mesh.close();
});

test("LiveKit transport: who speaks, without oneself", async () => {
  const room = fakeRoom();
  const transport = await livekitTransport({ url: "wss://lk.example", token: "t" }, { room: () => room, stream: () => ({}) as MediaStream });
  room.remoteParticipants.set(`${C}:client`, { ...room.remoteParticipants.get(B)!, identity: `${C}:client` });
  room.activeSpeakers = [{ identity: `${A}:me` }, { identity: `${C}:client` }];
  let changes = 0;
  transport.onChange(() => changes++);
  room.fire("activeSpeakersChanged");
  assert.equal(changes, 1);
  assert.deepEqual(transport.speaking?.(), [C]);
  transport.close();
});

// ---- what a failure says ----

test("a failure says what the instance answered, or a text of the app; saying no to the system says nothing", () => {
  assert.equal(told(new CallHttpError(403, "Only people who can comment here may start a call.")), "Only people who can comment here may start a call.");
  assert.equal(told(new Error("micDenied")), "micDenied");
  assert.equal(told(new CallHttpError(401, "signedOut")), "signedOut");
  // Android: the question about sharing the screen, answered with no.
  assert.equal(told(new Error("NotAllowedError")), null);
  for (const technical of [new CallHttpError(502, "HTTP 502"), new CallHttpError(0, "Network request failed"), new Error("Failed to set remote offer sdp"), new Error(""), undefined, "x"]) assert.equal(told(technical), "callError");
});

const joinWith = (network: CallNetwork, over: Partial<SessionDeps> = {}) => {
  const ends: [string, string | null][] = [];
  const session = startCallSession({ kind: "direct", id: DM }, null, {
    network,
    media: { microphone: async () => fakeTrack("audio"), camera: async () => fakeTrack("video"), screen: async () => fakeTrack("video") },
    transport: () => fakeTransport(),
    uuid: () => C,
    onEnd: (reason, error) => ends.push([reason, error]),
    micOnJoin: true,
    ...over,
  });
  return { session, ends };
};

test("session: an answered call goes on, muted, when the microphone may not be used; the next tap that works takes the message away", async () => {
  const { network, posts, streams } = fakeNetwork();
  let allowed = false;
  const { session, ends } = joinWith(network, {
    media: { microphone: async () => (allowed ? fakeTrack("audio") : Promise.reject(new Error("micDenied"))), camera: async () => fakeTrack("video"), screen: async () => fakeTrack("video") },
  });
  await tick();
  streams[0].handlers.message({ type: "ready" });
  await tick();
  await tick();
  assert.deepEqual([session.snapshot().status, session.snapshot().mic, session.snapshot().error], ["joined", false, "micDenied"]);
  assert.equal(posts.some((p) => p.path === "/api/calls/media"), false, "nobody sees a microphone that is not there");
  allowed = true;
  await session.setMic(true);
  assert.deepEqual([session.snapshot().mic, session.snapshot().error], [true, null]);
  assert.deepEqual(ends, []);
});

test("session: a microphone or camera allowed only after the call, or after the right to speak is gone, goes off again", async () => {
  for (const over of [{ type: "ended" }, state([{ id: A, speaker: false }, { id: B }])]) {
    const { network, posts, streams } = fakeNetwork();
    const asked: ((track: MediaStreamTrack) => void)[] = [];
    const ask = () => new Promise<MediaStreamTrack>((resolve) => void asked.push(resolve));
    const { session } = joinWith(network, { media: { microphone: ask, camera: ask, screen: ask } });
    await tick();
    streams[0].handlers.message({ type: "ready" });
    await tick();
    const camera = session.setCam(true);
    assert.equal(asked.length, 2, "both questions are open");
    streams[0].handlers.message(over);
    await tick();
    const before = posts.length;
    const tracks = [fakeTrack("audio"), fakeTrack("video")];
    tracks.forEach((track, i) => asked[i](track));
    await camera;
    await tick();
    assert.deepEqual(tracks.map((track) => track.stopped), [true, true]);
    assert.deepEqual([session.snapshot().mic, session.snapshot().cam, posts.length], [false, false, before]);
  }
});

test("session: hung up while the instance still answers the join, or failed after it: the instance hears that this device left", async () => {
  const left = (posts: { path: string; body: Record<string, unknown> }[]) => posts.filter((p) => p.path === "/api/calls/leave").map((p) => p.body);
  {
    const { network, posts, streams } = fakeNetwork();
    let answer = () => {};
    const slow = { ...network, post: async (path: string, body: Record<string, unknown>) => (path === "/api/calls/join" && (await new Promise<void>((resolve) => void (answer = resolve))), network.post(path, body)) };
    const { session, ends } = joinWith(slow);
    await tick();
    await session.leave();
    assert.deepEqual([ends, left(posts)], [[["left", null]], []], "no call to leave yet");
    answer();
    await tick();
    assert.deepEqual([left(posts), streams.length], [[{ call: CALL, client: C }], 0]);
  }
  {
    // Joined, but the connections cannot be made (no WebRTC, no room).
    const { network, posts } = fakeNetwork();
    const { ends } = joinWith(network, { transport: () => Promise.reject(new Error("no room")) });
    await tick();
    assert.deepEqual([ends, left(posts)], [[["failed", "callError"]], [{ call: CALL, client: C }]]);
  }
  {
    // The microphone runs, only its announcement failed: no reason to throw anybody out.
    const { network, streams } = fakeNetwork();
    const { session, ends } = joinWith({ ...network, post: (path, body) => (path === "/api/calls/media" ? Promise.reject(new CallHttpError(502, "HTTP 502")) : network.post(path, body)) });
    await tick();
    streams[0].handlers.message({ type: "ready" });
    await tick();
    await tick();
    assert.deepEqual([ends, session.snapshot().status, session.snapshot().mic, session.snapshot().error], [[], "joined", true, "callError"]);
    await session.leave();
  }
});

test("session: staying on the other device is no failure", async () => {
  const { network } = fakeNetwork();
  const busy = Object.assign(new CallHttpError(409, "Already in this call."), { body: { code: "already_in_call", options: ["add", "transfer"] } });
  const { ends } = joinWith({ ...network, post: async () => Promise.reject(busy) }, { alreadyInCall: async () => null });
  await tick();
  assert.deepEqual(ends, [["left", null]]);
});

// The call screen (screens/Call.tsx) with a call that says how it is.
const snap: { state: unknown; view: unknown; outputs: string[]; output: null; minimized: boolean } = { state: idle, view: null, outputs: [], output: null, minimized: false };
let closedFailures = 0;
stubs["/native/calls"] = {
  broadcastAvailable: () => false,
  calls: { subscribe: () => () => {}, snapshot: () => snap, closeFailure: () => void closedFailures++, setMinimized: () => {}, decline: () => {}, currentSession: () => null, callsSeen: true },
  inPictureInPicture: () => false,
  screenShareSupported: () => false,
  setBroadcastPicker: () => {},
  startPip: () => {},
  streamUrl: () => null,
  useCalls: () => snap,
};
stubs["react-native-svg"] = { default: "Svg", Circle: "Circle", Line: "Line", Path: "Path", Rect: "Rect" };
Object.assign(stubs["react-native-safe-area-context"], { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) });

// The part of the call screen with this name, shown by itself.
const part = (screen: { elements: () => { type: unknown; props: Record<string, unknown> }[] }, name: string) => {
  const found = screen.elements().find((each) => (each.type as { name?: string }).name === name);
  assert.ok(found, name);
  return show(found.type, found.props);
};

test("a call that failed says why until it is closed, by its button or Android's back", async () => {
  const { CallScreen, useCallScreen } = load("../src/screens/Call.tsx") as { CallScreen: unknown; useCallScreen: () => boolean };
  const failed = (error: string) => {
    Object.assign(snap, { state: { phase: "ended", reason: "failed", error, context: null, key: "k", at: 1 }, view: null });
    assert.equal(useCallScreen(), true);
    return show(CallScreen, { open: true, onDismiss: () => {} });
  };
  phone.said = [];
  const refused = part(failed("Only people who can comment here may start a call."), "Failure");
  assert.deepEqual(refused.texts(), ["The call could not be joined.", "Only people who can comment here may start a call."]);
  assert.deepEqual(phone.said, ["The call could not be joined. Only people who can comment here may start a call."]);
  refused.button("Close")!.onPress();
  assert.equal(closedFailures, 1);
  assert.deepEqual(part(failed("signedOut"), "Failure").texts(), ["Sign in to Flowplan again to join calls."]);
  assert.deepEqual(part(failed("callLost"), "Failure").texts(), ["The connection to the call was lost."]);
  const technical = failed("callError");
  assert.deepEqual(part(technical, "Failure").texts(), ["The call could not be joined."]);
  (technical.find("Modal").onRequestClose as () => void)();
  assert.equal(closedFailures, 2);
  // Closed: until it has slid away it is not the call, with the error once more.
  const leaving = failed("callError");
  Object.assign(snap, { state: idle, view: { error: "callError" } });
  await leaving.give({ open: false });
  part(leaving, "Failure");
  assert.equal(leaving.elements().some((each) => (each.type as { name?: string }).name === "InCall"), false);
  // Nothing takes it away by itself.
  assert.match(readFileSync(join(import.meta.dirname, "..", "src/native/calls.ts"), "utf8"), /if \(nextState\.reason !== "failed"\) setTimeout\(/);
});

test("in the call: a refused microphone or camera is said in the app's words, with the way to the system settings", async () => {
  const { network } = fakeNetwork();
  const { session } = joinWith(network, { micOnJoin: false });
  await tick();
  const { CallScreen } = load("../src/screens/Call.tsx");
  const inCall = (error: string | null) => {
    Object.assign(snap, { state: { phase: "active", context: { kind: "direct", id: DM }, callId: CALL, from: "page", since: 1, key: "k", waiting: null }, view: { ...session.snapshot(), error } });
    return part(show(CallScreen, { open: true, onDismiss: () => {} }), "InCall");
  };
  for (const [error, text] of [
    ["micDenied", "Flowplan may not use the microphone. Allow it in the system settings."],
    ["cameraDenied", "Flowplan may not use the camera. Allow it in the system settings."],
  ]) {
    phone.said = [];
    const screen = inCall(error);
    assert.ok(screen.texts().includes(text));
    assert.deepEqual(phone.said, ["Waiting for the others …", text]);
    const before = phone.settingsOpened;
    screen.button("Open system settings")!.onPress();
    assert.equal(phone.settingsOpened, before + 1);
  }
  const technical = inCall("callError");
  assert.ok(technical.texts().includes("That did not work. Try again."));
  assert.equal(technical.button("Open system settings"), undefined);
  assert.equal(inCall(null).texts().some((text) => text.includes("did not work")), false);
});

test("in the call: a tile says who it is, muted or with a raised hand; a hand raised meanwhile is said once", async () => {
  const { network } = fakeNetwork();
  const { session } = joinWith(network);
  await tick();
  const { CallScreen } = load("../src/screens/Call.tsx");
  const people = (hands: Record<string, number>, muted: string[] = []) =>
    [{ id: A, name: "Anna" }, { id: B, name: "Ben" }, { id: C, name: "Cleo" }].map((person) => ({
      ...person,
      speaker: true,
      hand: hands[person.id] ?? null,
      media: { mic: !muted.includes(person.id), cam: false, screen: false },
      joinedAt: 1,
    }));
  const view = (hands: Record<string, number>, muted?: string[]) => {
    const now = session.snapshot();
    return { ...now, status: "joined", call: { ...now.call!, people: people(hands, muted) } };
  };
  Object.assign(snap, { state: { phase: "active", context: { kind: "direct", id: DM }, callId: CALL, from: "page", since: 1, key: "k", waiting: null }, view: view({ [B]: 1 }, [C]) });
  phone.said = [];
  const screen = part(show(CallScreen, { open: true, onDismiss: () => {} }), "InCall");
  const tiles = () =>
    screen
      .elements()
      .filter((each) => (each.type as { name?: string }).name === "Tile")
      .map((each) => show(each.type, each.props).find("View"));
  assert.deepEqual(tiles().map((tile) => tile.accessibilityLabel).sort(), ["Ben, Hand raised", "Cleo, Muted"]);
  assert.ok(tiles().every((tile) => tile.accessible), "one element each");
  assert.deepEqual(phone.said, ["3 in the call"], "the hand was up before");
  await screen.give({ view: view({ [B]: 1, [C]: 2 }) });
  await screen.give({ view: view({ [B]: 1, [C]: 2 }, [B]) });
  assert.deepEqual(phone.said.slice(1), ["Cleo, Hand raised"]);
  // Its own hand is what one does oneself.
  await screen.give({ view: view({ [A]: 3, [B]: 1, [C]: 2 }) });
  assert.equal(phone.said.length, 2);
});

test("in the call: a button is named after what a tap does, without an opposite state; those with a list say whether it is open", async () => {
  const { network } = fakeNetwork();
  const { session } = joinWith(network, { micOnJoin: false });
  await tick();
  const { CallScreen } = load("../src/screens/Call.tsx");
  Object.assign(snap, { state: { phase: "active", context: { kind: "direct", id: DM }, callId: CALL, from: "page", since: 1, key: "k", waiting: null }, view: session.snapshot() });
  const screen = part(show(CallScreen, { open: true, onDismiss: () => {} }), "InCall");
  const button = (label: string) => {
    const found = screen.elements().find((each) => (each.type as { name?: string }).name === "RoundButton" && String(each.props.label).startsWith(label));
    assert.ok(found, label);
    return show(found.type, found.props).find("Pressable");
  };
  const state = (label: string) => button(label).accessibilityState as { selected?: boolean; expanded?: boolean };
  assert.equal(state("Unmute").selected, undefined);
  assert.equal(state("Unmute").expanded, undefined);
  assert.deepEqual([state("Audio output").expanded, state("More").expanded], [false, false]);
  (button("More").onPress as () => void)();
  await screen.settle();
  assert.deepEqual([state("Audio output").expanded, state("More").expanded], [false, true]);
});

// ---- the manager (src/native/calls.ts), with a phone and an instance made up ----

// What the manager told the system, asked the instance, and has open.
const native = {
  told: [] as string[],
  emit: (() => {}) as (event: { event: string; body: unknown }) => void,
  asked: [] as string[],
  // Answers by the last part of the path; a request without one stays open.
  answers: {} as Record<string, () => { status?: number; body: unknown } | Promise<{ status?: number; body: unknown }>>,
  streams: [] as { status: number; responseText: string; aborted: boolean; onload: () => void; onerror: () => void; onprogress: () => void }[],
  microphones: [] as (MediaStreamTrack & { stopped: boolean })[],
  // What happened before JavaScript ran.
  pending: { rings: [] as unknown[], answers: [] as string[] },
  network: (() => {}) as (state: unknown) => void,
};
const realRequests = { fetch: globalThis.fetch, XMLHttpRequest: globalThis.XMLHttpRequest };
const say = (what: string) => (...args: unknown[]) => void native.told.push([what, ...args].join(" "));
stubs["/modules/flowplan-calls/src"] = {
  addCallsListener: (listener: typeof native.emit) => ((native.emit = listener), { remove: () => {} }),
  callsLinked: () => true,
  takePending: () => native.pending,
  platformInfo: () => ({ sdk: 34, fullScreenAllowed: true, callKit: false }),
  inPictureInPicture: () => false,
  enterPictureInPicture: () => false,
  setAutoPictureInPicture: () => {},
  setOverLockScreen: () => {},
  reportOutgoing: (key: string) => say("outgoing")(key),
  reportConnected: say("connected"),
  reportEnded: say("ended"),
  setSystemMuted: say("muted"),
  setSystemVideo: say("video"),
  startCallService: (key: string) => say("service")(key),
  stopCallService: say("serviceStopped"),
};
stubs["/store"] = { store: { deviceToken: () => "fpd_device" } };
stubs["expo-constants"] = { default: {} };
stubs["expo-crypto"] = { randomUUID: () => crypto.randomUUID() };
stubs["expo-notifications"] = {};
stubs["expo-network"] = { addNetworkStateListener: (listener: typeof native.network) => ((native.network = listener), { remove: () => {} }) };
stubs["@livekit/react-native"] = { AudioSession: { configureAudio: async () => {}, startAudioSession: async () => {}, stopAudioSession: async () => {}, getAudioOutputs: async () => ["earpiece", "speaker"], selectAudioOutput: async () => {} }, AndroidAudioTypePresets: {} };
stubs["@livekit/react-native-webrtc"] = {
  MediaStream: class {
    id = "stream";
  },
  mediaDevices: {
    getUserMedia: async () => {
      const track = fakeTrack("audio");
      native.microphones.push(track);
      return { getAudioTracks: () => [track] };
    },
  },
};

const ORIGIN = "https://f.example";
const ticketOf = (letter: string) => `fpa_${letter.repeat(40)}`;
const nativeRing = (call: string, conversation: string, letter: string) => ({ key: call, type: "call", call, context: `direct:${conversation}`, by: "Anna", origin: ORIGIN, ticket: ticketOf(letter) });
const people = [{ id: A, name: "Anna", speaker: true, hand: null, media: { mic: false, cam: false, screen: false }, joinedAt: 1 }];
const settle = async () => {
  for (let i = 0; i < 20; i++) await tick();
};

// The manager as the app starts it, for one test: rings are for CALL (in DM)
// and for C (in B), told apart by their ticket.
function startManager(t: TestContext, os: "ios" | "android" = "ios", pending = { rings: [] as unknown[], answers: [] as string[] }) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  Object.assign(native, { told: [], asked: [], streams: [], microphones: [], pending });
  const contextOf = (body: { ticket?: string; id?: string }) => (body.ticket ? (body.ticket === ticketOf("b") ? { call: CALL, id: DM } : { call: C, id: B }) : { call: body.id === DM ? CALL : C, id: body.id! });
  let body: { ticket?: string; id?: string } = {};
  native.answers = {
    answer: () => ({ body: { token: `fpc_${"a".repeat(40)}`, call: contextOf(body).call, context: { kind: "direct", id: contextOf(body).id } } }),
    decline: () => ({ body: { ok: true } }),
    join: () => ({ body: { right: "speak", call: { id: contextOf(body).call, context: `direct:${contextOf(body).id}`, startedAt: 1, startedBy: A, people }, me: { speaker: true, id: A, name: "Anna" }, ice: { iceServers: [], turn: false } } }),
  };
  const fetched = async (url: string, init: RequestInit) => {
    const name = url.split("/").pop()!;
    body = JSON.parse(String(init.body ?? "{}"));
    native.asked.push([name, (body as { call?: string }).call].filter(Boolean).join(" "));
    const answer = native.answers[name] ?? (() => ({ body: { ok: true } }));
    const { status = 200, body: said } = await new Promise<{ status?: number; body: unknown }>((resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(new Error("Aborted")));
      void Promise.resolve(answer()).then(resolve, reject);
    });
    return { status, ok: status < 300, json: async () => said };
  };
  globalThis.fetch = fetched as typeof fetch;
  globalThis.XMLHttpRequest = class {
    status = 200;
    responseText = "";
    aborted = false;
    onload = () => {};
    onerror = () => {};
    onprogress = () => {};
    open() {}
    setRequestHeader() {}
    send() {
      native.streams.push(this);
    }
    abort() {
      this.aborted = true;
    }
  } as unknown as typeof XMLHttpRequest;
  const { calls } = load("../src/native/calls.ts", os) as { calls: typeof import("../src/native/calls").calls };
  // No call of one test goes on in the next (all hear of the network).
  t.after(async () => {
    await calls.leave();
    Object.assign(globalThis, realRequests);
  });
  calls.setOrigin(ORIGIN);
  calls.start();
  const event = async (name: string, eventBody: unknown) => {
    native.emit({ event: name, body: eventBody });
    await settle();
  };
  return {
    calls,
    event,
    phase: () => calls.snapshot().state.phase,
    // The newest stream says something.
    async hear(text: string) {
      const stream = native.streams.at(-1)!;
      stream.responseText += text;
      stream.onprogress();
      await settle();
    },
    // A ring, answered with the system, up to the running call.
    async answered(ring = nativeRing(CALL, DM, "b")) {
      await event("onRing", ring);
      await event("onAnswer", { key: ring.key });
      await this.hear('data: {"type":"ready"}\n\n');
    },
    // What was told or asked since the last look.
    since(list: "told" | "asked") {
      return native[list].splice(0);
    },
  };
}

test("an answered ring: hanging up in the app ends the system's call, End on the lock screen leaves the call", async (t) => {
  for (const os of ["ios", "android"] as const) {
    t.mock.timers.reset();
    const phone = startManager(t, os);
    await phone.answered();
    assert.equal(phone.phase(), "active");
    assert.deepEqual(phone.since("told").filter((line) => !line.startsWith("service")), os === "ios" ? [`muted ${CALL} false`] : [`connected ${CALL}`]);
    await phone.calls.leave();
    assert.ok(phone.since("told").includes(`ended ${CALL} local`));
    assert.ok(phone.since("asked").includes(`leave ${CALL}`));
    assert.ok(native.microphones.every((track) => track.stopped));
  }
  t.mock.timers.reset();
  const phone = startManager(t);
  await phone.answered();
  await phone.event("onEnd", { key: "another call" });
  assert.equal(phone.phase(), "active");
  await phone.event("onEnd", { key: CALL });
  assert.deepEqual([phone.phase(), native.microphones[0].stopped], ["ended", true]);
  assert.ok(phone.since("asked").includes(`leave ${CALL}`));
});

test("a second ring in a call: accepted it takes over, also after the first was ended for it; declined the instance hears it", async (t) => {
  for (const endedFirst of [false, true]) {
    t.mock.timers.reset();
    const phone = startManager(t);
    await phone.answered();
    await phone.event("onRing", nativeRing(C, B, "c"));
    phone.since("told");
    phone.since("asked");
    if (endedFirst) await phone.event("onEnd", { key: CALL });
    await phone.event("onAnswer", { key: C });
    await phone.hear('data: {"type":"ready"}\n\n');
    const state = phone.calls.snapshot().state;
    assert.deepEqual([state.phase, state.phase === "active" && state.callId], ["active", C]);
    assert.deepEqual(phone.since("told").filter((line) => line.startsWith("ended")), [`ended ${CALL} local`], "the first one only");
    assert.deepEqual(phone.since("asked").filter((line) => line !== `media ${C}`).sort(), ["answer", "join", `leave ${CALL}`]);
    assert.deepEqual(native.microphones.map((track) => track.stopped), [true, false]);
  }
  t.mock.timers.reset();
  const phone = startManager(t);
  await phone.answered();
  await phone.event("onRing", nativeRing(C, B, "c"));
  phone.since("asked");
  await phone.event("onEnd", { key: C });
  assert.equal(phone.phase(), "active");
  assert.deepEqual(phone.since("asked"), ["decline"]);
});

test("a ring while a call still connects: it waits, and is accepted, declined or missed like any other", async (t) => {
  // The first call's ticket is still being answered when the second rings.
  const connecting = async () => {
    t.mock.timers.reset();
    const phone = startManager(t);
    const { answer } = native.answers;
    let answered = () => {};
    native.answers.answer = () => {
      const first = answer() as { body: unknown };
      native.answers.answer = answer;
      return new Promise((resolve) => void (answered = () => resolve(first)));
    };
    await phone.event("onRing", nativeRing(CALL, DM, "b"));
    await phone.event("onAnswer", { key: CALL });
    await phone.event("onRing", nativeRing(C, B, "c"));
    assert.deepEqual([phone.phase(), phone.since("told"), phone.since("asked")], ["joining", [], ["answer"]]);
    return { phone, answered: async () => (answered(), await settle(), await phone.hear('data: {"type":"ready"}\n\n')) };
  };
  {
    const { phone, answered } = await connecting();
    await phone.event("onEnd", { key: C });
    assert.deepEqual([phone.phase(), phone.since("asked")], ["joining", ["decline"]], "the instance hears the no");
    await answered();
    assert.equal(phone.phase(), "active", "the first goes on");
  }
  {
    const { phone, answered } = await connecting();
    await answered();
    assert.equal(phone.phase(), "active", "also while the other rings");
    t.mock.timers.tick(30_000);
    await phone.hear(": ping\n\n");
    t.mock.timers.tick(RING_SHOW_MS - 30_000);
    assert.deepEqual([phone.phase(), phone.since("told").filter((line) => line.startsWith("ended"))], ["active", [`ended ${C} unanswered`]]);
    await phone.calls.leave();
    await settle();
  }
  for (const endedFirst of [false, true]) {
    const { phone } = await connecting();
    if (endedFirst) await phone.event("onEnd", { key: CALL });
    await phone.event("onAnswer", { key: C });
    await phone.hear('data: {"type":"ready"}\n\n');
    const state = phone.calls.snapshot().state;
    assert.deepEqual([state.phase, state.phase === "active" && state.callId, phone.since("told").filter((line) => line.startsWith("ended"))], ["active", C, [`ended ${CALL} local`]]);
  }
});

test("a ring nothing here can answer ends in the system all the same: another instance's, one of the call this phone is in, one whose end was faster", async (t) => {
  const phone = startManager(t);
  await phone.event("onRing", { ...nativeRing(C, B, "c"), origin: "https://other.example" });
  assert.deepEqual([phone.phase(), phone.since("told")], ["idle", []]);
  t.mock.timers.tick(RING_SHOW_MS);
  assert.deepEqual(phone.since("told"), [`ended ${C} unanswered`]);
  // Over elsewhere before it came.
  await phone.event("onRingEnded", { key: A, reason: "answered" });
  await phone.event("onRing", nativeRing(A, B, "c"));
  assert.deepEqual([phone.phase(), phone.since("told")], ["idle", [`ended ${A} answeredElsewhere`]]);
  // Joined from the page while the ring was on its way.
  phone.calls.joinFromPage({ kind: "direct", id: DM, token: `fpc_${"c".repeat(40)}` });
  await settle();
  await phone.hear('data: {"type":"ready"}\n\n');
  phone.since("told");
  await phone.event("onRing", nativeRing(CALL, DM, "b"));
  assert.deepEqual([phone.phase(), phone.since("told")], ["active", [`ended ${CALL} answeredElsewhere`]]);
  // The one that rings, told twice, rings on.
  await phone.calls.leave();
  t.mock.timers.tick(5000);
  phone.since("told");
  await phone.event("onRing", nativeRing(B, B, "c"));
  await phone.event("onRing", nativeRing(B, B, "c"));
  assert.deepEqual([phone.phase(), phone.since("told")], ["ringing", []]);
});

test("hung up twice, the ring that waited rings on; another call shows nothing of the one before", async (t) => {
  const phone = startManager(t, "android");
  await phone.answered();
  phone.calls.setMinimized(true);
  await phone.event("onRing", nativeRing(C, B, "c"));
  phone.since("asked");
  void phone.calls.leave();
  await phone.calls.leave();
  assert.deepEqual([phone.phase(), phone.since("asked")], ["ringing", [`leave ${CALL}`]]);
  assert.equal(phone.calls.snapshot().view?.call?.id, CALL);
  native.answers.answer = () => new Promise(() => {});
  await phone.event("onAnswer", { key: C });
  const { view, minimized } = phone.calls.snapshot();
  assert.deepEqual([view?.status, view?.call, view?.context, minimized], ["joining", null, { kind: "direct", id: B }, false]);
});

test("another profile while a ring's ticket is still being answered: the call of the old one is not joined", async (t) => {
  const phone = startManager(t);
  let answered = () => {};
  const { answer } = native.answers;
  native.answers.answer = () => new Promise((resolve) => void (answered = () => resolve(answer() as { body: unknown })));
  await phone.event("onRing", nativeRing(CALL, DM, "b"));
  await phone.event("onAnswer", { key: CALL });
  phone.calls.setOrigin("https://other.example");
  answered();
  await settle();
  assert.deepEqual([phone.phase(), phone.since("told"), phone.since("asked")], ["ended", [`ended ${CALL} local`, "serviceStopped"], ["answer"]]);
});

test("answered before JavaScript ran (the app was closed): joined with the ring, which stays the system's call", async (t) => {
  const answered = nativeRing(CALL, DM, "b");
  const phone = startManager(t, "android", { rings: [answered], answers: [CALL] });
  // The event of the same tap comes after that.
  await phone.event("onAnswer", answered);
  await phone.hear('data: {"type":"ready"}\n\n');
  assert.deepEqual([phone.phase(), phone.since("told").filter((line) => !line.startsWith("service"))], ["active", [`connected ${CALL}`]]);
  assert.deepEqual(phone.since("asked").filter((line) => line === "answer" || line === "join"), ["answer", "join"]);
  // What Android hands over is the rings still open and the answered ones.
  const kotlin = readFileSync(join(import.meta.dirname, "..", "modules/flowplan-calls/android/src/main/java/app/flowplan/calls/CallRings.kt"), "utf8");
  assert.match(kotlin, /"rings" to \(rings\.values \+ answered\.values\.filterNotNull\(\)\)\.map/);
});

test("registering this device, which ends its old token, waits until no ring or call needs that one", async (t) => {
  const phone = startManager(t);
  const log: string[] = [];
  phone.calls.whenOver(() => log.push("at once"));
  await phone.event("onRing", nativeRing(CALL, DM, "b"));
  assert.equal(phone.calls.busy(), true);
  phone.calls.whenOver(() => log.push("older"));
  phone.calls.whenOver(() => log.push("after"));
  await phone.event("onAnswer", { key: CALL });
  await phone.hear('data: {"type":"ready"}\n\n');
  // A second ring takes over from the call: still no gap.
  await phone.event("onRing", nativeRing(C, B, "c"));
  await phone.calls.leave();
  t.mock.timers.tick(10_000);
  assert.deepEqual([phone.phase(), log], ["ringing", ["at once"]]);
  await phone.event("onEnd", { key: C });
  assert.deepEqual([phone.phase(), log], ["ended", ["at once"]], "the instance hears the no first");
  t.mock.timers.tick(10_000);
  assert.deepEqual([phone.phase(), log], ["idle", ["at once", "after"]]);
  const app = readFileSync(join(import.meta.dirname, "..", "src/App.tsx"), "utf8");
  const send = app.slice(app.indexOf("const register = useCallback("), app.indexOf("shell.current?.register({"));
  assert.match(send, /if \(store\.deviceToken\(\) && calls\.busy\(\)\) return calls\.whenOver\(\(\) => void register\(\)\);/);
});

test("a call that is over before the system has made it is not left behind there", () => {
  const read = (file: string) => readFileSync(join(import.meta.dirname, "..", "modules/flowplan-calls", file), "utf8");
  const android = "android/src/main/java/app/flowplan/calls";
  const service = read(`${android}/CallConnectionService.kt`);
  assert.equal(service.match(/CallRings\.connect\(connection\)/g)?.length, 2, "incoming and outgoing ask whether it is still wanted");
  // Every end forgets the call, also one without a connection yet.
  const rings = read(`${android}/CallRings.kt`);
  for (const name of ["timeout", "decline", "hangUp", "ended", "remoteEnded"]) assert.match(new RegExp(`fun ${name}\\(([\\s\\S]*?)\\n  \\}\\n`).exec(rings)?.[1] ?? "", /\bover\(key\)/, name);
  assert.equal(rings.match(/connections\.remove\(/g)?.length, 1);
  assert.match(read("ios/FPCalls.swift"), /perform action: CXStartCallAction\) \{\s+(\/\/.*\s+)*guard keys\[action\.callUUID\] != nil else \{ return action\.fail\(\) \}/);
});

test("a call the instance no longer knows this phone in ends, for the system as well", async (t) => {
  const phone = startManager(t, "android");
  await phone.answered();
  const refused = (status: number) => {
    const stream = native.streams.at(-1)!;
    stream.status = status;
    stream.onload();
  };
  native.streams.at(-1)!.status = 0;
  native.streams.at(-1)!.onerror();
  assert.equal(phone.phase(), "reconnecting");
  t.mock.timers.tick(1000);
  await settle();
  refused(502);
  assert.equal(phone.phase(), "reconnecting", "the instance restarts");
  t.mock.timers.tick(2000);
  await settle();
  refused(409);
  const state = phone.calls.snapshot().state;
  assert.deepEqual([state.phase === "ended" && [state.reason, state.error], native.streams.length], [["failed", "callLost"], 3]);
  assert.deepEqual(phone.since("told").filter((line) => !line.startsWith("service ")), [`connected ${CALL}`, `ended ${CALL} failed`, "serviceStopped"]);
  assert.ok(native.microphones.every((track) => track.stopped));
});

test("a request without an answer is given up after 15 s and holds up nothing behind it", async (t) => {
  const phone = startManager(t);
  await phone.answered();
  phone.since("asked");
  const never = () => new Promise<never>(() => {});
  native.answers.hand = never;
  const session = phone.calls.currentSession()!;
  void session.setHand(true);
  void session.setMic(false);
  await settle();
  assert.deepEqual(phone.since("asked"), ["hand " + CALL]);
  t.mock.timers.tick(14_999);
  await settle();
  assert.deepEqual(phone.since("asked"), []);
  t.mock.timers.tick(1);
  await settle();
  assert.deepEqual(phone.since("asked"), ["media " + CALL]);
  await phone.calls.leave();
  t.mock.timers.tick(5000);
  // A ring's ticket the same: the person learns that it failed.
  native.answers.answer = never;
  await phone.event("onRing", nativeRing(C, B, "c"));
  await phone.event("onAnswer", { key: C });
  assert.equal(phone.phase(), "joining");
  t.mock.timers.tick(15_000);
  await settle();
  const state = phone.calls.snapshot().state;
  assert.deepEqual(state.phase === "ended" && [state.reason, state.error], ["failed", "callError"]);
});

test("a call on another network opens its stream anew; news of the same network changes nothing", async (t) => {
  const phone = startManager(t, "android");
  const wifi = { type: "WIFI", isConnected: true, isInternetReachable: true };
  native.network(wifi);
  await phone.answered();
  native.network(wifi);
  native.network({ ...wifi, isInternetReachable: null });
  await settle();
  assert.equal(native.streams.length, 1);
  const mobile = { ...wifi, type: "CELLULAR" };
  native.network(mobile);
  native.network(mobile);
  await settle();
  assert.deepEqual(native.streams.map((s) => s.aborted), [true, false]);
  await phone.hear('data: {"type":"ready"}\n\n');
  // Out of reach for a moment, and back.
  native.network({ type: "NONE", isConnected: false, isInternetReachable: false });
  await settle();
  assert.equal(native.streams.length, 2);
  native.network(mobile);
  await settle();
  assert.deepEqual([native.streams.length, phone.phase()], [3, "active"]);
  await phone.calls.leave();
  native.network(wifi);
  await settle();
  assert.equal(native.streams.length, 3, "no call, no stream");
});

test("hung up while a ring's ticket is still being answered: the call is not joined behind the person's back", async (t) => {
  for (const [how, phaseAfter] of [["app", "ended"], ["system", "ended"], ["next call", "active"]] as const) {
    t.mock.timers.reset();
    const phone = startManager(t);
    let answered = () => {};
    const answer = native.answers.answer;
    native.answers.answer = () => new Promise((resolve) => void (answered = () => resolve(answer() as { body: unknown })));
    await phone.event("onRing", nativeRing(CALL, DM, "b"));
    await phone.event("onAnswer", { key: CALL });
    assert.equal(phone.phase(), "joining");
    if (how === "app") await phone.calls.leave();
    else if (how === "system") await phone.event("onEnd", { key: CALL });
    else {
      phone.calls.joinFromPage({ kind: "direct", id: B, token: `fpc_${"c".repeat(40)}` });
      await settle();
      await phone.hear('data: {"type":"ready"}\n\n');
    }
    const before = [phone.phase(), phone.since("asked").filter((line) => line === "join").length, native.microphones.length];
    assert.deepEqual(before, how === "next call" ? [phaseAfter, 1, 1] : [phaseAfter, 0, 0]);
    answered();
    await settle();
    assert.deepEqual([phone.phase(), phone.since("asked"), native.microphones.length], [phaseAfter, [], before[2]]);
  }
});

test("Android: a ring nobody answers is missed, one declined is declined; only the no reaches the instance", async (t) => {
  for (const [event, body, reason, asked] of [
    ["onEnd", { key: CALL, reason: "missed" }, "missed", []],
    ["onDecline", { key: CALL }, "declined", ["decline"]],
    // The headset's or the car's button while it rings.
    ["onEnd", { key: CALL, reason: "local" }, "declined", ["decline"]],
  ] as const) {
    t.mock.timers.reset();
    const phone = startManager(t, "android");
    await phone.event("onRing", nativeRing(CALL, DM, "b"));
    assert.equal(phone.phase(), "ringing");
    await phone.event(event, body);
    const state = phone.calls.snapshot().state;
    assert.deepEqual([state.phase === "ended" && state.reason, phone.since("asked")], [reason, asked]);
    // The app's own timer, later, finds nothing to end.
    t.mock.timers.tick(60_000);
    await settle();
    assert.deepEqual([phone.phase(), phone.since("asked")], ["idle", []]);
  }
  // The system's word for it: what CallRings.timeout says.
  const kotlin = readFileSync(join(import.meta.dirname, "..", "modules/flowplan-calls/android/src/main/java/app/flowplan/calls/CallRings.kt"), "utf8");
  assert.match(kotlin, /emit\("onEnd", mapOf\("key" to key, "reason" to "missed"\)\)/);
});

test("Android 14: the ring's notification always asks for the full screen, and one the system refuses does not end the app", () => {
  const kotlin = readFileSync(join(import.meta.dirname, "..", "modules/flowplan-calls/android/src/main/java/app/flowplan/calls/CallNotifications.kt"), "utf8");
  const shown = /fun showIncoming\(([\s\S]*?)\n  \}\n/.exec(kotlin)?.[1] ?? "";
  // A call-style notification without a full-screen intent throws, whether the person allows the full screen or not.
  assert.match(shown, /if \(showIntent != null\) builder\.setFullScreenIntent\(showIntent, true\)/);
  assert.doesNotMatch(shown, /fullScreenAllowed/);
  assert.match(shown, /try \{\n\s+manager\.notify\(id\(ring\.key\), ringing\(true\)\)\n\s+\} catch/);
  assert.equal(shown.match(/\.notify\(/g)?.length, 2, "the call style, then the plain one");
});

test("Android: a ring answered on the app's own screen is taken from the system's list, or it is missed after 45 s in the middle of the call", () => {
  const kotlin = readFileSync(join(import.meta.dirname, "..", "modules/flowplan-calls/android/src/main/java/app/flowplan/calls/CallRings.kt"), "utf8");
  const connected = /fun connected\(context: Context, key: String\) \{([\s\S]*?)\n  \}/.exec(kotlin)?.[1] ?? "";
  assert.match(connected, /rings\.remove\(key\)/);
  assert.match(connected, /answered\[key\] = it/);
  assert.match(connected, /cancelIncoming\(context, key\)/);
});
