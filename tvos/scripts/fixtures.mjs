// Answers of the display mock (tools/display-mock.mjs) as test fixtures of
// the Apple TV app (tvos/Tests/Fixtures): pairing, the state of every scene,
// every kind of content, slides and notes. The tests decode them, so the
// models stay in step with what the mock (and so the contract) sends.
//   npm run tvos:fixtures
import { mkdirSync, writeFileSync } from "node:fs";
import { createMock } from "../../tools/display-mock.mjs";

const out = new URL("../Tests/Fixtures/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const server = createMock({ env: {}, pairAfter: 0 });
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const quiet = console.log;
console.log = () => {};

// Secrets and tokens change with every run and are no business of a fixture.
const scrub = (value) =>
  JSON.parse(JSON.stringify(value, (key, v) => (key === "secret" ? "test-secret" : key === "token" && typeof v === "string" ? (v.startsWith("fpt_") ? "fpt_test" : "test-media-token") : v)));
const save = (name, value) => writeFileSync(`${out}${name}.json`, JSON.stringify(scrub(value), null, 2) + "\n");
const call = async (path, { method = "GET", body, token } = {}) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(method === "POST" ? { "Idempotency-Key": crypto.randomUUID() } : {}) },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
};

const pair = await call("/api/display/pair", { method: "POST", body: { deviceId: "00000000-0000-0000-0000-000000000000", platform: "tvos", model: "Apple TV", appVersion: "1.4.1", osVersion: "17.0", lang: "de" } });
save("pair", pair.body);
const poll = await call("/api/display/pair/poll", { method: "POST", body: { pairId: pair.body.pairId, secret: pair.body.secret } });
save("pair-paired", poll.body);
save("pair-expired", (await call("/api/display/pair/poll", { method: "POST", body: { pairId: "unknown", secret: "x" } })).body);
const token = poll.body.token;

for (const scene of ["free", "busy", "private", "checkin", "wall", "off", "present", "board-present", "message", "share", "call", "recording"]) {
  await call(`/mock/scene/${scene}`);
  save(`state-${scene}`, (await call("/api/display/state", { token })).body);
}
await call("/mock/scene/busy");
const { body: state } = await call("/api/display/state", { token });
for (const item of state.playlist.items) save(`content-${item.type}`, (await call(`/api/display/content/${item.id}`, { token })).body);
save("content-not-assigned", (await call("/api/display/content/nope", { token })).body);
await call("/mock/scene/present");
save("slide-0", (await call("/api/display/present/present0/slides/0", { token })).body);
save("slide-1", (await call("/api/display/present/present0/slides/1", { token })).body);
await call("/mock/scene/board-present");
save("slide-picture", (await call("/api/display/present/present0/slides/0", { token })).body);
await call("/mock/scene/busy");
save("notes", (await call("/api/display/notes", { token })).body);
await call("/mock/scene/free");
save("room-booked", (await call("/api/display/room/book", { method: "POST", body: { minutes: 30 }, token })).body);
await call("/mock/scene/busy");
save("room-conflict", (await call("/api/display/room/book", { method: "POST", body: { minutes: 30 }, token })).body);
save("call-join-no-media", (await call("/api/display/call/join", { method: "POST", body: { booking: "x" }, token })).body);
save("unpaired", (await call("/api/display/state", {})).body);

// An external calendar (§4), the room's own again afterwards.
await call("/mock/source/external");
save("state-external", (await call("/api/display/state", { token })).body);
await call("/mock/source/flowplan");

