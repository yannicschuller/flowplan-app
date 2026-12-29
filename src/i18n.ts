// The app's own screens, notifications and widgets speak the languages of
// Flowplan: German, English, Spanish, French, Hindi, Polish, European
// Portuguese (pt-PT), Brazilian Portuguese (pt-BR), Russian, Simplified Chinese and Traditional Chinese
// (zh-Hant), after the system language (English otherwise). The texts live in locales/ui/<lang>.json
// (German is the source, English what translations start from; Simplified
// Chinese, zh-Hans, uses the terms of Flowplan's own zh catalogue and Apple's
// and Google's names: 小组件, 实时活动, 灵动岛, 控制中心; Portuguese is pt-PT
// with the terms of Flowplan's pt catalogue, pt-BR has its own texts with
// those of its pt-BR catalogue ("você", arquivo, salvar, tela), Russian says "вы", Polish "ty"
// like Flowplan's own catalogues; Spanish is one neutral Spanish for Spain
// and Latin America with "tú" and Apple's and Google's names: widget,
// Actividades en vivo, Centro de control, Atajos, Concentración; Hindi is
// standard Hindi in Devanagari with the polite "आप" and Apple's and Google's
// names: विजेट, लाइव ऐक्टिविटी, शॉर्टकट, कंट्रोल सेंटर, फ़ोकस; Traditional
// Chinese, zh-Hant, follows Taiwan's usage and the terms of Flowplan's own
// zh-Hant catalogue (實例, 帳號, 收件匣, 行事曆, 快速擷取, 「」 quotes) and
// Apple's and Google's names: 小工具, 即時動態, 動態島, 控制中心, 捷徑, 專注模式,
// 主畫面, 鎖定畫面, 快速設定). Translations come in as pull requests
// from translate.flowplan.org; test/catalogues.test.ts keeps the files in
// step.
//
// Loaded with require(), not `import x from`: Babel turns a default import
// into a call of @babel/runtime's interopRequireDefault, and the bundle of
// the iOS widget layouts (expo-widgets' layout registry) resolves no
// packages – the helper is empty there, so the layouts threw "t is not a
// function" and the iOS build failed (release 1.0.15).
/* eslint-disable @typescript-eslint/no-require-imports */
const de: typeof import("../locales/ui/de.json") = require("../locales/ui/de.json");
const enText: typeof import("../locales/ui/en.json") = require("../locales/ui/en.json");
const frText: typeof import("../locales/ui/fr.json") = require("../locales/ui/fr.json");
const zhText: typeof import("../locales/ui/zh.json") = require("../locales/ui/zh.json");
const plText: typeof import("../locales/ui/pl.json") = require("../locales/ui/pl.json");
const ptText: typeof import("../locales/ui/pt.json") = require("../locales/ui/pt.json");
const ptBrText: typeof import("../locales/ui/pt-BR.json") = require("../locales/ui/pt-BR.json");
const ruText: typeof import("../locales/ui/ru.json") = require("../locales/ui/ru.json");
const esText: typeof import("../locales/ui/es.json") = require("../locales/ui/es.json");
const hiText: typeof import("../locales/ui/hi.json") = require("../locales/ui/hi.json");
const zhHantText: typeof import("../locales/ui/zh-Hant.json") = require("../locales/ui/zh-Hant.json");

// The English above is British; what American English spells differently
// (scripts/english-us.mjs, `npm run english-us`).
const enUs: Partial<Record<string, string>> = require("../locales/generated/en-US.json");

type Key = keyof typeof de;

// Every language has every key of German (a missing one fails the type
// check, an extra one the catalogue test).
const en: Record<Key, string> = enText;
const fr: Record<Key, string> = frText;
const zh: Record<Key, string> = zhText;
const pl: Record<Key, string> = plText;
const pt: Record<Key, string> = ptText;
const ptBr: Record<Key, string> = ptBrText;
const ru: Record<Key, string> = ruText;
const es: Record<Key, string> = esText;
const hi: Record<Key, string> = hiText;
const zhHant: Record<Key, string> = zhHantText;

export const strings = { de, en, es, fr, hi, pl, pt, "pt-BR": ptBr, ru, zh, "zh-Hant": zhHant } as const;
export type Locale = keyof typeof strings;
export type TextKey = Key;

// Chinese in Traditional characters (zh-Hant, and Taiwan, Hong Kong and
// Macao without a script): "zh-Hant", not "zh", which is Simplified – as iOS
// and Android pick zh-Hant.lproj and values-b+zh+Hant for the native texts.
const TRADITIONAL = /^zh(?:[-_](?:hant\b|tw\b|hk\b|mo\b)|(?:[-_][a-z0-9]+)*[-_]hant\b)/i;

// Brazilian Portuguese: only when Brazil is named ("pt-BR", "pt_BR",
// "pt-Latn-BR"); every other Portuguese is the European "pt".
const BRAZILIAN = /^pt(?:[-_]latn)?[-_]br\b/i;

// The tag for Intl (numbers and dates; Hermes has nothing else of it): Portuguese is
// European Portuguese (pt-PT; "pt" alone formats as Brazilian Portuguese),
// Chinese Simplified Chinese, zh-Hant Traditional Chinese as in Taiwan.
export const intlLocale = (lang: Locale) => (lang === "pt" ? "pt-PT" : lang === "zh" ? "zh-CN" : lang === "zh-Hant" ? "zh-Hant-TW" : lang);

