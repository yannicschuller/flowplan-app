// Writes tvos/Generated/ (version, texts) and, with XcodeGen, the Xcode
// project of the Apple TV app from tvos/project.yml with the pinned Swift
// packages (tvos/Package.resolved). Neither is committed.
//   npm run tvos                   (FLOWPLAN_BUILD=1 for a rebuild, as for iOS)
//   node tvos/scripts/project.mjs --no-xcodegen   only Generated/
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const tvos = new URL("..", import.meta.url).pathname;
const root = new URL("../..", import.meta.url).pathname;
const require = createRequire(import.meta.url);
const { buildNumber } = require(`${root}src/version.js`);

// Catalogue (tvos/locales, as the app's other catalogues) → Apple's language.
export const LANGUAGES = { de: "de", en: "en", es: "es", fr: "fr", hi: "hi", pl: "pl", pt: "pt-PT", "pt-BR": "pt-BR", ru: "ru", zh: "zh-Hans", "zh-Hant": "zh-Hant" };

const version = JSON.parse(readFileSync(`${root}package.json`, "utf8")).version;
const build = buildNumber(version, process.env.FLOWPLAN_BUILD);
const generated = `${tvos}Generated/`;
rmSync(`${generated}Localizable`, { recursive: true, force: true });
mkdirSync(generated, { recursive: true });
writeFileSync(
  `${generated}Version.xcconfig`,
  `// Written by tvos/scripts/project.mjs from package.json (README → Versioning).\nMARKETING_VERSION = ${version}\nCURRENT_PROJECT_VERSION = ${build}\nFLOWPLAN_TEAM_ID = ${process.env.IOS_TEAM_ID ?? ""}\n`,
);

const quote = (text) => `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
const english = JSON.parse(readFileSync(`${tvos}locales/en.json`, "utf8"));
for (const [catalogue, language] of Object.entries(LANGUAGES)) {
  const texts = JSON.parse(readFileSync(`${tvos}locales/${catalogue}.json`, "utf8"));
  const dir = `${generated}Localizable/${language}.lproj`;
  mkdirSync(dir, { recursive: true });
  // An empty text reads as English. `plist.<key>` are Info.plist texts.
  const lines = (plist) =>
    Object.entries(texts)
      .filter(([key]) => key.startsWith("plist.") === plist)
      .map(([key, text]) => `${quote(plist ? key.slice(6) : key)} = ${quote(text || english[key])};`)
      .join("\n") + "\n";
  writeFileSync(`${dir}/Localizable.strings`, lines(false));
  writeFileSync(`${dir}/InfoPlist.strings`, lines(true));
}

if (!process.argv.includes("--no-xcodegen")) {
  execFileSync("xcodegen", ["generate", "--spec", `${tvos}project.yml`, "--project", tvos], { stdio: "inherit" });
  // LiveKit and the packages it brings, pinned (tvos/Package.resolved,
  // committed): Xcode, xcodebuild and CI resolve exactly these. After a new
  // LiveKit version in project.yml, resolve once and copy the project's
  // file back here.
  const swiftpm = `${tvos}Flowplan TV.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/`;
  mkdirSync(swiftpm, { recursive: true });
  copyFileSync(`${tvos}Package.resolved`, `${swiftpm}Package.resolved`);
}
console.log(`Apple TV app ${version} (${build})`);
