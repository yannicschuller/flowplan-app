import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import config from "../app.config";
import {
  entriesKey,
  filePageSpaces,
  isSpotlightData,
  matchesTarget,
  pageScanRequest,
  saveFilePage,
  saveFilePages,
  saveScan,
  scanLanguages,
  scanRequest,
  scanTitle,
  spotlightDomain,
  spotlightEntries,
  targetChoices,
  withoutTarget,
  type SpotlightData,
} from "../src/capture";
import { bridgeScript, parsePageMessage } from "../src/bridge-script";
import type { NativeUploadRequest } from "../src/upload";
import { pathOfAppLink } from "../src/navigation";
import { strings as appStrings } from "../src/i18n";

const { strings, LANGS, swiftTable } = require("../plugins/capture/strings") as {
  strings: Record<string, string[]>;
  LANGS: string[];
  swiftTable: () => string;
};
const plugin = require("../plugins/with-capture") as { ACTIVATION_RULE: string; TARGET: string };
const root = join(__dirname, "..");
const PAGE = "0b9f8f7e-4a39-4d5c-9a51-2a8a3c0b6c11";
const ROW = "6c2d3e4f-1a2b-4c3d-8e9f-0a1b2c3d4e5f";

test("scanner links and the page's request only take the instance's ids", () => {
  assert.deepEqual(scanRequest("flowplan://scan"), {});
  assert.deepEqual(scanRequest(`flowplan://scan?target=${PAGE.toUpperCase()}&row=${ROW}`), { target: PAGE, rowId: ROW, start: true });
  assert.deepEqual(scanRequest("flowplan://scan?target=../../etc"), {});
  assert.equal(scanRequest("flowplan://capture?mode=note"), null);
  assert.equal(scanRequest("https://example.com/scan"), null);
  assert.deepEqual(pageScanRequest({ pageId: PAGE }), { target: PAGE, start: true });
  assert.deepEqual(pageScanRequest({ pageId: PAGE, rowId: ROW }), { target: PAGE, rowId: ROW, start: true });
  assert.deepEqual(pageScanRequest({ pageId: PAGE, rowId: "x" }), { target: PAGE, start: true });
  assert.equal(pageScanRequest({ pageId: "javascript:alert(1)" }), null);
  assert.equal(pageScanRequest({}), null);
});

test("the bridge offers the scanner only where the app has one", () => {
  const server = "https://flowplan.example.com";
  assert.doesNotMatch(bridgeScript({ server, platform: "ios", version: "1" }), /scanDocument/);
  assert.match(bridgeScript({ server, platform: "ios", version: "1", scanner: true }), /scanDocument: \(target\) => post\(\{ type: "scanDocument"/);
  assert.deepEqual(parsePageMessage(JSON.stringify({ type: "scanDocument", pageId: PAGE })), { type: "scanDocument", pageId: PAGE });
});

test("scan titles and recognition languages follow the person's language", () => {
  const date = new Date(2026, 9, 24, 9, 5);
  assert.equal(scanTitle("de", date), "Scan 2026-10-24 09.05");
  assert.equal(scanTitle("fr", date), "Numérisation 2026-10-24 09.05");
  assert.deepEqual(scanLanguages("fr"), ["fr-FR", "de-DE", "en-US"]);
  assert.deepEqual(scanLanguages("en"), ["en-US", "de-DE", "fr-FR"]);
  assert.equal(scanTitle("zh", date), "扫描 2026-10-24 09.05");
  assert.deepEqual(scanLanguages("zh"), ["zh-Hans", "en-US"]);
  assert.deepEqual(scanLanguages("zh-Hant"), ["zh-Hant", "en-US"]);
  assert.deepEqual(scanLanguages("es"), ["es-ES", "de-DE", "en-US", "fr-FR"]);
  // Vision reads no Devanagari: Hindi scans with English first.
  assert.deepEqual(scanLanguages("hi"), ["en-US", "de-DE", "fr-FR"]);
  assert.deepEqual(scanLanguages("ru"), ["ru-RU", "en-US"]);
  assert.deepEqual(scanLanguages("pt"), ["pt-BR", "de-DE", "en-US", "fr-FR"]);
  assert.deepEqual(scanLanguages("pl"), ["pl-PL", "de-DE", "en-US", "fr-FR"]);
  assert.deepEqual(scanLanguages("pt-BR"), scanLanguages("pt"));
  assert.equal(scanTitle("pt", date), "Digitalização 2026-10-24 09.05");
});

test("Android: a scan goes with the native uploader, its text as a field, 120 s to answer", async () => {
  const sent: NativeUploadRequest[] = [];
  const result = await saveScan(
    { server: "https://flowplan.example.com", token: "fpd_x", lang: "de" },
    { targetId: PAGE, rowId: ROW, title: "Scan", text: "Rechnung 42", file: { uri: "file:///cache/FlowplanScans/Scan.pdf", name: "Scan.pdf" } },
    async () => {
      throw new Error("fetch must not be used");
    },
    "scan-key-1",
    async (request) => {
      sent.push(request);
      return { status: 200, body: JSON.stringify({ ok: true, pageId: PAGE, url: `/#page=${PAGE}`, title: "Scan" }) };
    },
  );
  assert.ok(result.ok);
  assert.equal(sent[0].url, "https://flowplan.example.com/api/mobile/capture/save?lang=de");
  assert.deepEqual(sent[0].file, { uri: "file:///cache/FlowplanScans/Scan.pdf", name: "Scan.pdf", type: "application/pdf" });
  assert.deepEqual(sent[0].fields, { targetId: PAGE, rowId: ROW, place: "append", scan: "1", title: "Scan", recognized: "Rechnung 42" });
  assert.deepEqual(sent[0].headers, { Authorization: "Bearer fpd_x", Accept: "application/json", "Idempotency-Key": "scan-key-1" });
  assert.ok(sent[0].signal);
  // The timeout stays the capture's 120 s: an upload that takes 2 s is not cut off.
  const slow = await saveScan(
    { server: "https://a.example", token: "t", lang: "en" },
    { targetId: PAGE, title: "S", text: "", file: { uri: "file:///x.pdf", name: "x.pdf" } },
    undefined,
    "k",
    (request) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve({ status: 200, body: JSON.stringify({ pageId: PAGE, url: "/", title: "S" }) }), 50);
        request.signal?.addEventListener("abort", () => (clearTimeout(timer), reject(new Error("aborted"))));
      }),
  );
  assert.ok(slow.ok);
});

