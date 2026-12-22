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

console.log = quiet;
server.close();
console.log(`Fixtures written to ${out}`);
