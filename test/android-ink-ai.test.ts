// Android: handwriting with ML Kit Digital Ink Recognition and the
// on-device model with Gemini Nano (ML Kit's Prompt API) – the same bridge
// contracts as on iOS (flowplan#1470).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { androidInkPayload, inkLineGroups, inkResult, type InkStroke } from "../modules/flowplan-ink/src/ink";
import { aiSchema, aiErrorCode, type AiSchemaNode } from "../modules/flowplan-ai/src/ai";
import { fitSchema, guidedRequest, guidedResult, jsonSchema } from "../modules/flowplan-ai/src/guided";

const root = join(__dirname, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

// A "word" of strokes: a few strokes of the given height at x…x+width.
const word = (x: number, y: number, width: number, height = 20): InkStroke[] =>
  Array.from({ length: 3 }, (_, i) => ({ points: [[x + (i * width) / 3, y], [x + ((i + 1) * width) / 3, y + height]] as [number, number][] }));

test("strokes are grouped into lines in reading order, written order kept within a line", () => {
  const strokes = [
    ...word(10, 100, 60), // second row, left
    ...word(10, 20, 80), // first row
    ...word(90, 102, 50), // second row, right (slightly lower)
    { points: [[40, 8], [41, 9]] as [number, number][] }, // the dot of an i over the first row
  ];
  const lines = inkLineGroups({ id: "a", width: 400, height: 400, strokes });
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0].box, [10, 8, 80, 32]);
  assert.equal(lines[0].strokes.length, 4);
  assert.equal(lines[1].strokes.length, 6);
  // Written order: the second row's left word was written first.
  assert.deepEqual(lines[1].strokes[0], strokes[0]);
  assert.deepEqual(lines[1].box, [10, 100, 130, 22]);
});

test("a wide gap splits a row into two lines (two columns of notes)", () => {
  const lines = inkLineGroups({ id: "a", width: 1000, height: 400, strokes: [...word(10, 20, 60), ...word(400, 22, 60)] });
  assert.equal(lines.length, 2);
  assert.deepEqual(lines.map((l) => l.box[0]), [10, 400]);
  assert.deepEqual(inkLineGroups({ id: "a", width: 10, height: 10, strokes: [] }), []);
});

test("the Android payload carries the lines and only well-formed languages, and the answer reads like iOS'", () => {
  const payload = JSON.parse(androidInkPayload({ id: "x", width: 400, height: 400, strokes: word(10, 20, 60) }, ["de-DE", "de-DE", "en", "<script>", "fr-FR"]));
  assert.deepEqual(Object.keys(payload), ["id", "width", "height", "languages", "lines"]);
  assert.deepEqual(payload.languages, ["de-DE", "en", "fr-FR"]);
  assert.equal(payload.lines.length, 1);
  assert.deepEqual(payload.lines[0].box, [10, 20, 60, 20]);
  assert.deepEqual(payload.lines[0].strokes[0], [10, 20, 30, 40]);
  // The module answers { lines: [{ text, box }] } like Vision's.
  assert.deepEqual(inkResult({ lines: [{ text: "Hallo", box: [10, 20, 60, 20] }] }), { text: "Hallo", lines: [{ text: "Hallo", box: [10, 20, 60, 20] }] });
});

const schema = aiSchema({
  type: "object",
  properties: {
    summary: { type: "string", description: "Short" },
    tasks: { type: "array", items: { type: "string" }, maxItems: 2 },
    mood: { enum: ["good", "bad"] },
    count: { type: "integer" },
    done: { type: "boolean" },
  },
  required: ["summary", "tasks"],
}) as AiSchemaNode;

test("the schema goes into the instructions as JSON Schema, in order", () => {
  assert.deepEqual(Object.keys((jsonSchema(schema) as { properties: object }).properties), ["summary", "tasks", "mood", "count", "done"]);
  assert.deepEqual((jsonSchema(schema) as { required: string[] }).required, ["summary", "tasks"]);
  const request = guidedRequest({ id: "a", prompt: "p", instructions: "Summarise.", schema });
  assert.equal(request.schema, undefined);
  assert.match(request.instructions!, /^Summarise\.\n\nAnswer with exactly one JSON value/);
  assert.ok(request.instructions!.includes('"enum":["good","bad"]'));
  assert.deepEqual(guidedRequest({ id: "a", prompt: "p" }), { id: "a", prompt: "p" });
});

test("the model's answer is parsed and fitted to the schema, or fails with the code error", () => {
  assert.deepEqual(guidedResult('```json\n{"summary":"S","tasks":["a","b","c"],"mood":"Good","count":2.6,"done":"true","extra":1}\n```', schema), {
    json: { summary: "S", tasks: ["a", "b"], mood: "good", count: 3, done: true },
  });
  assert.deepEqual(guidedResult('Here you go: {"summary":"S","tasks":[]} – done', schema), { json: { summary: "S", tasks: [] } });
  for (const text of ["no json", '{"tasks":[]}', '{"summary":"S","tasks":[],"mood":"meh"}', '{"summary":{},"tasks":[]}']) {
    assert.throws(() => guidedResult(text, schema), (error: unknown) => aiErrorCode(error) === "error", text);
  }
  assert.throws(() => fitSchema([1], { type: "array", items: { type: "number" }, minItems: 2 }));
});

