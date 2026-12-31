import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { SUITE_KINDS } from "../src/widgets/suite";
import { sampleResult } from "../src/widgets/present";

// The flat text catalogues, one JSON file per language: German is written
// by hand, the other languages come in as pull requests from
// translate.flowplan.org. They must stay in step with German and keep the
// format the translation tool writes.
const root = join(import.meta.dirname, "..");
const FOLDERS = ["locales/ui", "plugins/capture/locales", "plugins/intents/locales", "plugins/widget-suite/locales", "plugins/watch/locales", "tvos/locales"];
const LANGS = ["de", "en", "es", "fr", "hi", "pl", "pt", "pt-BR", "ru", "zh", "zh-Hant"] as const;

const read = (folder: string, name: string) => {
  const raw = readFileSync(join(root, folder, `${name}.json`), "utf8");
  const parsed = JSON.parse(raw) as Record<string, string>;
  assert.equal(raw, JSON.stringify(parsed, null, 2) + "\n", `${folder}/${name}.json: format (two spaces, newline at the end)`);
  return parsed;
};

// {name} (the app, the share extension), %@ %d %1$s (iOS) and
// ${applicationName} (Siri phrases).
const placeholders = (text: string) => [...text.matchAll(/\$\{applicationName\}|\{\w+\}|%(?:\d+\$)?[@dfs]/g)].map((m) => m[0]).sort();

for (const folder of FOLDERS)
  test(`${folder}: every language has German's keys, with English's placeholders`, () => {
    const catalogues = Object.fromEntries(LANGS.map((lang) => [lang, read(folder, lang)])) as Record<(typeof LANGS)[number], Record<string, string>>;
    const keys = Object.keys(catalogues.de);
    assert.ok(keys.length > 0);
    for (const lang of LANGS) {
      assert.deepEqual(Object.keys(catalogues[lang]).sort(), [...keys].sort(), `${lang}: other keys than German`);
      for (const key of keys) {
        const text = catalogues[lang][key];
        assert.equal(typeof text, "string", `${lang}: ${key}`);
        // German and English are complete; an empty text of another
        // language reads as English.
        if (lang === "de" || lang === "en") assert.ok(text.trim(), `${lang}: ${key} is empty`);
        if (text) assert.deepEqual(placeholders(text), placeholders(catalogues.en[key]), `${lang}: ${key}`);
      }
      // A few new texts may wait for their translation, a whole catalogue may
      // not: the watch app read as English in eight languages, unnoticed.
      const empty = keys.filter((key) => !catalogues[lang][key].trim());
      assert.ok(empty.length <= keys.length / 10, `${lang}: ${empty.length} of ${keys.length} texts are not translated`);
    }
    if (existsSync(join(root, folder, "context.json"))) {
      const context = read(folder, "context");
      for (const [key, note] of Object.entries(context)) {
        assert.ok(key in catalogues.de, `context.json: unknown key ${key}`);
        assert.ok(note.trim(), `context.json: ${key} is empty`);
      }
    }
  });

test("the native catalogues key their plain texts by the English text", () => {
  // tvos/locales: the Apple TV app; `plist.<key>` are its Info.plist texts.
  for (const folder of ["plugins/intents/locales", "plugins/widget-suite/locales", "plugins/watch/locales", "tvos/locales"]) {
    const en = read(folder, "en");
    for (const [key, text] of Object.entries(en)) if (!/^(phrase|gallery|plist)\./.test(key)) assert.equal(text, key, `${folder}: ${key}`);
  }
});

// The web app's words: the journal is a "Journal", the notifications are the
// "Posteingang" and the database quick capture saves to is the "Eingang".
test("German names the journal and the two inboxes as the web app does", () => {
  for (const folder of FOLDERS) for (const [key, text] of Object.entries(read(folder, "de"))) assert.doesNotMatch(text, /Tagebuch/, `${folder}: ${key}`);
  const ui = read("locales/ui", "de");
  const suite = read("plugins/widget-suite/locales", "de");
  assert.deepEqual([ui.suiteInbox, suite.Inbox, suite["gallery.FlowplanInboxList.label"]], ["Posteingang", "Posteingang", "Posteingang"]);
  for (const text of [ui.inboxEmpty, ui.inboxAll, suite["Everything in the inbox"], suite["Nothing new in your inbox"], suite["gallery.FlowplanInboxList.description"]]) assert.match(text, /Posteingang/);
  assert.deepEqual([ui.shareInbox, ui.scanInbox, suite["Capture inbox"], read("plugins/capture/locales", "de").inbox], ["Eingang", "Eingang", "Eingang", "Eingang"]);
  const sample = (kind: "inbox" | "capture") => JSON.stringify(sampleResult(kind, "de", "2026-10-22", Date.parse("2026-10-22T10:00:00Z")));
  assert.match(sample("inbox"), /"title":"Posteingang"/);
  assert.match(sample("capture"), /"name":"Eingang"/);
});

