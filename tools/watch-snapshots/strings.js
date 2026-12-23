// Writes the watch app's texts as .lproj folders into the screenshot app.
// Usage: node tools/watch-snapshots/strings.js <app folder>
const fs = require("node:fs");
const path = require("node:path");
const { LANGS, lproj, localizable, stringsFile } = require("../../plugins/watch/strings");

for (const lang of LANGS) {
  const folder = path.join(process.argv[2], `${lproj(lang)}.lproj`);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "Localizable.strings"), stringsFile(localizable(lang)));
}
process.stdout.write(LANGS.map((lang) => `<string>${lproj(lang)}</string>`).join(""));
