// Existing database entries as the target of a capture (flowplan#1930): the
// search in "Save to" finds them, a capture goes there with its rowId – also
// from the queue – and an instance from before is asked once and never gets
// a rowId (it would ignore it and make a new record).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { captureEntries, entrySearch, NO_ENTRIES, parseEntries, searchSettled, targetMatches, type CaptureEntry, type CaptureResult, type FoundEntries } from "../src/capture";
import { captureParse, parseRememberedTarget, sameTarget, serializeTarget, settledTarget, shorthandApplies } from "../src/capture-draft";
import { CaptureQueue, entryRefused, outcomeOf, parseQueue, queuedRequest, serializeQueue, type QueuedCapture } from "../src/capture-queue";
import { captureRequest, uploadCapture } from "../src/widgets/api";

const connection = { server: "https://flowplan.example", token: "fpd_test", lang: "en" };
const DB = "0f8fad5b-d9cb-469f-a165-70867728950e";
const ROW = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const ROW2 = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const entry: CaptureEntry = { id: DB, rowId: ROW, name: "Website relaunch", kind: "entry", database: "Projects" };
const remembered = { id: DB, rowId: ROW, name: "Website relaunch", kind: "entry" };
const wire = { pageId: DB, rowId: ROW, name: "Website relaunch", database: "Projects", icon: "🌐", space: "Team", workspace: "Acme" };
const item = (extra: Partial<QueuedCapture> = {}): QueuedCapture => ({
  key: "key-12345678",
  at: 1,
  mode: "task",
  target: remembered,
  title: "Call Anna",
  text: "",
  dueToday: false,
  today: "2026-12-29",
  zone: "Europe/Berlin",
  locale: "de",
  ...extra,
});
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("the search asks with the device token and checks the answer", async () => {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const result = await captureEntries(connection, "web & co", async (url, init) => {
    calls.push({ url, headers: init.headers });
    return { status: 200, ok: true, json: async () => ({ entries: [wire] }) };
  });
  assert.deepEqual(result, { ok: true, value: [entry] });
  assert.equal(calls[0].url, "https://flowplan.example/api/mobile/capture/entries?q=web%20%26%20co&lang=en");
  assert.equal(calls[0].headers.Authorization, "Bearer fpd_test");
  // Without both ids or a name, or twice: left out; at most 20.
  const odd = [null, 3, { ...wire, rowId: undefined }, { ...wire, rowId: "../x" }, { ...wire, pageId: "x" }, { ...wire, name: " " }, wire, { ...wire, rowId: ROW.toUpperCase() }, { ...wire, rowId: ROW2, database: 5 }];
  assert.deepEqual(parseEntries({ entries: odd }), [entry, { ...entry, rowId: ROW2, database: "" }]);
  for (const value of [null, {}, { entries: {} }, []]) assert.deepEqual(parseEntries(value), []);
  const many = Array.from({ length: 30 }, (_, i) => ({ ...wire, rowId: ROW.slice(0, -2) + String(10 + i) }));
  assert.equal(parseEntries({ entries: many }).length, 20);
});

test("entries come after the matching targets; the last ones stay while they fit the text", () => {
  const targets = [
    { id: DB, name: "Web projects", kind: "database" },
    { id: ROW2, name: "Notes", kind: "document" },
  ];
  const found: FoundEntries = { query: "web", entries: [entry] };
  assert.deepEqual(targetMatches(targets, found, " web "), [targets[0], entry]);
  assert.deepEqual(targetMatches(targets, found, "websi"), [entry]);
  assert.deepEqual(targetMatches(targets, found, "webx"), []);
  // Fewer than two characters: the targets alone, as before.
  assert.deepEqual(targetMatches(targets, found, "w"), [targets[0]]);
  assert.deepEqual(targetMatches(targets, found, ""), targets);
});