test("a scan is sent as multipart with its text, appended to the page (FormData without a native uploader)", async () => {
  let seen: { url: string; headers: Record<string, string>; body: FormData } | null = null;
  const result = await saveScan(
    { server: "https://flowplan.example.com", token: "fpd_x", lang: "de" },
    { targetId: PAGE, rowId: ROW, title: "Scan", text: "Rechnung 42", file: { uri: "file:///tmp/scan.pdf", name: "scan.pdf" } },
    async (url, init) => {
      seen = { url, headers: init.headers, body: init.body as FormData };
      return { status: 200, ok: true, json: async () => ({ ok: true, pageId: PAGE, url: `/#page=${PAGE}`, title: "Scan" }) };
    },
  );
  assert.ok(result.ok);
  assert.equal(seen!.url, "https://flowplan.example.com/api/mobile/capture/save?lang=de");
  assert.equal(seen!.headers.Authorization, "Bearer fpd_x");
  assert.equal(seen!.headers["Content-Type"], undefined);
  const form = seen!.body;
  assert.equal(form.get("targetId"), PAGE);
  assert.equal(form.get("rowId"), ROW);
  assert.equal(form.get("place"), "append");
  assert.equal(form.get("recognized"), "Rechnung 42");
  const signedOut = await saveScan({ server: "https://a.example", token: "t", lang: "en" }, { targetId: PAGE, title: "S", text: "", file: { uri: "file:///x.pdf", name: "x.pdf" } }, async () => ({
    status: 401,
    ok: false,
    json: async () => ({}),
  }));
  assert.deepEqual(signedOut, { ok: false, signedOut: true });
});

