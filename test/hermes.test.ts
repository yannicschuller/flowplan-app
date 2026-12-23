import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { copyLine, formatAge } from "../src/offline-offer";
import { pluralForm, strings, type Locale } from "../src/i18n";

// The app runs on Hermes, the tests on Node: what only Node has passes here
// and throws "undefined cannot be used as a constructor" on the phone
// (flowplan#1560). Hermes' Intl is Collator, DateTimeFormat and NumberFormat.
const root = join(import.meta.dirname, "..");
const LOCALES = Object.keys(strings) as Locale[];
const HERMES_INTL = ["Collator", "DateTimeFormat", "NumberFormat"];
// Types of these, and the two functions Hermes has.
const INTL_NAMES = new RegExp(`\\bIntl\\s*(?:\\?\\.|\\.)\\s*(?!(?:${HERMES_INTL.join("|")})(?:Options)?\\b|getCanonicalLocales\\b)\\w+|\\bIntl\\s*\\[|\\}\\s*=\\s*Intl\\b`);
// Newer JavaScript that is not safe to expect of every Hermes.
const NEW_JS = /\b(?:Array\.fromAsync|Promise\.(?:withResolvers|try)|(?:Object|Map)\.groupBy|Iterator\.from|Temporal\.|SharedArrayBuffer|Error\.isError|RegExp\.escape)\b/;

const missing = (source: string) => {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
  return code.match(INTL_NAMES)?.[0] ?? code.match(NEW_JS)?.[0] ?? null;
};

test("the check finds what Hermes lacks, and only that", () => {
  for (const bad of ["new Intl.RelativeTimeFormat(x)", "new Intl.PluralRules()", "Intl.ListFormat", "Intl?.Segmenter", "Intl.DisplayNames", 'Intl["Locale"]', "const { PluralRules } = Intl;", "Object.groupBy(a, b)", "Promise.withResolvers()"])
    assert.ok(missing(bad), bad);
  for (const good of ["new Intl.NumberFormat()", "Intl.DateTimeFormat().resolvedOptions()", "Intl.DateTimeFormatOptions", "// Intl.RelativeTimeFormat is missing"]) assert.equal(missing(good), null, good);
});

test("no source of the app uses an Intl API or newer JavaScript that Hermes lacks", () => {
  const files = [
    "index.ts",
    ...["src", "modules"].flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
        .filter((name) => /\.[jt]sx?$/.test(name) && !name.includes("node_modules"))
        .map((name) => join(dir, name)),
    ),
  ];
  assert.ok(files.length > 100);
  for (const file of files) assert.equal(missing(readFileSync(join(root, file), "utf8")), null, file);
});

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 10, 13, 12);
const age = (ms: number, lang: Locale) => formatAge(NOW - ms, NOW, lang);

test("#1560: the settings' line about the offline copy works with Hermes' Intl alone", () => {
  const full = globalThis.Intl;
  const hermes = Object.fromEntries(HERMES_INTL.map((name) => [name, full[name as "Collator"]]));
  Object.defineProperty(globalThis, "Intl", { value: hermes, configurable: true, writable: true });
  try {
    for (const lang of LOCALES)
      for (const ms of [0, 5 * MINUTE, 3 * HOUR, DAY, 9 * DAY]) {
        const line = copyLine({ enabled: true, since: 1, lastRefresh: NOW - ms, bytes: 35 * 1024 * 1024 }, NOW, lang);
        assert.ok(line.includes(age(ms, lang)) && !line.includes("{"), `${lang}: ${line}`);
      }
  } finally {
    Object.defineProperty(globalThis, "Intl", { value: full, configurable: true, writable: true });
  }
});

test("the age of the copy in words, with the right plural", () => {
  assert.equal(age(20_000, "de"), "gerade eben");
  assert.equal(age(-HOUR, "de"), "gerade eben");
  assert.equal(age(MINUTE, "de"), "vor 1 Minute");
  assert.equal(age(HOUR - 1000, "de"), "vor 1 Stunde");
  assert.equal(age(2 * HOUR, "de"), "vor 2 Stunden");
  assert.equal(age(DAY - 1000, "de"), "gestern");
  assert.equal(age(3 * DAY, "de"), "vor 3 Tagen");
  assert.equal(age(3 * DAY, "en"), "3 days ago");
  assert.equal(age(HOUR, "en"), "1 hour ago");
  assert.equal(age(HOUR, "pl"), "1 godzinę temu");
  assert.equal(age(3 * HOUR, "pl"), "3 godziny temu");
  assert.equal(age(12 * HOUR, "pl"), "12 godzin temu");
  assert.equal(age(21 * HOUR, "pl"), "21 godzin temu");
  assert.equal(age(21 * HOUR, "ru"), "21 час назад");
  assert.equal(age(22 * HOUR, "ru"), "22 часа назад");
  assert.equal(age(11 * HOUR, "ru"), "11 часов назад");
  assert.equal(age(HOUR, "hi"), "1 घंटा पहले");
  assert.equal(age(5 * MINUTE, "zh"), "5 分钟前");
});

// Node has the rules Hermes lacks: ours are the same for every number the
// app counts.
test("plural forms follow each language's rules", () => {
  for (const lang of LOCALES) {
    const rules = new Intl.PluralRules(lang === "pt" ? "pt-PT" : lang);
    // Chinese has one form; both of ours carry the same text there.
    if (lang.startsWith("zh")) continue;
    for (let n = 1; n <= 200; n++) {
      const rule = rules.select(n);
      assert.equal(pluralForm(n, lang), rule === "one" ? "One" : rule === "few" ? "Few" : "Many", `${lang} ${n}`);
    }
  }
});
