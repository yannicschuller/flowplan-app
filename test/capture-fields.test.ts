// Properties and record template of a capture (flowplan#1936, #1937): what
// the instance offers, what is sent, and what the queue keeps – nothing for
// instances from before, and captures of older app versions still go.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  captureExtras,
  captureOffer,
  captureRecords,
  chooseTemplate,
  dateValue,
  movedExtras,
  newProperty,
  numberInvalid,
  numberOf,
  offersProperties,
  parseOffer,
  parseRecords,
  pick,
  pickerDate,
  shownTemplate,
  skippedOf,
  withoutTime,
  withTime,
  type CaptureField,
  type CaptureProperty,
} from "../src/capture-fields";
import { CaptureQueue, parseQueue, queuedRequest, serializeQueue, type QueuedCapture, type SentCapture } from "../src/capture-queue";
import { captureRequest } from "../src/widgets/api";

const connection = { server: "https://flowplan.example", token: "fpd_test", lang: "en" };
const DB = "0f8fad5b-d9cb-469f-a165-70867728950e";
const DB2 = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const ROW = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const TPL = "11111111-2222-4333-8444-555555555555";
const TPL2 = "11111111-2222-4333-8444-666666666666";
const answering = (status: number, body: unknown, calls: { url: string; headers: Record<string, string> }[] = []) => async (url: string, init: { headers: Record<string, string> }) => {
  calls.push({ url, headers: init.headers });
  return { status, ok: status < 400, json: async () => body };
};
const wire = {
  target: { id: DB, kind: "database" },
  fields: [
    { id: "s", name: "Status", type: "select", options: ["Open", "Done"], shorthand: "tag" },
    { id: "d", name: "Due", type: "date" },
    { id: "day", name: "Day", type: "date", noTime: true },
    { id: "n", name: "Price", type: "number", unit: "€" },
    { id: "p", name: "Owner", type: "person", multiple: false },
    { id: "r", name: "Project", type: "relation", multiple: true, relation: { title: "Projects" } },
  ],
  members: [{ id: "u1", name: "Anna" }],
  templates: [
    { id: TPL, name: "Meeting", default: true },
    { id: TPL2, name: "Bug", default: false },
  ],
};
const field = (id: string) => parseOffer(wire)!.fields.find((each) => each.id === id)!;
const item = (extra: Partial<QueuedCapture> = {}): QueuedCapture => ({
  key: "key-12345678",
  at: 1,
  mode: "task",
  target: { id: DB, name: "Tasks", kind: "database" },
  title: "Call Anna",
  text: "",
  dueToday: false,
  today: "2026-12-29",
  zone: "Europe/Berlin",
  locale: "de",
  ...extra,
});

test("asks for the target's properties with the device token", async () => {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const result = await captureOffer(connection, DB, answering(200, wire, calls));
  assert.equal(calls[0].url, `https://flowplan.example/api/mobile/capture/fields?target=${DB}&lang=en`);
  assert.equal(calls[0].headers.Authorization, "Bearer fpd_test");
  assert.ok(result.ok);
  assert.deepEqual(result.value, {
    fields: [
      { id: "s", name: "Status", type: "select", options: ["Open", "Done"] },
      { id: "d", name: "Due", type: "date" },
      { id: "day", name: "Day", type: "date", noTime: true },
      { id: "n", name: "Price", type: "number", unit: "€" },
      { id: "p", name: "Owner", type: "person", multiple: false },
      { id: "r", name: "Project", type: "relation", multiple: true, relation: { title: "Projects" } },
    ],
    members: [{ id: "u1", title: "Anna" }],
    templates: wire.templates,
  });
});

test("an instance from before, or another answer: nothing is offered", async () => {
  for (const [status, body] of [[404, { error: "Nicht gefunden" }], [404, null], [200, null], [200, {}], [200, []], [200, { fields: "x" }], [500, null]] as const)
    assert.equal((await captureOffer(connection, DB, answering(status, body))).ok, false, `${status} ${JSON.stringify(body)}`);
  // A document: no properties, no templates.
  assert.deepEqual(parseOffer({ fields: [], members: [], templates: [] }), { fields: [], members: [], templates: [] });
});

