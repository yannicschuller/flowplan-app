// Localizable.strings for the widget screenshots: the same texts the widget
// extension gets (app.config.ts → locales → ios["Localizable.strings"]).
// Usage: node tools/widget-snapshots/strings.js <app folder> [lang …]
const fs = require("node:fs");
const path = require("node:path");
const suite = require("../../plugins/widget-suite/strings");
const intents = require("../../plugins/intents/strings");

const escape = (value) => String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
const [app, ...langs] = process.argv.slice(2);
if (!app) throw new Error("usage: strings.js <app folder> [lang …]");
for (const lang of langs.length ? langs : ["de", "en"]) {
  const table = { ...suite.localizable(suite.strings, lang), ...intents.localizable(lang) };
  const dir = path.join(app, `${suite.lproj(lang)}.lproj`);
  fs.mkdirSync(dir, { recursive: true });
  const text = Object.entries(table).map(([key, value]) => `"${escape(key)}" = "${escape(value)}";`).join("\n") + "\n";
  fs.writeFileSync(path.join(dir, "Localizable.strings"), text);
  console.log(`${lang}: ${Object.keys(table).length} texts`);
}