test("a page per file (Flowplan #569): spaces only from instances that list them, one request per file", async () => {
  const SPACE = "1f2e3d4c-5b6a-4789-8abc-def012345678";
  // Instances before #569 send no spaces: nothing is offered.
  assert.deepEqual(filePageSpaces({}), []);
  assert.deepEqual(filePageSpaces(null), []);
  assert.deepEqual(
    filePageSpaces({ spaces: [{ id: SPACE, name: "Team", workspace: "Acme" }, { id: "not-a-uuid", name: "X" }, { id: SPACE, name: " " }] }).map((s) => s.name),
    ["Team"],
  );
  const sent: NativeUploadRequest[] = [];
  const connection = { server: "https://flowplan.example.com", token: "fpd_x", lang: "en" };
  const one = await saveFilePage(connection, { spaceId: SPACE, file: { uri: "file:///cache/shared/Plan.pdf", name: "Plan.pdf", type: "application/pdf" } }, undefined, "page-key-1", async (request) => {
    sent.push(request);
    return { status: 200, body: JSON.stringify({ ok: true, pageId: PAGE, url: `/#page=${PAGE}`, title: "Plan" }) };
  });
  assert.ok(one.ok);
  assert.equal(sent[0].url, "https://flowplan.example.com/api/mobile/capture/save?lang=en");
  assert.deepEqual(sent[0].fields, { place: "pages", spaceId: SPACE });
  assert.equal(sent[0].headers["Idempotency-Key"], "page-key-1");
  // Several files: one after the other; after a failure only the rest go
  // again, each with the key of its first attempt.
  const memory = { keys: new Map<string, string>(), saved: new Map<string, string>() };
  const files = ["a.png", "b.png", "c.pdf"].map((name) => ({ uri: `file:///cache/shared/${name}`, name, type: name.endsWith(".pdf") ? "application/pdf" : "image/png" }));
  const calls: NativeUploadRequest[] = [];
  let refuse = "b.png";
  const uploader = async (request: NativeUploadRequest) => {
    calls.push(request);
    if (request.file.name === refuse) return { status: 413, body: JSON.stringify({ error: "Too large." }) };
    return { status: 200, body: JSON.stringify({ ok: true, pageId: PAGE, url: `/#page=${request.file.name}`, title: request.file.name }) };
  };
  const progress: string[] = [];
  const first = await saveFilePages(connection, SPACE, files, memory, (done, total) => progress.push(`${done}/${total}`), undefined, uploader);
  assert.ok(!first.ok);
  assert.equal("error" in first && first.error, "Too large.");
  assert.deepEqual(calls.map((c) => c.file.name), ["a.png", "b.png"]);
  refuse = "";
  const second = await saveFilePages(connection, SPACE, files, memory, (done, total) => progress.push(`${done}/${total}`), undefined, uploader);
  assert.ok(second.ok);
  assert.deepEqual(second.ok && second.value, { url: "/#page=a.png", count: 3 });
  assert.deepEqual(calls.map((c) => c.file.name), ["a.png", "b.png", "b.png", "c.pdf"]);
  assert.equal(calls[1].headers["Idempotency-Key"], calls[2].headers["Idempotency-Key"]);
  assert.notEqual(calls[0].headers["Idempotency-Key"], calls[1].headers["Idempotency-Key"]);
  assert.deepEqual(progress, ["0/3", "1/3", "1/3", "2/3", "3/3"]);
  // The share extension sends spaces as place "pages" with the files only.
  const model = readFileSync(join(root, "plugins/capture/ShareModel.swift"), "utf8");
  assert.match(model, /json\["spaces"\]/);
  assert.match(model, /field\("place", "pages"\)/);
  assert.match(model, /field\("spaceId", target\.id\)/);
});

