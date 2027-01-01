import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INDEX_BATCH, INDEX_DELAY, OfflineCopy, wipeProfile } from "../src/offline/store";
import { answerOffline, parseOfflineMessage } from "../src/offline/messages";
import { nodeFiles, sha256, checkPath } from "./offline-files";

const PAGE = "0b7f7c56-0f3d-4f39-8d4c-8a2b9c3d4e5f";
const b64 = (text: string) => Buffer.from(text).toString("base64");
const entry = (body: string, type = "application/json") => ({ status: 200, statusText: "OK", headers: [["content-type", type]] as [string, string][], body: b64(body) });
const marker = entry(JSON.stringify({ user: "u1", since: 1 }));

function setup(available?: number) {
  const root = mkdtempSync(join(tmpdir(), "offline-store-"));
  const files = nodeFiles(root, available);
  const copies: OfflineCopy[] = [];
  const copy = (profile = "p1") => {
    copies.push(new OfflineCopy(profile, files, sha256, () => 1000));
    return copies.at(-1)!;
  };
  // The lists still waiting to be written, then the folder.
  const clean = async () => {
    for (const each of copies) await each.save().catch(() => {});
    rmSync(root, { recursive: true, force: true });
  };
  return { root, files, copy, clean };
}
const indexOf = (root: string, cache: string) => JSON.parse(readFileSync(join(root, "p1", cache, "index.json"), "utf8")) as { entries: Record<string, { file: string; size: number }> };

test("what the page stores comes back, and stays after a restart", async (t) => {
  const { root, copy, clean } = setup();
  t.after(clean);
  const one = copy();
  assert.equal(await one.put("flowplan-settings", "/__flowplan-offline", marker), true);
  assert.equal(await one.put("flowplan-data-v1", `/api/pages/${PAGE}`, entry('{"rows":[]}')), true);
  assert.equal(await one.put("flowplan-static-B1", "/_next/static/chunks/a.js", entry("a()", "text/javascript")), true);
  assert.deepEqual(await one.names(), ["flowplan-data-v1", "flowplan-settings", "flowplan-static-B1"]);
  assert.deepEqual(await one.keys("flowplan-data-v1"), [`/api/pages/${PAGE}`]);
  const hit = await one.match("flowplan-data-v1", `/api/pages/${PAGE}`);
  assert.equal(Buffer.from(hit!.body, "base64").toString(), '{"rows":[]}');
  assert.deepEqual(hit!.headers, [["content-type", "application/json"]]);
  // Any cache: the app's files of every build.
  assert.equal(Buffer.from((await one.match(null, "/_next/static/chunks/a.js"))!.body, "base64").toString(), "a()");
  assert.equal(await one.match(null, "/api/command"), null);

  await one.save();
  const again = copy();
  assert.deepEqual(await again.keys("flowplan-static-B1"), ["/_next/static/chunks/a.js"]);
  const state = await again.state();
  assert.equal(state.enabled, true);
  assert.equal(state.page, false);
  assert.equal(state.bytes, 3 + 11 + Buffer.from(JSON.stringify({ user: "u1", since: 1 })).length);
  // Bodies are named by a hash of the key, never by the key.
  const bodies = readdirSync(join(root, "p1", "flowplan-data-v1"));
  assert.ok(bodies.every((name) => name === "index.json" || /^[0-9a-f]{64}\.b$/.test(name)), bodies.join());
});

test("refused answers are not kept", async (t) => {
  const { copy, clean } = setup();
  t.after(clean);
  const store = copy();
  assert.equal(await store.put("flowplan-data-v1", "/api/command", entry("{}")), "key");
  assert.equal(await store.put("flowplan-data-v1", "/", entry('<body data-signed-out="">')), "signed-out");
  assert.equal(await store.put("cookies", "/", entry("x")), "cache");
  assert.deepEqual(await store.names(), []);
});

test("interrupted writes are cleaned up, missing bodies forgotten", async (t) => {
  const { root, copy, clean } = setup();
  t.after(clean);
  const store = copy();
  await store.put("flowplan-data-v1", `/api/pages/${PAGE}`, entry("{}"));
  await store.put("flowplan-data-v1", "/api/bootstrap", entry("{}"));
  await store.save();
  // A body without an entry (the app ended before the index was written)…
  writeFileSync(join(root, "p1", "flowplan-data-v1", `${"0".repeat(64)}.b`), "orphan");
  // … and an entry whose body is gone.
  const index = JSON.parse(readFileSync(join(root, "p1", "flowplan-data-v1", "index.json"), "utf8"));
  rmSync(join(root, "p1", "flowplan-data-v1", index.entries["/api/bootstrap"].file));
  const reopened = copy();
  assert.deepEqual(await reopened.keys("flowplan-data-v1"), [`/api/pages/${PAGE}`]);
  assert.ok(!existsSync(join(root, "p1", "flowplan-data-v1", `${"0".repeat(64)}.b`)));
});

