// English: British in locales/ui/en.json, American for English (US)
// (scripts/english-us.mjs, `npm run english-us`).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { americanEnglish } from "../scripts/american-english.mjs";
import { setLocale, speaksAmerican, t } from "../src/i18n";

const read = (path: string): Record<string, string> => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));
const english = read("locales/ui/en.json");
const american = read("locales/generated/en-US.json");

test("the American texts are up to date", () => {
  const wanted = Object.fromEntries(
    Object.entries(english)
      .map(([key, text]) => [key, americanEnglish(text)])
      .filter(([key, text]) => text !== english[key]),
  );
  assert.deepEqual(american, wanted, "run npm run english-us");
});

test("the English source is British", () => {
  const found = Object.entries(english).filter(([, text]) => /\b(colors?|favorites?|canceled|center|gray|behavior|(?:recogn|organ|summar|synchron|custom|optim|minim)iz\w+)\b/i.test(text));
  assert.deepEqual(found, []);
});

test("English (US) devices read the American texts, every other English the British ones", () => {
  assert.equal(speaksAmerican(["en-US"]), true);
  assert.equal(speaksAmerican(["it-IT", "en-US"]), true);
  for (const languages of [["en-GB", "en-US"], ["en"], ["de-DE"], []]) assert.equal(speaksAmerican(languages), false, languages.join());
  setLocale("en", true);
  assert.equal(t("profileColor"), "Profile color");
  assert.equal(t("profileColor", {}, "de"), "Farbe des Profils");
  setLocale("en");
  assert.equal(t("profileColor"), "Profile colour");
});