test("both modules are autolinked for Android and their Kotlin matches the JavaScript side", () => {
  const resolved = JSON.parse(execFileSync(process.execPath, [require.resolve("expo/bin/autolinking"), "resolve", "--platform", "android", "--json"], { cwd: root, encoding: "utf8" })) as {
    modules: { packageName: string; projects: { sourceDir: string; modules: { classifier: string }[] }[] }[];
  };
  for (const name of ["flowplan-ink", "flowplan-ai"]) {
    const entry = resolved.modules.find((module) => module.packageName === name);
    assert.ok(entry, `${name} is not autolinked for Android`);
    assert.ok(entry!.projects[0].sourceDir.endsWith(join("modules", name, "android")));
    assert.deepEqual(entry!.projects[0].modules.map((module) => module.classifier), [name === "flowplan-ink" ? "app.flowplan.ink.FlowplanInkModule" : "app.flowplan.ai.FlowplanAIModule"]);
  }

  const ink = read("modules/flowplan-ink/android/src/main/java/app/flowplan/ink/FlowplanInkModule.kt");
  assert.match(ink, /^package app\.flowplan\.ink$/m);
  assert.match(ink, /class FlowplanInkModule : Module\(\)/);
  assert.match(ink, /Name\("FlowplanInk"\)/);
  for (const name of ["isAvailable", "recognize"]) assert.match(ink, new RegExp(`Function\\("${name}"\\)`), name);
  for (const code of ["ERR_INK_REQUEST", "ERR_INK_CANCELLED", "ERR_INK_FAILED"]) assert.ok(ink.includes(`"${code}"`), code);
  // The same keys as the Swift side's answer.
  assert.match(ink, /mapOf\("lines" to lines\)/);
  assert.match(ink, /mapOf\("text" to text, "box" to listOf\(x, y, w, h\)\)/);
  assert.match(ink, /RemoteModelManager/);
  // Offline before the first download: fails at once, the requests behind it do not wait.
  assert.match(ink, /if \(!online\(\)\) throw/);
  assert.match(read("modules/flowplan-ink/android/build.gradle"), /implementation 'com\.google\.mlkit:digital-ink-recognition:[\d.]+'/);
  assert.match(read("modules/flowplan-ink/src/index.ts"), /Platform\.OS === "android" \? androidInkPayload\(request, languages\(\)\)/);

  const ai = read("modules/flowplan-ai/android/src/main/java/app/flowplan/ai/FlowplanAIModule.kt");
  assert.match(ai, /^package app\.flowplan\.ai$/m);
  assert.match(ai, /class FlowplanAIModule : Module\(\)/);
  assert.match(ai, /Name\("FlowplanAI"\)/);
  assert.match(ai, /Events\("onChunk"\)/);
  for (const name of ["availability", "generate", "stream"]) assert.match(ai, new RegExp(`AsyncFunction\\("${name}"\\)`), name);
  assert.match(ai, /Function\("cancel"\) \{ id: String ->/);
  // Error codes as on iOS: ERR_AI_<CODE>, every code one the JavaScript side knows.
  assert.match(ai, /"ERR_AI_" \+ code\.uppercase\(\)\.replace\('-', '_'\)/);
  for (const [, code] of ai.matchAll(/-> "([a-z-]+)"$/gm)) assert.ok(["unavailable", "context-too-long", "guardrail", "cancelled", "busy", "error"].includes(code), code);
  for (const [, reason] of ai.matchAll(/"reason" to "([a-z-]+)"/g)) assert.ok(["device-not-eligible", "model-not-ready"].includes(reason), reason);
  // ML Kit's constants themselves: names read by reflection do not survive R8 in release builds.
  assert.doesNotMatch(ai, /Class\.forName|getMethod\(/);
  // Refused by ML Kit's policy checks: "guardrail", so the page does not send the text to the server.
  for (const name of ["REQUEST_PROCESSING_ERROR", "RESPONSE_PROCESSING_ERROR", "RESPONSE_GENERATION_ERROR"]) assert.match(ai, new RegExp(`ErrorCode\\.${name}\\b.* -> "guardrail"$`, "m"), name);
  // A request cancelled before it started is answered too, and none stays "running".
  assert.match(ai, /CoroutineStart\.ATOMIC/);
  // The schema never goes to the model as such: guided.ts handles it on Android.
  assert.doesNotMatch(ai, /optJSONObject\("schema"\)/);
  assert.match(read("modules/flowplan-ai/android/build.gradle"), /implementation 'com\.google\.mlkit:genai-prompt:[\w.-]+'/);
  const js = read("modules/flowplan-ai/src/index.ts");
  assert.match(js, /Platform\.OS === "ios" \|\| android \? requireOptionalNativeModule<NativeModule>\("FlowplanAI"\)/);
  assert.match(js, /if \(android && request\.schema\)/);
});
