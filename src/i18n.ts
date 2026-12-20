// The app's own screens, notifications and widgets speak the languages of
// Flowplan: German, English, Spanish, French, Hindi, Polish, European
// Portuguese (pt-PT), Russian, Simplified Chinese and Traditional Chinese
// (zh-Hant), after the system language (English otherwise). The texts live in locales/ui/<lang>.json
// (German is the source, English what translations start from; Simplified
// Chinese, zh-Hans, uses the terms of Flowplan's own zh catalogue and Apple's
// and Google's names: 小组件, 实时活动, 灵动岛, 控制中心; Portuguese is pt-PT
// with the terms of Flowplan's pt catalogue, Russian says "вы", Polish "ty"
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
const ruText: typeof import("../locales/ui/ru.json") = require("../locales/ui/ru.json");
const esText: typeof import("../locales/ui/es.json") = require("../locales/ui/es.json");
const hiText: typeof import("../locales/ui/hi.json") = require("../locales/ui/hi.json");
const zhHantText: typeof import("../locales/ui/zh-Hant.json") = require("../locales/ui/zh-Hant.json");

type Key = keyof typeof de;

// Every language has every key of German (a missing one fails the type
// check, an extra one the catalogue test).
const en: Record<Key, string> = enText;
const fr: Record<Key, string> = frText;
const zh: Record<Key, string> = zhText;
const pl: Record<Key, string> = plText;
const pt: Record<Key, string> = ptText;
const ru: Record<Key, string> = ruText;
const es: Record<Key, string> = esText;
const hi: Record<Key, string> = hiText;
const zhHant: Record<Key, string> = zhHantText;

export const strings = { de, en, es, fr, hi, pl, pt, ru, zh, "zh-Hant": zhHant } as const;
export type Locale = keyof typeof strings;
export type TextKey = Key;

// Chinese in Traditional characters (zh-Hant, and Taiwan, Hong Kong and
// Macao without a script): "zh-Hant", not "zh", which is Simplified – as iOS
// and Android pick zh-Hant.lproj and values-b+zh+Hant for the native texts.
const TRADITIONAL = /^zh(?:[-_](?:hant\b|tw\b|hk\b|mo\b)|(?:[-_][a-z0-9]+)*[-_]hant\b)/i;

// The tag for Intl (numbers, dates, relative times): Portuguese is
// European Portuguese (pt-PT; "pt" alone formats as Brazilian Portuguese),
// Chinese Simplified Chinese, zh-Hant Traditional Chinese as in Taiwan.
export const intlLocale = (lang: Locale) => (lang === "pt" ? "pt-PT" : lang === "zh" ? "zh-CN" : lang === "zh-Hant" ? "zh-Hant-TW" : lang);

// Times of day in widgets, Live Activities and notifications follow the
// clock the device is set to (#959): Android's "Use 24-hour format", iOS's
// "24-Hour Time" – Flowplan itself has no clock setting per person, the app
// asks the system (native/device-locale.ts). Unknown (not asked yet, or
// a runtime without the setting): what the language uses ("en" alone formats
// with 12 hours, as in the US).
let hours24: boolean | null = null;
export const setClock = (uses24: boolean | null | undefined) => {
  hours24 = typeof uses24 === "boolean" ? uses24 : null;
};
// What the device says (true: 24 hours, false: 12 hours, null: unknown) – the
// app also hands it to the page (bridge-script.ts, flowplan#986).
export const deviceHours24 = () => hours24;
export const clockOptions = (): Intl.DateTimeFormatOptions =>
  hours24 === null ? { hour: "2-digit", minute: "2-digit" } : hours24 ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } : { hour: "numeric", minute: "2-digit", hourCycle: "h12" };
// "14:05" or "2:05 PM": a time of day in the language and the device's clock;
// `extra` adds date parts ("Fri 7 Dec 14:05").
export const clockTime = (at: number | Date, lang: Locale, extra: Intl.DateTimeFormatOptions = {}) =>
  new Intl.DateTimeFormat(intlLocale(lang), { ...extra, ...clockOptions() }).format(typeof at === "number" ? new Date(at) : at);

// Every Portuguese (pt-PT, pt-BR, pt) gets the European Portuguese texts –
// the only Portuguese Flowplan has; every Spanish (es-ES, es-419, es-MX,
// es-AR …) the one neutral Spanish; hi-IN and hi the Hindi; zh-Hant, zh-TW,
// zh-HK and zh-MO the Traditional Chinese, zh-Hans, zh-CN and zh-SG the
// Simplified.
export function pickLocale(languages: readonly (string | null | undefined)[]): Locale {
  for (const language of languages) {
    const tag = String(language || "").toLowerCase();
    const base = tag.split(/[-_]/)[0];
    if (base === "zh" && TRADITIONAL.test(tag)) return "zh-Hant";
    if (Object.hasOwn(strings, base)) return base as Locale;
  }
  return "en";
}

let current: Locale = "en";
export const setLocale = (locale: Locale) => {
  current = locale;
};
export const locale = () => current;

// A text in the chosen language with its {name} placeholders filled in; a
// missing or empty translation reads as English (and a missing English one
// as the key).
export function t(key: Key, params: Record<string, string | number> = {}, lang: Locale = current) {
  const text = strings[lang]?.[key] || strings.en[key] || key;
  return text.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ""));
}