// Times of day in widgets, Live Activities, notifications and the capture
// sheet follow the person's time format in Flowplan (Settings → Appearance
// & language → Time format, server 0.14.0; flowplan#1276): "24" or "12"
// win, "Automatic" is the clock the device is set to (#959) – Android's
// "Use 24-hour format", iOS's "24-Hour Time", asked by the app
// (native/device-locale.ts). The person's setting comes from the instance
// whose data is shown (GET /api/me/clock, src/clock.ts): the active
// profile's for the app, each widget's own profile's while it is drawn
// (withClock). Unknown (an instance from before, not asked yet, a runtime
// without the device setting): what the language uses ("en" alone formats
// with 12 hours, as in the US).
let hours24: boolean | null = null;
export const setClock = (uses24: boolean | null | undefined) => {
  hours24 = typeof uses24 === "boolean" ? uses24 : null;
};
// What the device says (true: 24 hours, false: 12 hours, null: unknown) – the
// app also hands it to the page (bridge-script.ts, flowplan#986), which
// resolves the person's setting itself.
export const deviceHours24 = () => hours24;

// The person's time format: "auto" follows the device; hours24 is the clock
// the instance resolved for them (null: it does not know), used on "auto"
// only while the device says nothing.
export type ClockSetting = "auto" | "12" | "24";
export type PersonClock = { clock: ClockSetting; hours24: boolean | null };
export const resolveHours24 = (person: PersonClock | null | undefined, device: boolean | null): boolean | null =>
  person?.clock === "24" ? true : person?.clock === "12" ? false : (device ?? person?.hours24 ?? null);

// The active profile's person (null: unknown – the device alone).
let person: PersonClock | null = null;
export const setPersonClock = (value: PersonClock | null | undefined) => {
  person = value ?? null;
};
// While one widget of another profile is drawn: that profile's clock.
let scoped: { hours24: boolean | null } | null = null;
export function withClock<T>(value: boolean | null, draw: () => T): T {
  const before = scoped;
  scoped = { hours24: value };
  try {
    return draw();
  } finally {
    scoped = before;
  }
}
// The clock times of day are shown with now.
export const clockHours24 = () => (scoped ? scoped.hours24 : resolveHours24(person, hours24));
export const clockOptions = (): Intl.DateTimeFormatOptions => {
  const uses24 = clockHours24();
  return uses24 === null ? { hour: "2-digit", minute: "2-digit" } : uses24 ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : { hour: "numeric", minute: "2-digit", hourCycle: "h12" };
};
// "14:05" or "2:05 PM": a time of day in the language and the person's
// clock; `extra` adds date parts ("Fri 7 Dec 14:05").
export const clockTime = (at: number | Date, lang: Locale, extra: Intl.DateTimeFormatOptions = {}) =>
  new Intl.DateTimeFormat(intlLocale(lang), { ...extra, ...clockOptions() }).format(typeof at === "number" ? new Date(at) : at);

// pt-BR gets the Brazilian texts, every other Portuguese (pt-PT, pt-AO,
// pt-MZ …, plain pt) the European ones; every Spanish (es-ES, es-419, es-MX,
// es-AR …) the one neutral Spanish; hi-IN and hi the Hindi; zh-Hant, zh-TW,
// zh-HK and zh-MO the Traditional Chinese, zh-Hans, zh-CN and zh-SG the
// Simplified.
export function pickLocale(languages: readonly (string | null | undefined)[]): Locale {
  for (const language of languages) {
    const tag = String(language || "").toLowerCase();
    const base = tag.split(/[-_]/)[0];
    if (base === "zh" && TRADITIONAL.test(tag)) return "zh-Hant";
    if (BRAZILIAN.test(tag)) return "pt-BR";
    if (Object.hasOwn(strings, base)) return base as Locale;
  }
  return "en";
}

// Whether the device speaks English (US), asked of the same list of
// languages as pickLocale().
export const speaksAmerican = (languages: readonly (string | null | undefined)[]) =>
  /^en[-_]us\b/i.test(languages.find((l) => /^en\b/i.test(String(l || "").replace("_", "-"))) || "");

let current: Locale = "en";
let american = false;
export const setLocale = (locale: Locale, us = false) => {
  current = locale;
  american = us;
};
export const locale = () => current;

// A text in the chosen language with its {name} placeholders filled in; a
// missing or empty translation reads as English (and a missing English one
// as the key).
export function t(key: Key, params: Record<string, string | number> = {}, lang: Locale = current) {
  const text = (lang === "en" && american && enUs[key]) || strings[lang]?.[key] || strings.en[key] || key;
  return text.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ""));
}

// Which of a text's plural forms a whole number takes ("…One", "…Few",
// "…Many" in the catalogues) – Hermes has no Intl.PluralRules.
export type PluralForm = "One" | "Few" | "Many";
export function pluralForm(count: number, lang: Locale = current): PluralForm {
  const tens = count % 100;
  const ones = count % 10;
  const few = ones >= 2 && ones <= 4 && !(tens >= 12 && tens <= 14);
  if (lang === "ru") return ones === 1 && tens !== 11 ? "One" : few ? "Few" : "Many";
  if (lang === "pl") return count === 1 ? "One" : few ? "Few" : "Many";
  if (lang === "fr" || lang === "hi") return count <= 1 ? "One" : "Many";
  return count === 1 ? "One" : "Many";
}
