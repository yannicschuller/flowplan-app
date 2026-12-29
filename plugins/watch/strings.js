// The texts of the Apple Watch app and its complications (plugins/watch/**/*.swift)
// in German, English, Spanish, French, Hindi, Polish, European and Brazilian Portuguese,
// Russian, Simplified and Traditional Chinese: plugins/watch/locales/<lang>.json
// (German written by hand, translations from translate.flowplan.org; an
// empty text reads as English). Keys as in the widget suite (catalogue.js):
// - the English text itself, as watchOS looks it up in Localizable.strings
//   (L("…"), App Intents' titles, the complications' names);
// - "phrase.<name>": a Siri and Shortcuts phrase (AppShortcuts.strings);
// - "plist.<key>": a permission text of the watch app (InfoPlist.strings).
// plugins/with-watch.js writes the .lproj files; test/watch.test.ts checks
// that every text of the Swift sources is here.
const { LANGS, read } = require("../widget-suite/catalogue");
const { lproj } = require("../widget-suite/strings");

const { strings: all, phrases } = read(`${__dirname}/locales`);
const strings = Object.fromEntries(Object.entries(all).filter(([key]) => !key.startsWith("plist.")));
const plist = Object.fromEntries(Object.entries(all).filter(([key]) => key.startsWith("plist.")).map(([key, value]) => [key.slice("plist.".length), value]));

const escape = (value) => value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
const stringsFile = (table) =>
  Object.entries(table)
    .map(([key, value]) => `"${escape(key)}" = "${escape(value)}";`)
    .join("\n") + "\n";

// English text → the language's text.
const localizable = (lang) => Object.fromEntries(Object.entries(strings).map(([key, value]) => [key, value[lang]]));
// App Shortcuts' phrases: the English phrase → the language's.
const shortcuts = (lang) => Object.fromEntries(Object.entries(phrases).map(([key, value]) => [key, lang === "en" ? key : value[lang]]));
// The watch app's permission texts (InfoPlist.strings).
const infoPlist = (lang) => Object.fromEntries(Object.entries(plist).map(([key, value]) => [key, value[lang]]));

module.exports = { LANGS, lproj, strings, phrases, plist, localizable, shortcuts, infoPlist, stringsFile };