test("the list of a cache is written after a while or many entries, not for each", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { root, files, copy, clean } = setup();
  t.after(clean);
  const store = copy();
  const lists = () => files.writes.filter((path) => path.endsWith("/index.json")).length;
  const path = (i: number) => `/_next/static/chunks/${i}.js`;
  for (let i = 0; i < 2 * INDEX_BATCH; i++) assert.equal(await store.put("flowplan-static-B1", path(i), entry("a()", "text/javascript")), true);
  assert.equal(lists(), 2);
  assert.equal(Object.keys(indexOf(root, "flowplan-static-B1").entries).length, 2 * INDEX_BATCH);
  // A few more: known at once, in the list on the device a second later.
  await store.put("flowplan-static-B1", path(1000), entry("b()", "text/javascript"));
  await store.put("flowplan-static-B1", path(1001), entry("c()", "text/javascript"));
  assert.ok(await store.has(null, path(1001)));
  assert.equal(lists(), 2);
  t.mock.timers.tick(INDEX_DELAY);
  await store.save();
  assert.equal(lists(), 3);
  assert.ok(indexOf(root, "flowplan-static-B1").entries[path(1001)]);
  // Nothing changed since: nothing is written.
  await store.save();
  t.mock.timers.tick(10 * INDEX_DELAY);
  assert.equal(lists(), 3);
});

test("the app ended before a list was written: the entries are missing, not broken", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { root, copy, clean } = setup();
  t.after(clean);
  const store = copy();
  await store.put("flowplan-data-v1", "/api/bootstrap", entry("{}"));
  await store.save();
  await store.put("flowplan-data-v1", `/api/pages/${PAGE}`, entry("{}"));
  await store.delete("flowplan-data-v1", "/api/bootstrap");
  // The page finds neither and fetches them again (planPages in components/offline.ts).
  const reopened = copy();
  assert.deepEqual(await reopened.keys("flowplan-data-v1"), []);
  assert.equal(await reopened.usage(), 0);
  assert.deepEqual(readdirSync(join(root, "p1", "flowplan-data-v1")), ["index.json"]);
});

test("the marker is written at once, and never before the lists of what it counts", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { root, files, copy, clean } = setup();
  t.after(clean);
  const store = copy();
  await store.put("flowplan-data-v1", `/api/pages/${PAGE}`, entry("{}"));
  await store.put("flowplan-static-B1", "/fonts.css", entry("body{}", "text/css"));
  files.writes.length = 0;
  await store.put("flowplan-settings", "/__flowplan-offline", marker);
  const names = files.writes.map((path) => path.replace(/[0-9a-f]{64}/, "body"));
  assert.deepEqual(names.slice(0, 2).sort(), ["p1/flowplan-data-v1/index.json", "p1/flowplan-static-B1/index.json"]);
  assert.deepEqual(names.slice(2), ["p1/flowplan-settings/body.b", "p1/flowplan-settings/index.json"]);
  assert.equal((await copy().state()).enabled, true);
  // A list the device does not take: no marker that claims its entries.
  await store.put("flowplan-data-v1", "/api/bootstrap", entry("{}"));
  const write = files.writeText;
  files.writeText = async () => {
    throw new Error("disk");
  };
  await assert.rejects(store.put("flowplan-settings", "/__flowplan-offline", entry(JSON.stringify({ user: "u1", since: 2 }))));
  files.writeText = write;
  assert.deepEqual((await store.state()).marker, { user: "u1", since: 1 });
  // It is written with the next try.
  await store.save();
  assert.ok(indexOf(root, "flowplan-data-v1").entries["/api/bootstrap"]);
  // Switched off: gone at once.
  await store.delete("flowplan-settings", "/__flowplan-offline");
  assert.equal((await copy().state()).enabled, false);
});

test("an older build's files go only once the new one's list is written; leaving the app writes at once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { root, copy, clean } = setup();
  t.after(clean);
  const store = copy();
  await store.put("flowplan-static-B1", "/fonts.css", entry("one", "text/css"));
  await store.put("flowplan-static-B2", "/fonts.css", entry("two", "text/css"));
  await store.remove("flowplan-static-B1");
  assert.ok(indexOf(root, "flowplan-static-B2").entries["/fonts.css"]);
  await store.put("flowplan-static-B2", "/icons/a.png", entry("a", "image/png"));
  await store.leave(true);
  assert.ok(indexOf(root, "flowplan-static-B2").entries["/icons/a.png"]);
  await store.put("flowplan-static-B2", "/icons/b.png", entry("b", "image/png"));
  assert.ok(indexOf(root, "flowplan-static-B2").entries["/icons/b.png"]);
  await store.leave(false);
  await store.put("flowplan-static-B2", "/icons/c.png", entry("c", "image/png"));
  assert.equal(indexOf(root, "flowplan-static-B2").entries["/icons/c.png"], undefined);
});