test("the answer is checked: unknown types, missing names, repeated ids and empty pickers are left out", () => {
  const offer = parseOffer({
    fields: [
      null,
      7,
      { id: "a", name: " ", type: "text" },
      { id: "", name: "A", type: "text" },
      { id: "x".repeat(201), name: "A", type: "text" },
      { id: "f", name: "Files", type: "files" },
      { id: "s", name: "Status", type: "select", options: [] },
      { id: "p", name: "Owner", type: "person" },
      { id: "t", name: "T".repeat(400), type: "text", options: ["x"] },
      { id: "t", name: "Again", type: "text" },
      { id: "m", name: "Tags", type: "multiselect", options: ["a", "a", 3, " ", "o".repeat(501), "b"] },
    ],
    members: [{ id: "u1" }, { id: 3, name: "x" }],
    templates: [{ id: "x", name: "No id" }, { id: TPL, name: "" }, { id: TPL, name: "One", default: true }, { id: TPL, name: "Again" }, { id: TPL2, name: "Two", default: true }],
  })!;
  assert.deepEqual(offer.fields, [
    { id: "t", name: "T".repeat(200), type: "text" },
    { id: "m", name: "Tags", type: "multiselect", options: ["a", "b"] },
  ]);
  assert.deepEqual(offer.members, []);
  assert.deepEqual(offer.templates, [
    { id: TPL, name: "One", default: true },
    { id: TPL2, name: "Two", default: false },
  ]);
  assert.equal(parseOffer({ fields: [], templates: Array.from({ length: 80 }, (_, i) => ({ id: TPL.slice(0, -2) + String(10 + i), name: "T" })) })!.templates.length, 50);
});

test("a relation's records: by title, checked", async () => {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const result = await captureRecords(connection, DB, "a&b", " web ", answering(200, { records: [{ id: ROW, title: "Website" }, { id: ROW, title: "Twice" }, { id: "x" }, null] }, calls));
  assert.deepEqual(result, { ok: true, value: [{ id: ROW, title: "Website" }] });
  assert.equal(calls[0].url, `https://flowplan.example/api/mobile/capture/records?target=${DB}&field=a%26b&q=web&lang=en`);
  for (const value of [null, {}, { records: 1 }]) assert.deepEqual(parseRecords(value), []);
});

test("only for a new record: a database, or a kind not known yet", () => {
  assert.equal(offersProperties({ kind: "database" }), true);
  assert.equal(offersProperties({}), true);
  assert.equal(offersProperties({ kind: "entry", rowId: ROW }), false);
  assert.equal(offersProperties({ kind: "database", rowId: ROW }), false);
  assert.equal(offersProperties({ kind: "document" }), false);
  assert.equal(offersProperties(null), false);
});