// With a media server (a made-up one: the tokens are scrubbed): joining, a
// webinar, a recording that starts during the call and its events (§8).
const media = createMock({ env: { LIVEKIT_URL: "ws://livekit.test:7880", LIVEKIT_KEY: "devkey", LIVEKIT_SECRET: "fixture" }, pairAfter: 0 });
await new Promise((resolve) => media.listen(0, "127.0.0.1", resolve));
const lk = `http://127.0.0.1:${media.address().port}`;
const lkCall = async (path, { method = "GET", body } = {}) => {
  const response = await fetch(`${lk}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(lkToken ? { Authorization: `Bearer ${lkToken}` } : {}), ...(method === "POST" ? { "Idempotency-Key": crypto.randomUUID() } : {}) },
    body: body && JSON.stringify(body),
  });
  return response.headers.get("content-type")?.includes("event-stream") ? response : { status: response.status, body: await response.json() };
};
let lkToken = null;
const lkPair = (await lkCall("/api/display/pair", { method: "POST", body: { deviceId: "00000000-0000-0000-0000-000000000001", platform: "tvos" } })).body;
lkToken = (await lkCall("/api/display/pair/poll", { method: "POST", body: { pairId: lkPair.pairId, secret: lkPair.secret } })).body.token;
// The events of the stream, as they come.
const stream = await lkCall("/api/display/events");
const reader = stream.body.getReader();
let buffered = "";
const nextEvent = async (name) => {
  for (;;) {
    const match = buffered.match(new RegExp(`event: ${name}\ndata: (.*)\n\n`));
    if (match) {
      buffered = buffered.slice(match.index + match[0].length);
      return JSON.parse(match[1]);
    }
    buffered += new TextDecoder().decode((await reader.read()).value);
  }
};
await lkCall("/mock/scene/call");
save("state-call-elsewhere", (await lkCall("/api/display/state")).body);
await lkCall("/mock/scene/busy");
save("state-joinable", (await lkCall("/api/display/state")).body);
await lkCall("/mock/scene/present");
save("state-present-joinable", (await lkCall("/api/display/state")).body);
await lkCall("/mock/scene/busy");
save("call-join", (await lkCall("/api/display/call/join", { method: "POST", body: { booking: "x" } })).body);
buffered = "";
await lkCall("/mock/event/recording-ask");
save("event-recording-asking", await nextEvent("call"));
save("call-join-consent", (await lkCall("/api/display/call/join", { method: "POST", body: { callId: "call0", consent: true } })).body);
save("event-recording-recording", await nextEvent("call"));
await lkCall("/mock/event/recording-stop");
save("event-recording-stopping", await nextEvent("call"));
await lkCall("/mock/event/recording-off");
save("event-recording-off", await nextEvent("call"));
await lkCall("/mock/event/takeover");
save("event-ended", await nextEvent("call"));
save("state-taken-over", (await lkCall("/api/display/state")).body);
await lkCall("/mock/scene/busy");
await lkCall("/mock/join/listeners");
save("state-webinar", (await lkCall("/api/display/state")).body);
save("call-join-webinar", (await lkCall("/api/display/call/join", { method: "POST", body: { booking: "x" } })).body);
await lkCall("/mock/join/ok");

// A call that somebody sent here (#1518): the state, joining, the right to
// speak after a press; a display of one's own only watches.
await lkCall("/mock/scene/busy");
await lkCall("/mock/sent/anna");
const sentState = (await lkCall("/api/display/state")).body;
save("state-sent", { ...sentState, sent: { ...sentState.sent, id: "sent-1" } });
save("call-join-sent", (await lkCall("/api/display/call/join", { method: "POST", body: { callId: "call0" } })).body);
save("call-speak", (await lkCall("/api/display/call/speak", { method: "POST", body: { callId: "call0" } })).body);
await lkCall("/mock/scene/wall");
await lkCall("/mock/sent/anna");
const wallState = (await lkCall("/api/display/state")).body;
save("state-sent-wall", { ...wallState, sent: { ...wallState.sent, id: "sent-2" } });
save("call-join-sent-wall", (await lkCall("/api/display/call/join", { method: "POST", body: { callId: "call0" } })).body);
await reader.cancel();
media.closeAllConnections();
media.close();

console.log = quiet;
server.close();
console.log(`Fixtures written to ${out}`);
