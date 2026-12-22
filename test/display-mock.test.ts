// The stand-in for a server with displays (tools/display-mock.mjs): the
// Apple TV app is built against it, so it has to keep to the contract
// (docs/specs/displays.md in yannicschuller/flowplan).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { createMock } from "../tools/display-mock.mjs";

const server = createMock({ env: { LIVEKIT_URL: "ws://localhost:7880", LIVEKIT_KEY: "devkey", LIVEKIT_SECRET: "secret" }, pairAfter: 0 });
let base = "";
let token = "";
const call = async (path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const response = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Idempotency-Key": randomUUID(), ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const raw = await response.text();
  return { status: response.status, etag: response.headers.get("etag"), body: raw ? JSON.parse(raw) : null };
};

before(async () => {
  console.log = () => {};
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", () => done()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

test("pairing: a code, a token for the one who asked, 401 without it", async () => {
  assert.equal((await call("/api/display/state")).status, 401);
  const pair = (await call("/api/display/pair", { deviceId: randomUUID(), platform: "tvos" })).body;
  assert.match(pair.code, /^[A-HJKMNP-Z2-9]{8}$/);
  assert.equal((await call("/api/display/pair/poll", { pairId: pair.pairId, secret: "wrong" })).status, 410);
  const paired = (await call("/api/display/pair/poll", { pairId: pair.pairId, secret: pair.secret })).body;
  assert.equal(paired.state, "paired");
  token = paired.token;
  assert.match(token, /^fpt_/);
});

test("state: an ETag, no title of a private booking, no-one's room on a wall display", async () => {
  const state = await call("/api/display/state");
  assert.equal(state.body.room.current.title, "Sprint-Planung");
  assert.equal((await call("/api/display/state", undefined, { "If-None-Match": state.etag! })).status, 304);
  await call("/mock/scene/private");
  const hidden = (await call("/api/display/state")).body.room.current;
  assert.equal(hidden.private, true);
  assert.ok(!("title" in hidden) && !("organizer" in hidden));
  await call("/mock/scene/wall");
  assert.equal((await call("/api/display/state")).body.room, null);
});

test("rooms: book once per key, conflicts, extend, end, check-in", async () => {
  await call("/mock/scene/free");
  const key = { "Idempotency-Key": randomUUID() };
  const booked = await call("/api/display/room/book", { minutes: 30 }, key);
  assert.equal(booked.body.state.room.status, "busy");
  assert.equal((await call("/api/display/room/book", { minutes: 30 }, key)).status, 200);
  const again = await call("/api/display/room/book", { minutes: 15 });
  assert.deepEqual([again.status, again.body.code], [409, "conflict"]);
  const booking = booked.body.state.room.current.id;
  assert.equal((await call("/api/display/room/extend", { booking, minutes: 15 })).status, 200);
  assert.equal((await call("/api/display/room/end", { booking })).body.state.room.status, "free");
  await call("/mock/scene/checkin");
  const waiting = (await call("/api/display/state")).body.room;
  assert.equal(waiting.status, "checkin");
  assert.equal((await call("/api/display/room/checkin", { booking: waiting.current.id })).body.state.room.status, "busy");
});

test("content: every item of the playlist loads, its pictures too", async () => {
  const { playlist } = (await call("/api/display/state")).body;
  for (const item of playlist.items) {
    const content = await call(`/api/display/content/${item.id}`);
    assert.deepEqual([content.status, content.body.type, content.body.rev], [200, item.type, item.rev]);
  }
  const picture = await fetch(`${base}/api/display/media/photo?w=480`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(Buffer.from(await picture.arrayBuffer()).readUInt32BE(16), 480);
  assert.equal((await call("/api/display/content/other")).status, 403);
});

test("events, presenting, calls and notes", async () => {
  await call("/mock/scene/present");
  const events = await fetch(`${base}/api/display/events`, { headers: { Authorization: `Bearer ${token}` } });
  const reader = events.body!.getReader();
  await call("/mock/next");
  let seen = "";
  while (!seen.includes("event: present")) seen += new TextDecoder().decode((await reader.read()).value);
  assert.match(seen, /"index":1/);
  await reader.cancel();
  assert.equal((await call("/api/display/present/present0/slides/1")).body.type, "slide");
  await call("/mock/scene/recording");
  assert.deepEqual((await call("/api/display/call/join", { booking: "x" })).status, 428);
  const joined = (await call("/api/display/call/join", { booking: "x", consent: true })).body;
  const claims = JSON.parse(Buffer.from(joined.media.token.split(".")[1], "base64url").toString());
  assert.deepEqual([claims.iss, claims.video.room], ["devkey", "display-mock"]);
  assert.equal((await call("/api/display/state")).body.call.callId, "call0");
  await call("/api/display/call/leave", { callId: "call0" });
  assert.equal((await call("/api/display/call/alive", { callId: "call0" })).status, 410);
  await call("/mock/scene/busy");
  await call("/mock/join/not_started");
  assert.equal((await call("/api/display/call/join", { booking: "x" })).body.code, "not_started");
  await call("/mock/join/ok");
  assert.equal((await call("/api/display/call/join", { booking: "x" })).status, 200);
  await call("/mock/event/ended");
  assert.equal((await call("/api/display/state")).body.call, null);
  assert.equal((await call("/api/display/notes")).body.transcribing, true);
});

test("presenting with full slides, live notes that change", async () => {
  await call("/mock/content/long");
  await call("/mock/scene/present");
  const present = (await call("/api/display/state")).body.present;
  assert.equal(present.count, 9);
  assert.ok((await call("/api/display/present/present-long/slides/1")).body.blocks.length >= 8);
  await call("/mock/content/normal");
  await call("/mock/scene/busy");
  const first = (await call("/api/display/notes")).body;
  await call("/mock/notes/add");
  const second = (await call("/api/display/notes")).body;
  assert.notEqual(first.rev, second.rev);
  assert.equal(second.tasks.length, first.tasks.length + 1);
  assert.equal(second.summary.length, 1);
  await call("/mock/notes/transcribing");
  assert.equal((await call("/api/display/notes")).body.transcribing, false);
  await call("/mock/notes/hidden");
  assert.equal((await call("/api/display/notes")).body.code, "no_notes");
  await call("/mock/notes/reset");
  assert.equal((await call("/api/display/notes")).body.transcribing, true);
});

test("steering: failures and an ended pairing", async () => {
  await call("/mock/fail/503");
  assert.equal((await call("/api/display/state")).status, 503);
  await call("/mock/fail/0");
  await call("/mock/off");
  assert.equal((await call("/api/display/state")).body.code, "displays_off");
  await call("/mock/on");
  assert.equal((await call("/api/display/state")).status, 200);
  await call("/mock/unpair");
  assert.equal((await call("/api/display/state")).status, 401);
});

// A token of its own (earlier tests unpair).
async function pairAgain() {
  token = "";
  const pair = (await call("/api/display/pair", { deviceId: randomUUID(), platform: "tvos" })).body;
  token = (await call("/api/display/pair/poll", { pairId: pair.pairId, secret: pair.secret })).body.token;
}

test("store texts: /mock/lang answers in that language with a new ETag, none goes back", async () => {
  for (const path of ["/mock/fail/0", "/mock/on", "/mock/scene/free"]) await call(path);
  await pairAgain();
  const german = await call("/api/display/state");
  assert.equal(german.body.lang, "de");
  await call("/mock/lang/fr");
  const french = await call("/api/display/state", undefined, { "If-None-Match": german.etag! });
  assert.equal(french.status, 200);
  assert.equal(french.body.lang, "fr");
  assert.equal(french.body.display.name, "Salle de réunion Alster");
  assert.equal(french.body.room.next[0].title, "Rendez-vous client ACME");
  assert.match(french.body.zone, /^Etc\/GMT/);
  assert.equal((await call("/api/display/content/board")).body.title, "Tableau de l’équipe");
  await call("/mock/lang/none");
  const back = (await call("/api/display/state")).body;
  assert.equal(back.lang, "de");
  assert.equal(back.zone, "Europe/Berlin");
});

test("hold: pairing codes wait until it is lifted", async () => {
  token = "";
  await call("/mock/hold/1");
  const pair = (await call("/api/display/pair", { deviceId: randomUUID(), platform: "tvos" })).body;
  assert.equal((await call("/api/display/pair/poll", { pairId: pair.pairId, secret: pair.secret })).body.state, "waiting");
  await call("/mock/hold/0");
  const paired = (await call("/api/display/pair/poll", { pairId: pair.pairId, secret: pair.secret })).body;
  assert.equal(paired.state, "paired");
  token = paired.token;
});

test("calls after the contract's last changes: a recording asks, webinars, external calendars, the laptop's code", async () => {
  for (const path of ["/mock/fail/0", "/mock/on", "/mock/scene/busy", "/mock/join/ok", "/mock/source/flowplan"]) await call(path);
  await pairAgain();
  // The laptop's code: 8 letters and digits, the same until it ends.
  const first = (await call("/api/display/state")).body.share;
  assert.match(first.code, /^[A-HJKMNP-Z2-9]{8}$/);
  assert.ok(first.expiresAt > Date.now() + 14 * 60_000);
  assert.equal((await call("/api/display/state")).body.share.code, first.code);
  await call("/mock/sharecode/0");
  assert.notEqual((await call("/api/display/state")).body.share.code, first.code);
  // Another display of the room is in the call: state.call alone.
  await call("/mock/scene/call");
  assert.equal((await call("/api/display/state")).body.call.callId, "call0");
  // A recording during the call asks; the second join answers it.
  await call("/mock/scene/busy");
  const joined = await call("/api/display/call/join", { booking: "x" });
  assert.equal(joined.body.recording, null);
  await call("/mock/event/recording-ask");
  assert.equal((await call("/mock")).body.recording.status, "asking");
  const agreed = (await call("/api/display/call/join", { callId: "call0", consent: true })).body;
  assert.equal(agreed.recording.status, "recording");
  assert.ok(agreed.media.token);
  await call("/mock/event/recording-ask");
  assert.equal((await call("/api/display/call/join", { callId: "call0", consent: false })).body.recording, null);
  assert.deepEqual((await call("/mock")).body.consents, [true, false]);
  // Taken over by another display: state.call stays.
  await call("/mock/event/takeover");
  assert.equal((await call("/api/display/state")).body.call.callId, "call0");
  // A webinar: available, listeners_only, nothing may be sent.
  await call("/mock/scene/busy");
  await call("/mock/join/listeners");
  const webinar = (await call("/api/display/state")).body.room.current.join;
  assert.deepEqual([webinar.available, webinar.reason], [true, "listeners_only"]);
  assert.deepEqual((await call("/api/display/call/join", { booking: "x" })).body.publish, { microphone: false, camera: false, screen: false });
  await call("/mock/join/ok");
  // An external calendar: no check-in, no call, no end or extend, private.
  await call("/mock/source/external");
  const room = (await call("/api/display/state")).body.room;
  assert.equal(room.source, "external");
  assert.deepEqual([room.current.checkin, room.current.join, room.current.canEnd, room.current.canExtend, room.current.private], [null, null, false, [], true]);
  assert.ok(!("title" in room.current));
  await call("/mock/source/external-shown");
  assert.equal((await call("/api/display/state")).body.room.current.title, "Sprint-Planung");
  await call("/mock/source/flowplan");
});

test("a call that is sent here: joined by its id, no right to send before call/speak, ended by leave", async () => {
  for (const path of ["/mock/fail/0", "/mock/on", "/mock/scene/busy", "/mock/join/ok", "/mock/speak/ok"]) await call(path);
  await pairAgain();
  assert.equal((await call("/api/display/state")).body.sent, null);
  await call("/mock/sent/anna");
  const { sent } = (await call("/api/display/state")).body;
  assert.deepEqual([sent.callId, sent.by, sent.listens], ["call0", "Anna Berg", false]);
  const joined = (await call("/api/display/call/join", { callId: "call0" })).body;
  assert.deepEqual(joined.sent, { by: "Anna Berg", speak: true });
  assert.deepEqual(joined.publish, { microphone: false, camera: false, screen: false });
  assert.equal((await call("/api/display/call/media", { callId: "call0", mic: true, cam: false })).status, 403);
  assert.equal((await call("/api/display/call/speak", { callId: "call0" })).body.publish.microphone, true);
  assert.equal((await call("/api/display/call/media", { callId: "call0", mic: true, cam: false })).status, 200);
  await call("/api/display/call/leave", { callId: "call0" });
  assert.equal((await call("/api/display/state")).body.sent, null);
  assert.equal((await call("/api/display/call/join", { callId: "call0" })).status, 410);
  // Recorded: the room agrees first. A wall is never asked and never speaks.
  await call("/mock/sent/recorded");
  assert.notEqual((await call("/api/display/state")).body.sent.id, sent.id);
  assert.equal((await call("/api/display/call/join", { callId: "call0" })).status, 428);
  assert.equal((await call("/api/display/call/join", { callId: "call0", consent: true })).body.recording.status, "recording");
  await call("/mock/scene/wall");
  await call("/mock/sent/recorded");
  assert.equal((await call("/api/display/state")).body.sent.listens, true);
  assert.equal((await call("/api/display/call/join", { callId: "call0" })).body.sent.speak, false);
  assert.equal((await call("/api/display/call/speak", { callId: "call0" })).status, 403);
  await call("/mock/sent/off");
});

test("a shared screen: another laptop has another id and media room, only a full read has a new token", async () => {
  for (const path of ["/mock/scene/share", "/mock/sharetoken/60"]) await call(path);
  await pairAgain();
  const room = (media: { token: string }) => JSON.parse(Buffer.from(media.token.split(".")[1], "base64url").toString()).video.room;
  const first = await call("/api/display/state");
  const ben = first.body.share.active;
  assert.ok(ben.id);
  // The token is not part of the tag.
  await call("/mock/sharetoken/120");
  assert.equal((await call("/api/display/state", undefined, { "If-None-Match": first.etag! })).status, 304);
  const full = (await call("/api/display/state")).body.share.active;
  assert.equal(full.id, ben.id);
  assert.ok(full.media.expiresAt > ben.media.expiresAt);
  await call("/mock/laptop/Mara");
  const next = await call("/api/display/state", undefined, { "If-None-Match": first.etag! });
  assert.equal(next.status, 200);
  assert.notEqual(next.body.share.active.id, ben.id);
  assert.notEqual(room(next.body.share.active.media), room(ben.media));
});

test("a slide that changes keeps its index and gets another tag; the heartbeat's word is kept", async () => {
  await call("/mock/scene/present");
  await pairAgain();
  const { id, index } = (await call("/api/display/state")).body.present;
  const path = `/api/display/present/${id}/slides/${index}`;
  const slide = await call(path);
  assert.equal((await call(path, undefined, { "If-None-Match": slide.etag! })).status, 304);
  await call("/mock/slide/Neu");
  const changed = await call(path, undefined, { "If-None-Match": slide.etag! });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.index, index);
  assert.equal(changed.body.blocks[0].spans[0].text, "Neu");
  await call("/mock/slide/original");
  assert.equal((await call(path)).etag, slide.etag);
  await call("/api/display/heartbeat", { showing: "notes" });
  assert.equal((await call("/mock")).body.showing, "notes");
});