test("the values as the instance takes them; what was left empty is not sent", () => {
  const today = "2026-12-29";
  const of = (each: CaptureField, value: CaptureProperty["value"]) => ({ field: each, value });
  const box: CaptureField = { id: "c", name: "Paid", type: "checkbox" };
  const tags: CaptureField = { id: "m", name: "Tags", type: "multiselect", options: ["a", "b"] };
  const single: CaptureField = { id: "r1", name: "Parent", type: "relation", multiple: false };
  const text: CaptureField = { id: "t", name: "Note", type: "text" };
  const people: CaptureField = { id: "pp", name: "Team", type: "person", multiple: true };
  assert.deepEqual([newProperty(box, today).value, newProperty(field("d"), today).value, newProperty(tags, today).value, newProperty(single, today).value, newProperty(field("s"), today).value], [true, today, [], [], ""]);

  let relation = pick(newProperty(field("r"), today), { id: ROW, title: "Website" });
  relation = pick(relation, { id: DB2, title: "App" });
  assert.deepEqual(relation.titles, { [ROW]: "Website", [DB2]: "App" });
  assert.deepEqual(pick(relation, { id: ROW, title: "Website" }).value, [DB2]);
  // One record only: a list all the same; the next one takes its place.
  const parent = pick(pick(newProperty(single, today), { id: ROW, title: "A" }), { id: DB2, title: "B" });
  assert.deepEqual(parent.value, [DB2]);

  assert.deepEqual(
    captureExtras(
      [
        of(box, false),
        of(tags, ["a"]),
        relation,
        parent,
        pick(newProperty(people, today), { id: "u1", title: "Anna" }),
        pick(newProperty(field("p"), today), { id: "u1", title: "Anna" }),
        pick(newProperty(field("s"), today), { id: "Open", title: "Open" }),
        of(field("n"), " 1,5 "),
        of(field("d"), "2026-12-30T09:30"),
        of(field("day"), "2026-12-30T09:30"),
        of(text, " Hello "),
      ],
      undefined,
    ),
    {
      fields: { c: false, m: ["a"], r: [ROW, DB2], r1: [DB2], pp: ["u1"], p: "u1", s: "Open", n: 1.5, d: "2026-12-30T09:30", day: "2026-12-30", t: "Hello" },
      fieldNames: ["Paid", "Tags", "Project", "Parent", "Team", "Owner", "Status", "Price", "Due", "Day", "Note"],
    },
  );
  assert.deepEqual(captureExtras([of(text, "  "), of(tags, []), of(field("s"), ""), of(field("n"), ""), of(field("d"), "soon")], undefined), {});
  const many = Array.from({ length: 40 }, (_, i) => of({ ...text, id: `t${i}` }, "x"));
  assert.equal(Object.keys(captureExtras(many, undefined).fields!).length, 30);
});

