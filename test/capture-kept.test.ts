import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { keptEmpty, MAX_KEPT, parseKept, serializeKept, withKept, withoutKept, type KeptCapture } from "../src/capture-kept";
import { offerUnreachable, type CaptureProperty } from "../src/capture-fields";

const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");
const DB = "0f8fad5b-d9cb-469f-a165-70867728950e";
const target = { id: DB, name: "Backlog", kind: "database" };
const draft = (over: Partial<KeptCapture> = {}): KeptCapture => ({ id: "draft-0001", title: "Call Anna", text: "", asTask: true, target, properties: [], template: undefined, ...over });

test("a draft is kept with everything entered and read back the same", () => {
  const properties: CaptureProperty[] = [
    { field: { id: "n", name: "Price", type: "number", unit: "EUR" }, value: "1.234,5" },
    { field: { id: "p", name: "Owner", type: "person", multiple: false }, value: "u1", titles: { u1: "Anna" } },
    { field: { id: "r", name: "Project", type: "relation", multiple: true, relation: { title: "Projects" } }, value: ["r1"], titles: { r1: "Launch" } },
    { field: { id: "c", name: "Paid", type: "checkbox" }, value: false },
    { field: { id: "d", name: "Due", type: "date" }, value: "2026-12-30T09:00" },
    { field: { id: "s", name: "Status", type: "select", options: ["Open"] }, value: "Open" },
  ];
  const items = [draft({ properties, template: { id: DB, name: "Bug" }, text: "Line 1\nLine 2" }), draft({ id: "draft-0002", template: null })];
  assert.deepEqual(parseKept(serializeKept(items)), items);
  assert.equal(serializeKept([]), null);
});

test("what is not a draft is left out", () => {
  for (const raw of [null, "", "{", "{}", "[1,null]", '[{"id":"x","title":"a"}]', '[{"id":"draft-0001","title":" "}]']) assert.deepEqual(parseKept(raw), [], String(raw));
  // Properties belong to their target: without a valid one they go.
  const [item] = parseKept(JSON.stringify([{ ...draft(), target: { id: "../x" }, template: null, properties: [{ field: { id: "c", name: "Paid", type: "checkbox" }, value: true }] }]));
  assert.deepEqual([item.target, item.properties, item.template], [null, [], undefined]);
});

test("each filling of the form has one draft; an emptied one goes, older ones stay", () => {
  const first = draft();
  let items = withKept([], first);
  items = withKept(items, draft({ id: "draft-0002", title: "From Siri" }));
  items = withKept(items, { ...first, title: "Call Anna tomorrow" });
  assert.deepEqual(items.map((item) => item.title), ["From Siri", "Call Anna tomorrow"]);
  assert.deepEqual(withKept(items, draft({ id: "draft-0002", title: " " })).map((item) => item.id), ["draft-0001"]);
  assert.deepEqual(withoutKept(items, "draft-0001").map((item) => item.id), ["draft-0002"]);
  // Only the target: the sheet remembers it anyway.
  assert.equal(keptEmpty(draft({ title: "" })), true);
  assert.equal(keptEmpty(draft({ title: "", template: null })), false);
  for (let i = 0; i < 40; i++) items = withKept(items, draft({ id: `draft-1${String(i).padStart(3, "0")}` }));
  assert.equal(items.length, MAX_KEPT);
});

test("the sheet keeps a draft on closing and on leaving the app, and drops it once saved", () => {
  const screen = read("src/screens/Capture.tsx");
  assert.match(screen, /<Button title=\{t\("close"\)\} kind="secondary" onPress=\{close\} \/>/);
  assert.match(screen, /current = false;\s*\/\/[^\n]*\n\s*keepDraft\(\);/);
  assert.match(screen, /state !== "active" && keepDraft\(\)/);
  // Its own text or target wins; the older draft waits.
  assert.match(screen, /request\.text \|\| request\.target \? null : drafts\[0\]/);
  assert.match(screen, /if \(sent\?\.profile\) dropKept\(sent\.profile, sent\.id\);/);
  // Next to the queue: gone with the profile.
  const native = read("src/native/capture-queue.ts");
  assert.match(native, /const DRAFTS = "drafts\.json";/);
  assert.match(native, /if \(dir\.exists\) dir\.delete\(\);/);
});

test("after Save: an empty form, the confirmation above the scrolled part, one record per tap", () => {
  const screen = read("src/screens/Capture.tsx");
  assert.equal(screen.match(/return settled\(sent, was\);/g)?.length, 2);
  assert.match(screen, /if \(result\.ok\) \{\s*settled\(sent, was\);/);
  assert.equal(screen.match(/if \(saving\.current \|\| /g)?.length, 2);
  const sheet = screen.slice(screen.indexOf("<SheetBody"));
  assert.ok(sheet.indexOf("{message ? (") < sheet.indexOf("<ScrollView"));
});

test("without a known target the title does not take the keyboard from the list", () => {
  const screen = read("src/screens/Capture.tsx");
  assert.match(screen, /autoFocus=\{knowsTarget\}/);
  assert.match(screen, /setChoosing\(false\);\s*setMessage\(""\);\s*focusTitle\(\);/);
});

test("the hits of a search are scrolled into view; a kept property does not take the keyboard", () => {
  const properties = read("src/screens/CaptureProperties.tsx");
  assert.match(properties, /Keyboard\.addListener\("keyboardDidShow", show\)/);
  assert.match(properties, /\[focused, hits, reveal\]/);
  assert.match(properties, /autoFocus=\{added\}/);
});

test("without a connection a line says why template and properties are missing", () => {
  assert.equal(offerUnreachable({ ok: false, status: 0, error: "" }), true);
  assert.equal(offerUnreachable({ ok: false, status: 503, error: "" }), true);
  // An instance from before 0.17.1, another answer, signed out: nothing to say.
  assert.equal(offerUnreachable({ ok: false, status: 404, error: "" }), false);
  assert.equal(offerUnreachable({ ok: false, status: 0, error: "", detail: "no properties in the answer" }), false);
  assert.equal(offerUnreachable({ ok: false, signedOut: true }), false);
  const properties = read("src/screens/CaptureProperties.tsx");
  assert.match(properties, /const offline = !answer && unreachable && database && t\("capturePropertiesOffline"\);\s+useAnnounced\(offline\);/);
  assert.match(read("src/screens/Capture.tsx"), /database=\{target\.kind === "database"\}/);
});