test("the share extension never holds a file in memory: copied, shrunk from disk, sent in pieces", () => {
  const model = readFileSync(join(root, "plugins/capture/ShareModel.swift"), "utf8");
  const view = readFileSync(join(root, "plugins/capture/ShareView.swift"), "utf8");
  const file = /struct FPSFile: Identifiable \{[^}]*\}/.exec(model)![0];
  assert.match(file, /let url: URL/);
  assert.doesNotMatch(file, /: Data/);
  assert.doesNotMatch(model + view, /Data\(contentsOf:|UIImage\(data:|file\.data/);
  // Other formats: at most maxPixels long, without decoding them in full.
  assert.match(model, /CGImageSourceCreateWithURL\(url as CFURL/);
  assert.match(model, /kCGImageSourceThumbnailMaxPixelSize: pixels/);
  assert.match(model, /scaled\(copy, to: maxPixels\)/);
  // The request's body: a file, written in pieces, with a bar for its way.
  assert.match(model, /try append\(file\.url, to: out\)/);
  assert.match(model, /input\.read\(upToCount: /);
  assert.equal(model.split("upload(for: request, fromFile: file, delegate: progress)").length, 3);
  assert.match(view, /ProgressView\(value: sent\)/);
  // The copies go with the sheet, saved or not.
  assert.equal([...view.matchAll(/\bdone\(/g)].length, 1);
  assert.match(view, /removeItem\(at: folder\) \}\n    done\(saved\)/);
});

test("the share extension asks again where to save when the instance did not answer", () => {
  const view = readFileSync(join(root, "plugins/capture/ShareView.swift"), "utf8");
  const load = view.slice(view.indexOf("func loadTargets()"), view.indexOf("var canSave"));
  assert.match(load, /catch \{\s+show\(error\)[\s\S]*targetsFailed = true\s+phase = \.ready/);
  // The sheet stays as it is meanwhile, with what was typed.
  assert.doesNotMatch(load, /phase = \.loading|\b(title|text|link|files) = /);
  // Above the keyboard, which pushes up what the form leaves room for, with
  // the reason beside it, said once.
  assert.match(view, /\.safeAreaInset\(edge: \.bottom, spacing: 0\) \{\s+if model\.targetsFailed \{ retryBar \}/);
  const bar = view.slice(view.indexOf("private var retryBar"), view.indexOf("struct FPSTargetRow"));
  assert.match(bar, /Text\(model\.message\)[\s\S]*Button \{\s+field = nil\s+Task \{ await model\.loadTargets\(\) \}[\s\S]*FPSStrings\.t\("retry"\)[\s\S]*minHeight: 44/);
  assert.match(view, /formMessage: String \{ model\.targetsFailed \? "" : model\.message \}/);
  // Like the app's own button.
  LANGS.forEach((lang, index) => assert.equal(strings.retry[index], (appStrings as Record<string, Record<string, string>>)[lang].retry, lang));
});

test("targets: the inbox first, protected pages left out, searchable", () => {
  const choices = targetChoices({
    inbox: { id: "a", name: "Inbox", kind: "database" },
    targets: [
      { id: "a", name: "Inbox", kind: "database", space: "Team" },
      { id: "b", name: "Notes", kind: "document", space: "Team", workspace: "Acme" },
      { id: "c", name: "", kind: "document", encrypted: true },
      { id: "d", name: "Diary", kind: "document", locked: true },
    ],
  });
  assert.deepEqual(choices.map((c) => c.id), ["a", "b"]);
  assert.equal((choices[0] as { inbox?: boolean }).inbox, true);
  assert.ok(matchesTarget(choices[1], "acme"));
  assert.ok(!matchesTarget(choices[1], "sales"));
});

test("Spotlight entries: titles, place, safe paths; a key that changes with them", () => {
  const data: SpotlightData = {
    pages: [
      { id: "p1", title: "Roadmap", kind: "document", place: "Acme · Product", excerpt: "Q4 goals", updatedAt: "2026-10-01 08:00:00", url: "/#page=p1" },
      { id: "p2", title: "Bugs", kind: "database", place: "Acme · Dev", excerpt: "", updatedAt: "2026-10-02 08:00:00", url: "/#page=p2" },
      { id: "p3", title: "Evil", kind: "document", place: "", excerpt: "", updatedAt: "", url: "//evil.example" },
    ],
    tasks: [{ id: "p1::0", text: "Ship it", page: "Roadmap", due: "2026-10-24", url: "/#page=p1" }],
  };
  assert.ok(isSpotlightData(data));
  assert.ok(!isSpotlightData({ pages: [] }));
  const entries = spotlightEntries(data, "en", "2026-10-24");
  assert.deepEqual(entries.map((e) => e.id), ["page:p1", "page:p2", "task:p1::0"]);
  assert.equal(entries[0].description, "Page · Acme · Product\nQ4 goals");
  assert.equal(entries[0].updatedAt, Date.UTC(2026, 9, 1, 8));
  assert.equal(entries[1].description, "Database · Acme · Dev");
  assert.equal(entries[2].description, "Task · Roadmap · Today");
  assert.ok(entries[2].keywords!.includes("Task"));
  assert.equal(spotlightEntries(data, "de", "2026-10-24")[2].description, "Aufgabe · Roadmap · Heute");
  assert.notEqual(entriesKey(entries), entriesKey(entries.slice(1)));
  assert.equal(entriesKey(entries), entriesKey(spotlightEntries(data, "en", "2026-10-24")));
  assert.equal(spotlightDomain("abc"), "app.flowplan.abc");
});

test("a Spotlight result's link opens its path (as the Swift side encodes it)", () => {
  // FPCLinks.link: everything but letters, digits and -._~/ percent-encoded.
  const encode = (path: string) => "flowplan://open?path=" + path.replace(/[^A-Za-z0-9\-._~/]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0"));
  assert.equal(pathOfAppLink(encode(`/#page=${PAGE}&row=${ROW}`)), `/#page=${PAGE}&row=${ROW}`);
  const swift = readFileSync(join(root, "modules/flowplan-capture/ios/FlowplanCaptureModule.swift"), "utf8");
  assert.match(swift, /abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-\._~\//);
});

test("the share extension speaks every language of the app; every key it uses exists", () => {
  for (const [key, values] of Object.entries(strings)) {
    assert.equal(values.length, LANGS.length, key);
    for (const value of values) assert.ok(value.trim(), key);
    const names = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    assert.deepEqual(names(values[0]), names(values[1]), key);
    for (const value of values) assert.deepEqual(names(value), names(values[1]), key);
  }
  const sources = readdirSync(join(root, "plugins/capture"))
    .filter((f) => f.endsWith(".swift"))
    .map((f) => readFileSync(join(root, "plugins/capture", f), "utf8"))
    .join("\n");
  const used = new Set([...sources.matchAll(/FPSStrings\.t\("(\w+)"/g)].map((m) => m[1]));
  assert.ok(used.size > 10);
  for (const key of used) assert.ok(strings[key], `missing: ${key}`);
  const table = swiftTable();
  assert.match(table, /private static let fr: \[String: String\] = \[/);
  assert.match(table, /"heading": "Enregistrer dans Flowplan",/);
  // Simplified Chinese: "zh-Hans" on iOS, "zh" for the app and the instance.
  assert.match(table, /private static let zh: \[String: String\] = \[/);
  assert.match(table, /if lang == "zh" \{ return zh \}/);
  // European Portuguese: "pt-PT" on iOS, "pt" for the app and the instance.
  assert.match(table, /if lang == "pt" \{ return pt \}/);
  assert.match(table, /"heading": "Guardar no Flowplan",/);
  // Brazilian Portuguese is "pt-BR" everywhere.
  assert.match(table, /if lang == "pt-BR" \{ return ptBR \}/);
  assert.match(table, /"heading": "Salvar no Flowplan",/);
  assert.match(table, /from: \["de","en","es","fr","hi","pl","pt-PT","pt-BR","ru","zh-Hans","zh-Hant"\]/);
  assert.match(table, /found == "zh-Hans" \? "zh" : found == "pt-PT" \? "pt" : found/);
});

test("the app's own texts for scanner and Spotlight exist in every language", () => {
  const keys = Object.keys(appStrings.de).filter((key) => key.startsWith("scan") || key.startsWith("spotlight"));
  assert.ok(keys.length >= 10);
  for (const key of keys) for (const lang of ["en", "fr", "zh"] as const) assert.ok((appStrings[lang] as Record<string, string>)[key], `${lang}: ${key}`);
});

test("the share extension is wired into the config with the App Group", () => {
  const entry = (config.plugins ?? []).find((p) => Array.isArray(p) && p[0] === "./plugins/with-capture") as [string, Record<string, string>] | undefined;
  assert.ok(entry);
  assert.equal(entry![1].appGroup, (config.extra as { appGroup: string }).appGroup);
  assert.equal(entry![1].bundleIdentifier, `${config.ios!.bundleIdentifier}.share`);
  assert.match(plugin.ACTIVATION_RULE, /com\.adobe\.pdf/);
  assert.match(plugin.ACTIVATION_RULE, /public\.image/);
  assert.equal(plugin.TARGET, "FlowplanShare");
  // The extension reads the same keychain item the app writes for the widgets.
  const shared = readFileSync(join(root, "modules/flowplan-native/ios/WidgetShared.swift"), "utf8");
  const model = readFileSync(join(root, "plugins/capture/ShareModel.swift"), "utf8");
  for (const value of ['"app.flowplan.widgets"', '"session"']) {
    assert.ok(shared.includes(value) && model.includes(value), value);
  }
  // Fastlane signs it like the other targets.
  assert.match(readFileSync(join(root, "fastlane/Fastfile"), "utf8"), /target: "FlowplanShare", bundle_id: SHARE_ID/);
});

test("#1566: quick capture without a target of its own offers the choice, like the share screen", () => {
  const choices = targetChoices({ inbox: null, targets: [{ id: PAGE, name: "Ideas", kind: "database" }] });
  assert.equal(withoutTarget(choices), "choose");
  assert.equal(withoutTarget([]), "none");
  assert.equal(withoutTarget(null), "offline");
  assert.equal(withoutTarget(undefined), null);
  // The hint that there is no database comes only from there, and "Save to"
  // is on the sheet while nothing is chosen.
  const sheet = readFileSync(join(root, "src/screens/Capture.tsx"), "utf8");
  assert.equal(sheet.match(/t\("captureNoTarget"\)/g)?.length, 1);
  assert.match(sheet, /next === "choose" \? t\("shareChooseTarget"\) : next === "none" \? t\("captureNoTarget"\)/);
  assert.match(sheet, /setPicking\(next === "choose"\)/);
  assert.match(sheet, /\{target \|\| choosing \? \(/);
});