test("numbers as on the web; anything else is said, not left out", () => {
  const same: [string, number | null][] = [
    ["1234,5", 1234.5],
    ["1.234,5", 1234.5],
    ["1,234.5", 1234.5],
    ["1.234.567,89", 1234567.89],
    ["1.234.567", 1234567],
    ["1\u00a0234,5", 1234.5],
    ["\u22123", -3],
    ["-3", -3],
    [".5", 0.5],
    ["0", 0],
    ["12,50 \u20ac", 12.5],
    ["$1,234.50", 1234.5],
    ["1e5", 100000],
    ["", null],
    ["viel", null],
    ["1,2,3", null],
    ["1.23,456.7", null],
    ["12abc", null],
    ["0x10", null],
    ["-", null],
    ["1 2", null],
    ["1.", null],
  ];
  for (const lang of ["de", "en", "fr", "pt-BR", "zh"] as const) for (const [text, number] of same) assert.equal(numberOf(text, lang), number, `${lang}: ${text}`);
  // One separator before exactly three digits: by the language.
  assert.equal(numberOf("1.234", "de"), 1234);
  assert.equal(numberOf("1.234", "en"), 1.234);
  assert.equal(numberOf("1,234", "de"), 1.234);
  assert.equal(numberOf("1,234", "en"), 1234);
  // Hermes lacks what the web's file uses.
  const source = readFileSync(join(import.meta.dirname, "../src/number-input.ts"), "utf8").replace(/^\/\/.*$/gm, "");
  assert.doesNotMatch(source, /\\p\{|formatToParts/);
  assert.equal(numberInvalid({ field: field("n"), value: "abc" }), true);
  assert.equal(numberInvalid({ field: field("n"), value: " " }), false);
  assert.equal(numberInvalid({ field: field("s"), value: "abc" }), false);
});

test("dates are the device's wall time", () => {
  for (const value of ["2026-12-30", "2026-03-29", "2026-12-30T09:05", "2026-12-30T00:00"]) assert.equal(dateValue(pickerDate(value), value.includes("T")), value);
  assert.equal(withTime("2026-12-30", new Date(2026, 11, 29, 8, 40)), "2026-12-30T09:00");
  assert.equal(withTime("2026-12-30", new Date(2026, 11, 29, 23, 40)), "2026-12-30T23:00");
  assert.equal(withoutTime("2026-12-30T09:00"), "2026-12-30");
});

test("the template: the default is preselected and not sent, another or none is", () => {
  const { templates } = parseOffer(wire)!;
  assert.equal(shownTemplate(templates, undefined)?.id, TPL);
  assert.equal(shownTemplate(templates, null), null);
  assert.equal(chooseTemplate(templates, TPL), undefined);
  assert.equal(chooseTemplate(templates, null), null);
  assert.deepEqual(chooseTemplate(templates, TPL2), { id: TPL2, name: "Bug" });
  // Without a default "No template" is what happens anyway.
  const none = templates.map((each) => ({ ...each, default: false }));
  assert.equal(shownTemplate(none, undefined), null);
  assert.equal(chooseTemplate(none, null), undefined);
  assert.deepEqual(captureExtras([], undefined), {});
  assert.deepEqual(captureExtras([], null), { templateId: null });
  assert.deepEqual(captureExtras([], { id: TPL2, name: "Bug" }), { templateId: TPL2, templateName: "Bug" });
});

test("the request has fields and templateId only when chosen, never for an entry", () => {
  const base = { mode: "note" as const, targetId: DB, title: "Call Anna", text: "", dueToday: false, today: "2026-12-29", shorthand: { locale: "de", zone: "Europe/Berlin" } };
  const plain = captureRequest(base);
  for (const none of [{ fields: undefined, templateId: undefined }, { fields: {} }]) assert.deepEqual(captureRequest({ ...base, ...none }), plain);
  assert.equal("fields" in plain.body || "templateId" in plain.body, false);
  const set = captureRequest({ ...base, fields: { d: "2026-12-30T09:30" }, templateId: null });
  assert.deepEqual([set.body.fields, set.body.templateId, set.body.zone], [{ d: "2026-12-30T09:30" }, null, "Europe/Berlin"]);
  // Another value is another capture: a new Idempotency-Key.
  assert.notEqual(set.fingerprint, plain.fingerprint);
  assert.deepEqual(captureRequest({ ...base, rowId: ROW, fields: { a: 1 }, templateId: TPL }).body, captureRequest({ ...base, rowId: ROW }).body);
});

test("a waiting capture keeps properties and template and sends them; skipped ones come back", async () => {
  let stored: string | null = null;
  const bodies: Record<string, unknown>[] = [];
  const arrived: SentCapture[] = [];
  const files = {
    read: async () => stored,
    write: async (_profile: string, text: string | null) => {
      stored = text;
    },
    keep: async (_profile: string, _key: string, file: never) => file,
    drop: async () => {},
  };
  const extras = { fields: { n: 1.5, c: true, r: [ROW] }, fieldNames: ["Price", "Paid", "Project"], templateId: TPL2, templateName: "Bug" };
  await new CaptureQueue(files, async () => ({ ok: false, status: 0, error: "" })).add("p1", item(extras));
  // The app started again: read from the file.
  const queue = new CaptureQueue(files, async (_profile, waiting) => {
    bodies.push(queuedRequest(waiting).body);
    return { ok: true, value: { url: "/p/1", skipped: ["Paid", 3, ""] } };
  });
  queue.onChange((_profile, _items, sent) => arrived.push(...sent));
  await queue.flush("p1");
  assert.deepEqual([bodies[0].fields, bodies[0].templateId, bodies[0].zone], [extras.fields, TPL2, "Europe/Berlin"]);
  assert.deepEqual(arrived, [{ key: "key-12345678", url: "/p/1", skipped: ["Paid"] }]);
  assert.equal(stored, null);
});

test("a capture queued by an older version of the app is read and sent as before", () => {
  const [old] = parseQueue(JSON.stringify([item()]));
  assert.deepEqual(old, item());
  const { body } = queuedRequest(old);
  assert.equal("fields" in body || "templateId" in body, false);
});

test("stored properties are read carefully", () => {
  const read = (extra: Record<string, unknown>) => {
    const { fields, fieldNames, templateId, templateName } = parseQueue(JSON.stringify([{ ...item(), ...extra }]))[0];
    return { fields, fieldNames, templateId, templateName };
  };
  const none = { fields: undefined, fieldNames: undefined, templateId: undefined, templateName: undefined };
  for (const fields of [null, "x", [], {}, { a: null }, { a: { b: 1 } }, { a: [] }, { a: [1] }, { "": "x" }, { a: "x".repeat(2001) }]) assert.deepEqual(read({ fields }), none, JSON.stringify(fields).slice(0, 40));
  assert.deepEqual(read({ fields: { a: 0, b: null, c: false }, fieldNames: ["A", 3, "C"], templateId: "../x" }), { ...none, fields: { a: 0, c: false }, fieldNames: ["A", "C"] });
  assert.equal(read({ templateId: null }).templateId, null);
  // Never with an entry, a photo or a voice memo.
  const entry = parseQueue(serializeQueue([item({ target: { id: DB, name: "X", kind: "entry", rowId: ROW }, fields: { a: 1 }, templateId: TPL })]))[0];
  assert.equal("fields" in entry || "templateId" in entry, false);
  const photo = parseQueue(serializeQueue([item({ mode: "photo", file: { uri: "file:///a.jpg", name: "a.jpg", type: "image/jpeg" }, fields: { a: 1 } })]))[0];
  assert.equal("fields" in photo, false);
});

test("'Save elsewhere': another place drops properties and template and says their names", async () => {
  const extras = { fields: { n: 1 }, fieldNames: ["Price"], templateId: TPL2, templateName: "Bug" };
  const refused = (status: number) => ({ ...item(extras), failed: { status, error: "x" } });
  assert.deepEqual(movedExtras(refused(403), { id: DB2 }), { kept: {}, dropped: ["Bug", "Price"] });
  assert.deepEqual(movedExtras(refused(403), { id: DB, rowId: ROW }), { kept: {}, dropped: ["Bug", "Price"] });
  assert.deepEqual(movedExtras(refused(403), { id: DB }), { kept: extras, dropped: [] });
  // Not found may be the template: the same database takes it without.
  assert.deepEqual(movedExtras(refused(404), { id: DB }), { kept: { fields: { n: 1 }, fieldNames: ["Price"] }, dropped: ["Bug"] });
  assert.deepEqual(movedExtras({ ...item({ templateId: null }), failed: { status: 404 } }, { id: DB }), { kept: { templateId: null }, dropped: [] });
  assert.deepEqual(movedExtras(item(), { id: DB2 }), { kept: {}, dropped: [] });

  const queue = new CaptureQueue({ read: async () => null, write: async () => {}, keep: async (_p, _k, file) => file, drop: async () => {} }, async () => ({ ok: false, status: 403, error: "x" }));
  await queue.add("p1", item(extras));
  await queue.flush("p1");
  await queue.retarget("p1", "key-12345678", { id: DB2, name: "Other", kind: "database" });
  assert.deepEqual(await queue.items("p1"), [item({ target: { id: DB2, name: "Other", kind: "database" } })]);
});

test("the names of properties not taken, from any answer", () => {
  assert.deepEqual(skippedOf({ skipped: [" Status ", "", null, "Due"] }), ["Status", "Due"]);
  for (const value of [null, {}, { skipped: "Status" }]) assert.deepEqual(skippedOf(value), []);
});

test("the sheet offers them for a note or task only, and says what was not taken", () => {
  const screen = readFileSync(join(import.meta.dirname, "../src/screens/Capture.tsx"), "utf8");
  const typed = screen.slice(screen.indexOf('{mode === "note" || mode === "task" ? ('), screen.indexOf('{mode === "voice" ? ('));
  assert.match(typed, /offersProperties\(target\) \? <CaptureProperties /);
  assert.equal(screen.match(/<CaptureProperties /g)?.length, 1);
  assert.match(screen, /extras\.place === place \? extras : NO_EXTRAS/);
  assert.match(screen, /finish\(result\.value\.url, target\.name, skippedOf\(result\.value\)\)/);
  assert.match(screen, /arrived\.skipped/);
});