test("French says vous", () => {
  // tu, te, t’, toi, ton, ta, tes as words (\b would see "tes" in "êtes").
  const informal = /(?<!\p{L})(?:tu|te|toi|ton|ta|tes)(?!\p{L})|(?<!\p{L})t’/iu;
  for (const folder of FOLDERS)
    for (const [key, text] of Object.entries(read(folder, "fr"))) assert.doesNotMatch(text, informal, `${folder}: ${key}`);
  // The native texts (iOS permissions, Android), the store listings with their
  // changelogs and the made-up widget content of the pickers.
  const strings = (value: unknown): string[] =>
    typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
  for (const text of strings(JSON.parse(readFileSync(join(root, "locales/fr.json"), "utf8")))) assert.doesNotMatch(text, informal, `locales/fr.json: ${text}`);
  const listings = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? listings(join(dir, entry.name)) : entry.name.endsWith(".txt") ? [join(dir, entry.name)] : [],
    );
  for (const file of [...listings(join(root, "store/app-store/fr-FR")), ...listings(join(root, "store/google-play/fr-FR"))])
    assert.doesNotMatch(readFileSync(file, "utf8"), informal, file);
  for (const kind of SUITE_KINDS)
    for (const text of strings(sampleResult(kind, "fr", "2026-10-22", Date.parse("2026-10-22T10:00:00Z")))) assert.doesNotMatch(text, informal, `sample ${kind}: ${text}`);
});

// Russian and Portuguese address the reader formally ("вы"; Portuguese
// with "o seu/a sua", never "tu"), Polish and Spanish informally ("ty",
// never "Pan"/"Pani"; "tú", never "usted") – as Flowplan's own catalogues do.
// Hindi uses the polite "आप", never "तुम" or "तू" and their forms (Devanagari
// vowel signs are marks, not letters: both count as part of a word here).
test("Russian says вы, Portuguese never tu, Polish never Pan/Pani, Spanish never usted, Hindi never तुम/तू", () => {
  const rules: [string, RegExp, string[]][] = [
    ["ru", /(?<!\p{L})(?:ты|тебя|тебе|тобой|тво[йяеёи]\p{L}*)(?!\p{L})/iu, ["store/app-store/ru", "store/google-play/ru-RU"]],
    ["pt", /(?<!\p{L})(?:tu|te|ti|contigo|teu|tua|teus|tuas)(?!\p{L})/iu, ["store/app-store/pt-PT", "store/google-play/pt-PT"]],
    ["pl", /(?<!\p{L})(?:Pan|Pani|Państwo|Pana|Panu)(?!\p{L})/u, ["store/app-store/pl", "store/google-play/pl-PL"]],
    ["es", /(?<!\p{L})(?:usted|ustedes|vosotros|vosotras|vuestro|vuestra)(?!\p{L})/iu, ["store/app-store/es-ES", "store/google-play/es-ES"]],
    ["hi", /(?<![\p{L}\p{M}])(?:तू|तूने|तुम|तुमने|तुम्हें|तुमको|तुमसे|तुम्हारा|तुम्हारी|तुम्हारे|तेरा|तेरी|तेरे|तुझे|तुझको|तुझसे)(?![\p{L}\p{M}])/u, ["store/app-store/hi", "store/google-play/hi-IN"]],
  ];
  const strings = (value: unknown): string[] =>
    typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
  const listings = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? listings(join(dir, entry.name)) : entry.name.endsWith(".txt") ? [join(dir, entry.name)] : [],
    );
  for (const [lang, informal, stores] of rules) {
    for (const folder of FOLDERS) for (const [key, text] of Object.entries(read(folder, lang))) assert.doesNotMatch(text, informal, `${folder}/${lang}: ${key}`);
    for (const text of strings(JSON.parse(readFileSync(join(root, `locales/${lang}.json`), "utf8")))) assert.doesNotMatch(text, informal, `locales/${lang}.json: ${text}`);
    for (const file of stores.flatMap((dir) => listings(join(root, dir)))) assert.doesNotMatch(readFileSync(file, "utf8"), informal, file);
    for (const kind of SUITE_KINDS)
      for (const text of strings(sampleResult(kind, lang as "ru", "2026-10-22", Date.parse("2026-10-22T10:00:00Z")))) assert.doesNotMatch(text, informal, `sample ${kind} ${lang}: ${text}`);
  }
});