test("asked a moment after the last keystroke, from two characters on; stale answers are dropped", async () => {
  const asked: string[] = [];
  const shown: FoundEntries[] = [];
  const answers = new Map<string, (result: CaptureResult<CaptureEntry[]>) => void>();
  const search = entrySearch(
    (query) => {
      asked.push(query);
      return new Promise((resolve) => answers.set(query, resolve));
    },
    (found) => shown.push(found),
    5,
  );
  search.search("w");
  search.search("we");
  search.search("web");
  await wait(30);
  assert.deepEqual(asked, ["web"]);
  search.search("webs");
  await wait(30);
  answers.get("webs")!({ ok: true, value: [entry] });
  answers.get("web")!({ ok: true, value: [] });
  await wait(1);
  assert.deepEqual(shown, [NO_ENTRIES, { query: "webs", entries: [entry] }]);
  // Closed meanwhile: neither asked nor shown.
  search.search("other");
  search.stop();
  await wait(30);
  assert.deepEqual(asked, ["web", "webs"]);
});

test("an instance from before (404) is not asked again; another failure is", async () => {
  for (const [status, times] of [[404, 1], [0, 2], [500, 2]] as const) {
    let asked = 0;
    const shown: FoundEntries[] = [];
    const search = entrySearch(
      async () => {
        asked++;
        return { ok: false, status, error: "x" };
      },
      (found) => shown.push(found),
      1,
    );
    for (const text of ["web", "website"]) {
      search.search(text);
      await wait(20);
    }
    assert.equal(asked, times, String(status));
    assert.ok(shown.every((found) => !found.entries.length));
    // The search is over, with nothing found or without an answer.
    assert.equal(searchSettled(shown.at(-1)!, "website"), true, String(status));
    assert.equal(!!shown.at(-1)!.failed, status !== 404, String(status));
  }
});

test("nothing is called not found before the answer for the text is there", () => {
  const found: FoundEntries = { query: "web", entries: [] };
  assert.equal(searchSettled(found, " web "), true);
  assert.equal(searchSettled(found, "webs"), false);
  // Fewer than two characters: the instance is not asked.
  assert.equal(searchSettled(NO_ENTRIES, "x"), true);
});

test("the requests carry the entry's rowId, and none for a page or database", async () => {
  const base = { mode: "task" as const, targetId: DB, title: "Call Anna", text: "", dueToday: false, today: "2026-12-29" };
  const into = captureRequest({ ...base, rowId: ROW });
  assert.deepEqual(into.body, { targetId: DB, rowId: ROW, title: "Call Anna" });
  assert.equal("rowId" in captureRequest(base).body, false);
  // Another place is another capture: a new Idempotency-Key.
  assert.notEqual(into.fingerprint, captureRequest(base).fingerprint);

  const fields: Record<string, string>[] = [];
  const uploader = async (request: { fields: Record<string, string> }) => {
    fields.push(request.fields);
    return { status: 200, body: "{}" };
  };
  const file = { uri: "file:///a.jpg", name: "a.jpg", type: "image/jpeg" };
  await uploadCapture(connection, { targetId: DB, rowId: ROW, type: "photo", file }, undefined, "key-12345678", uploader as never);
  await uploadCapture(connection, { targetId: DB, type: "photo", file }, undefined, "key-12345678", uploader as never);
  assert.deepEqual(fields.map((f) => [f.targetId, f.rowId]), [[DB, ROW], [DB, undefined]]);

  const bodies: Record<string, unknown>[] = [];
  const fetcher = async (_url: string, init: { body?: unknown }) => {
    bodies.push(JSON.parse(String(init.body)));
    return { status: 200, ok: true, json: async () => ({ title: "x" }) };
  };
  await captureParse(connection, "x", "2026-12-29", fetcher, DB, ROW);
  await captureParse(connection, "x", "2026-12-29", fetcher, DB, "../x");
  await captureParse(connection, "x", "2026-12-29", fetcher, null, ROW);
  assert.deepEqual(bodies.map((b) => [b.targetId, b.rowId]), [[DB, ROW], [DB, undefined], [undefined, undefined]]);
  // Chips as for a document: a task's, not a note's.
  assert.equal(shorthandApplies("task", "entry"), true);
  assert.equal(shorthandApplies("note", "entry"), false);
});