// Holds the next lists back until told: { waiting } once one is on its way.
function heldLists(files: ReturnType<typeof nodeFiles>) {
  const write = files.writeText;
  let release = () => {},
    begun = () => {};
  const open = new Promise<void>((resolve) => (release = resolve)),
    waiting = new Promise<void>((resolve) => (begun = resolve));
  files.writeText = async (path, text) => {
    begun();
    await open;
    return write(path, text);
  };
  return { waiting, release };
}
// One file operation at a time, as on the device (FlowplanOfflineFiles.queue).
function inOrder(files: ReturnType<typeof nodeFiles>) {
  let last: Promise<unknown> = Promise.resolve();
  const queued = <A extends unknown[], R>(run: (...args: A) => Promise<R>) => (...args: A) => {
    const next = last.then(() => run(...args));
    last = next.catch(() => {});
    return next;
  };
  files.write = queued(files.write);
  files.writeText = queued(files.writeText);
  files.remove = queued(files.remove);
  files.list = queued(files.list);
}

test("a cache looked into while it is removed leaves no entries behind", async (t) => {
  const { files, copy, clean } = setup();
  t.after(clean);
  const store = copy();
  await store.put("flowplan-static-B1", "/fonts.css", entry("one", "text/css"));
  await store.save();
  await store.put("flowplan-static-B2", "/icons/a.png", entry("a", "image/png"));
  const { waiting, release } = heldLists(files);
  const removed = store.remove("flowplan-static-B1");
  await waiting;
  // A picture the page looks for in any cache.
  await store.has(null, "/icons/none.png");
  release();
  assert.equal(await removed, true);
  assert.deepEqual(await store.keys("flowplan-static-B1"), []);
  assert.equal(await store.has(null, "/fonts.css"), false);
  assert.equal(await store.usage(), 1);
});

test("a profile removed while its marker waits for the lists leaves nothing on the device", async (t) => {
  const { files, copy, clean } = setup();
  t.after(clean);
  const store = copy();
  await store.put("flowplan-data-v1", "/api/bootstrap", entry("{}"));
  const { waiting, release } = heldLists(files);
  inOrder(files);
  const put = store.put("flowplan-settings", "/__flowplan-offline", marker);
  await waiting;
  const wiped = store.wipe();
  release();
  await Promise.all([put.catch(() => {}), wiped]);
  // The page may still be there for a moment.
  assert.notEqual(await store.put("flowplan-data-v1", "/api/bootstrap", entry("{}")), true);
  await store.save();
  assert.deepEqual(await store.names(), []);
});

test("the sizes of the entries come from the list, no body is read", async (t) => {
  const { files, copy, clean } = setup();
  t.after(clean);
  const store = copy();
  await store.put("flowplan-data-v1", "/api/bootstrap", entry("123"));
  await store.put("flowplan-data-v1", `/api/pages/${PAGE}`, entry("ü"));
  await store.save();
  files.read = async () => assert.fail("a body was read");
  for (const each of [store, copy()])
    assert.deepEqual(await each.sizes("flowplan-data-v1"), [["/api/bootstrap", 3], [`/api/pages/${PAGE}`, 2]]);
});

test("what is taken is counted as it changes, without looking through the folders again", async (t) => {
  const { root, files, copy, clean } = setup();
  t.after(clean);
  const first = copy();
  await first.put("flowplan-static-B1", "/fonts.css", entry("12345", "text/css"));
  await first.put("flowplan-data-v1", "/api/bootstrap", entry("123"));
  await first.save();
  const store = copy();
  assert.equal(await store.usage(), 8);
  let listed = 0;
  const list = files.list;
  files.list = (path) => {
    listed++;
    return list(path);
  };
  await store.put("flowplan-data-v1", "/api/bootstrap", entry("1234567"));
  await store.put("flowplan-data-v1", `/api/pages/${PAGE}`, entry("12"));
  assert.equal(await store.usage(), 14);
  assert.equal(listed, 0);
  files.list = list;
  await store.delete("flowplan-data-v1", "/api/bootstrap");
  assert.equal(await store.usage(), 7);
  // A body that is gone counts no more.
  await store.save();
  rmSync(join(root, "p1", "flowplan-data-v1", indexOf(root, "flowplan-data-v1").entries[`/api/pages/${PAGE}`].file));
  assert.equal(await store.match("flowplan-data-v1", `/api/pages/${PAGE}`), null);
  assert.equal(await store.usage(), 5);
  await store.remove("flowplan-static-B1");
  assert.equal(await store.usage(), 0);
});