// Brazilian Portuguese says "você" and has its own words: none of the
// European ones, neither in the texts nor in the listings – and the
// European catalogue none of Brazil's.
test("Brazilian and European Portuguese keep their own words", () => {
  const european = /(?<!\p{L})(?:tu|te|ti|contigo|teus?|tuas?|consigo|ecrãs?|telemóve(?:l|is)|palavras?-passe|equipas?|registos?|contactos?|controlo|receção|separador(?:es)?|ligaç(?:ão|ões))(?!\p{L})|ficheiro|utilizador|definiç|(?<!com)partilh|(?<!a)guardar|hiperligaç|transferência|(?:está|estão|continua) a \p{L}+r(?!\p{L})/iu;
  const brazilian = /(?<!\p{L})(?:você(?!$)|vocês|telas? (?:de|inicial|cheia)|celular|senhas?|equipes?|registros?|contatos?|controle|arquivos?|usuários?|salvar|excluir)(?!\p{L})/iu;
  const strings = (value: unknown): string[] =>
    typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
  const listings = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? listings(join(dir, entry.name)) : entry.name.endsWith(".txt") ? [join(dir, entry.name)] : [],
    );
  for (const [lang, store, foreign] of [["pt-BR", "pt-BR", european], ["pt", "pt-PT", brazilian]] as const) {
    const texts: [string, string][] = [
      ...FOLDERS.flatMap((folder) => Object.entries(read(folder, lang)).map(([key, text]): [string, string] => [`${folder}: ${key}`, text])),
      ...strings(JSON.parse(readFileSync(join(root, `locales/${lang}.json`), "utf8"))).map((text): [string, string] => [`locales/${lang}.json`, text]),
      ...["app-store", "app-store-mac", "app-store-tvos", "google-play"].flatMap((name) => listings(join(root, "store", name, store))).map((file): [string, string] => [file, readFileSync(file, "utf8")]),
      ...SUITE_KINDS.flatMap((kind) => strings(sampleResult(kind, lang, "2026-10-22", Date.parse("2026-10-22T10:00:00Z"))).map((text): [string, string] => [`sample ${kind}`, text])),
    ];
    for (const [where, text] of texts) assert.doesNotMatch(text, foreign, `${lang} ${where}: ${text}`);
  }
});

// Traditional Chinese (zh-Hant) follows Taiwan's usage: Traditional
// characters only (none of the Simplified forms) and 「」 as quotation marks,
// like Flowplan's own zh-Hant catalogue.
test("Traditional Chinese has no Simplified characters and quotes with 「」", () => {
  const simplified = /[这个们为会时说对发设务载钮项开关档现应网线击户帐页图标签输择编删]/u;
  const strings = (value: unknown): string[] =>
    typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
  const listings = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? listings(join(dir, entry.name)) : entry.name.endsWith(".txt") ? [join(dir, entry.name)] : [],
    );
  const texts: [string, string][] = [
    ...FOLDERS.flatMap((folder) => Object.entries(read(folder, "zh-Hant")).map(([key, text]): [string, string] => [`${folder}: ${key}`, text])),
    ...strings(JSON.parse(readFileSync(join(root, "locales/zh-Hant.json"), "utf8"))).map((text): [string, string] => ["locales/zh-Hant.json", text]),
    ...["store/app-store/zh-Hant", "store/google-play/zh-TW"].flatMap((dir) => listings(join(root, dir))).map((file): [string, string] => [file, readFileSync(file, "utf8")]),
    ...SUITE_KINDS.flatMap((kind) => strings(sampleResult(kind, "zh-Hant", "2026-10-22", Date.parse("2026-10-22T10:00:00Z"))).map((text): [string, string] => [`sample ${kind}`, text])),
  ];
  for (const [where, text] of texts) {
    assert.doesNotMatch(text, simplified, `${where}: ${text}`);
    assert.doesNotMatch(text, /[“”]/u, `${where}: ${text}`);
  }
});

test("src/i18n.ts loads its catalogues without default imports (iOS widget layout bundle)", () => {
  // expo-widgets' layout registry resolves no packages, so Babel's
  // interopRequireDefault (used for `import x from`) is empty there and the
  // iOS build fails (release 1.0.15).
  const source = readFileSync("src/i18n.ts", "utf8");
  assert.doesNotMatch(source, /^import\s+(?!type\b)[\w$]+\s*(,|from)/m);
  assert.doesNotMatch(source, /^import\s+\*\s+as/m);
});

test("French says clé d’accès, never passkey (flowplan#1592)", () => {
  for (const folder of FOLDERS) for (const [key, text] of Object.entries(read(folder, "fr"))) assert.doesNotMatch(text, /passkey/i, `${folder}: ${key}`);
  assert.doesNotMatch(readFileSync(join(root, "locales/fr.json"), "utf8"), /passkey/i);
});

// The words and colours of the web app (flowplan#1593). The texts of iOS'
// own dialogs (plist.…, locales/de.json) keep Apple's "sichern".
test("German says speichern, and every switch has the accent colour, like the web app", () => {
  for (const folder of FOLDERS)
    for (const [key, text] of Object.entries(read(folder, "de"))) if (!key.startsWith("plist.")) assert.doesNotMatch(text, /(?<!\p{L})(?:ge)?sicher(?:n|t|te)(?!\p{L})/iu, `${folder}: ${key}`);
  const screens = join(root, "src/screens");
  let switches = 0;
  for (const name of readdirSync(screens))
    for (const [tag] of readFileSync(join(screens, name), "utf8").matchAll(/<Switch\s[\s\S]*?\n?\s*\/>/g)) {
      switches++;
      assert.match(tag, /trackColor=\{\{ true: p\.brand \}\}/, name);
    }
  assert.ok(switches >= 6, String(switches));
});