test("the queue keeps the rowId, sends it, and lets go of it with another target", async () => {
  let stored: string | null = null;
  const sent: Record<string, unknown>[] = [];
  const queue = new CaptureQueue(
    {
      read: async () => stored,
      write: async (_profile, text) => {
        stored = text;
      },
      keep: async (_profile, _key, file) => file,
      drop: async () => {},
    },
    async (_profile, waiting) => {
      sent.push(queuedRequest(waiting).body);
      return sent.length === 1 ? { ok: false, status: 404, error: "Gone" } : { ok: true, value: {} };
    },
  );
  await queue.add("p1", item());
  assert.deepEqual(parseQueue(stored)[0].target, remembered);
  await queue.flush("p1");
  assert.deepEqual([sent[0].targetId, sent[0].rowId], [DB, ROW]);
  assert.equal((await queue.items("p1"))[0].failed?.status, 404);
  await queue.retarget("p1", "key-12345678", { ...remembered, rowId: ROW2 });
  assert.equal(parseQueue(stored)[0].target.rowId, ROW2);
  await queue.retarget("p1", "key-12345678", { id: DB, name: "Projects", kind: "database" });
  await queue.flush("p1");
  assert.equal("rowId" in sent[1], false);
  assert.match(readFileSync(join(import.meta.dirname, "../src/capture-queue.ts"), "utf8"), /rowId: item\.target\.rowId, file \}/);
});

test("a stored entry without a proper rowId never reads as its database", () => {
  for (const rowId of [undefined, "", "../x", 3]) {
    assert.deepEqual(parseQueue(JSON.stringify([item({ target: { ...remembered, rowId: rowId as string } })])), [], String(rowId));
    assert.equal(parseRememberedTarget(JSON.stringify({ ...remembered, rowId })), null, String(rowId));
  }
  // A page or database has none.
  const database = { id: DB, name: "Projects", kind: "database" };
  assert.deepEqual(parseQueue(serializeQueue([item({ target: { ...database, rowId: ROW } })]))[0].target, database);
  assert.deepEqual(parseRememberedTarget(JSON.stringify({ ...database, rowId: ROW })), database);
});

test("the last target may be an entry: it stays although the list lacks it", () => {
  assert.deepEqual(parseRememberedTarget(serializeTarget(remembered)), remembered);
  const database = { id: DB, name: "Projects", kind: "database" };
  const notes = { id: ROW2, name: "Notes", kind: "document" };
  assert.equal(settledTarget(remembered, remembered, [notes]), remembered);
  assert.equal(settledTarget(remembered, remembered, [database, notes]), remembered);
  // Chosen meanwhile: the entry's own database, or an entry of the remembered one.
  assert.equal(settledTarget(database, remembered, [notes, database]), database);
  assert.equal(settledTarget(remembered, database, [database]), remembered);
  // Pages and databases as before: the current name, or the first choice.
  assert.deepEqual(settledTarget({ ...database, name: "Old" }, { ...database, name: "Old" }, [notes, database]), database);
  assert.deepEqual(settledTarget(database, database, [notes]), notes);
  assert.equal(settledTarget(database, database, []), null);
  assert.ok(sameTarget(entry, remembered) && !sameTarget(entry, database) && !sameTarget(null, null));
});

test("refused by the instance (gone, no permission): kept as refused, with 'Save elsewhere'", () => {
  for (const status of [403, 404]) {
    const answer = { ok: false as const, status, error: "x" };
    assert.equal(entryRefused(remembered, answer), true);
    assert.equal(outcomeOf(answer), "refused");
    assert.equal(entryRefused({}, answer), false);
  }
  assert.equal(entryRefused(remembered, { ok: false, status: 413, error: "too big" }), false);
  assert.equal(entryRefused(remembered, { ok: false, signedOut: true }), false);
  assert.equal(entryRefused(remembered, { ok: true, value: {} }), false);
});