test("delete, remove and wipe; profiles stay apart", async (t) => {
  const { root, files, copy, clean } = setup();
  t.after(clean);
  const work = copy("work"),
    home = copy("home");
  await work.put("flowplan-data-v1", `/api/pages/${PAGE}`, entry('{"t":"work"}'));
  await home.put("flowplan-data-v1", `/api/pages/${PAGE}`, entry('{"t":"home"}'));
  assert.equal(Buffer.from((await home.match("flowplan-data-v1", `/api/pages/${PAGE}`))!.body, "base64").toString(), '{"t":"home"}');
  assert.equal(await work.delete("flowplan-data-v1", `/api/pages/${PAGE}`), true);
  assert.equal(await work.delete("flowplan-data-v1", `/api/pages/${PAGE}`), false);
  await work.put("flowplan-static-B1", "/fonts.css", entry("body{}", "text/css"));
  assert.equal(await work.remove("flowplan-static-B1"), true);
  assert.equal(await work.remove("flowplan-static-B1"), false);
  assert.deepEqual(await work.names(), ["flowplan-data-v1"]);
  await work.wipe();
  assert.deepEqual(await files.list(""), ["home"]);
  await wipeProfile(files, "home");
  assert.deepEqual(await files.list(""), []);
  // Names that could leave the folder are refused before any file is touched.
  assert.throws(() => new OfflineCopy("../x", files, sha256));
  await wipeProfile(files, "..");
  assert.ok(existsSync(root));
});

test("a full device or profile refuses more", async (t) => {
  const { copy, clean } = setup(300 * 1024 * 1024 + 4);
  t.after(clean);
  assert.equal(await copy().put("flowplan-data-v1", "/api/bootstrap", entry("0123456789")), "full");
  const estimate = await copy().estimate();
  assert.deepEqual(estimate, { usage: 0, quota: 4 });
});

test("the path rules of the Swift side", () => {
  for (const ok of ["p1", "p1/flowplan-data-v1", "p1/flowplan-data-v1/index.json", `p1/flowplan-static-B_1/${"a".repeat(64)}.b`]) checkPath(ok);
  for (const bad of ["", "..", "p1/..", "p1/.hidden", "/abs", "p1//x", "a/b/c/d/e", "p1/x y", "p1/ü"]) assert.throws(() => checkPath(bad), bad);
  checkPath("", true);
});

test("the page's calls are answered by the profile's copy", async (t) => {
  const { copy, clean } = setup();
  t.after(clean);
  const store = copy();
  const call = (op: string, args: Record<string, unknown> = {}) => answerOffline(store, parseOfflineMessage({ type: "offline", id: 1, op, ...args })!);
  assert.deepEqual(await call("put", { cache: "flowplan-settings", key: "/__flowplan-offline", entry: marker }), { ok: true, value: true });
  assert.deepEqual(await call("put", { cache: "flowplan-data-v1", key: "/api/command", entry: entry("{}") }), { ok: true, value: false });
  assert.deepEqual(await call("names"), { ok: true, value: ["flowplan-settings"] });
  assert.deepEqual(await call("keys", { cache: "flowplan-settings" }), { ok: true, value: ["/__flowplan-offline"] });
  assert.deepEqual(await call("sizes", { cache: "flowplan-settings" }), { ok: true, value: [["/__flowplan-offline", Buffer.from(JSON.stringify({ user: "u1", since: 1 })).length]] });
  assert.deepEqual(await call("sizes", { cache: "cookies" }), { ok: true, value: [] });
  const matched = await call("match", { cache: null, key: "/__flowplan-offline" });
  assert.equal(matched.ok && (matched.value as { status: number }).status, 200);
  assert.deepEqual(await call("state"), { ok: true, value: { enabled: true, page: false, bytes: Buffer.from(JSON.stringify({ user: "u1", since: 1 })).length } });
  assert.deepEqual(await call("has", { cache: null, key: "/__flowplan-offline" }), { ok: true, value: true });
  assert.deepEqual(await call("has", { cache: null, key: "/_next/static/chunks/none.js" }), { ok: true, value: false });
  assert.deepEqual(await call("has", { cache: null, key: "/api/command" }), { ok: true, value: false });
  assert.deepEqual(await call("nope"), { ok: false, error: "unknown" });
  assert.equal(parseOfflineMessage({ type: "offline", id: "1", op: "names" }), null);
  assert.equal(parseOfflineMessage({ type: "edges" }), null);
  assert.deepEqual(await call("remove", { cache: "flowplan-settings" }), { ok: true, value: true });
});
