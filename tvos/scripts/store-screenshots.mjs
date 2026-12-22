// The Apple TV's App Store screenshots (3840×2160, store/app-store-tvos)
// from the display mock, in every language of the iPhone listing that has
// screenshots of its own. Drives a booted Apple TV 4K simulator with the
// debug build (`npm run tvos:build`): the mock runs in this process, the app
// pairs with it by itself (`-FlowplanServer`), the mock's /mock switches set
// the scene and `xcrun simctl io` takes the picture.
//
//   npm run tvos:build
//   npm run tvos:screenshots -- --device <udid or name> [--locales de-DE,fr-FR] [--port 4471] [--out <folder>]
//
// --out writes the raw captures there instead (e.g. for a pull request).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { createMock } from "../../tools/display-mock.mjs";

const root = new URL("../..", import.meta.url).pathname;
const APP = `${root}tvos/build/Build/Products/Debug-appletvsimulator/Flowplan.app`;
const BUNDLE_ID = "app.flowplan.mobile";
// App Store folder → the mock's language and the Apple TV's.
const LOCALES = {
  "de-DE": ["de", "de"],
  "en-US": ["en", "en"],
  "es-ES": ["es", "es"],
  "fr-FR": ["fr", "fr"],
  hi: ["hi", "hi"],
  pl: ["pl", "pl"],
  "pt-PT": ["pt", "pt-PT"],
  ru: ["ru", "ru"],
  "zh-Hans": ["zh", "zh-Hans"],
};
// What each screenshot shows: the mock's switches, then a pause for the app.
const SHOTS = [
  ["01-room", ["/mock/scene/free", "/mock/only/none"]],
  ["02-dashboard", ["/mock/scene/wall", "/mock/only/dashboard"]],
  ["03-notes", ["/mock/only/none", "/mock/scene/busy", "/mock/notes/add"]],
  ["04-present", ["/mock/scene/present", "/mock/next", "/mock/next"]],
  ["05-board", ["/mock/scene/wall", "/mock/only/board"]],
];

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, arg, i, all) => (arg.startsWith("--") ? [...pairs, [arg.slice(2), all[i + 1]]] : pairs), []),
);
if (!args.device) throw new Error("--device <udid or name> of a booted Apple TV 4K simulator");
if (!existsSync(APP)) throw new Error(`No debug build at ${APP}: npm run tvos:build`);
const port = Number(args.port) || 4471;
const locales = args.locales ? args.locales.split(",") : Object.keys(LOCALES);
const base = `http://localhost:${port}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const simctl = (...rest) => execFileSync("xcrun", ["simctl", ...rest], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const mock = async (path) => {
  const answer = await fetch(base + path);
  if (!answer.ok) throw new Error(`${path}: ${answer.status}`);
  return answer.json();
};

const server = createMock({ env: {}, pairAfter: 2000 });
await new Promise((resolve) => server.listen(port, resolve));
try {
  // A fresh installation that pairs with this mock (the simulator's
  // keychain would keep an earlier pairing).
  try {
    simctl("uninstall", args.device, BUNDLE_ID);
  } catch {
    // Not installed.
  }
  simctl("keychain", args.device, "reset");
  simctl("install", args.device, APP);
  for (const locale of locales) {
    const [lang, apple] = LOCALES[locale] ?? [];
    if (!lang) throw new Error(`Unknown locale ${locale} (${Object.keys(LOCALES).join(", ")})`);
    for (const path of ["/mock/fail/0", "/mock/kind/room", "/mock/appearance/dark", "/mock/content/normal", "/mock/notes/reset", "/mock/hold/0", `/mock/lang/${lang}`]) await mock(path);
    try {
      simctl("terminate", args.device, BUNDLE_ID);
    } catch {
      // Not running.
    }
    simctl("launch", args.device, BUNDLE_ID, "-FlowplanServer", base, "-AppleLanguages", `(${apple})`, "-AppleLocale", apple.replace("-", "_"));
    // Pairing (2 s) and the first state.
    for (let i = 0; i < 60 && !(await mock("/mock")).paired; i++) await sleep(500);
    await sleep(4000);
    const dir = args.out ? `${args.out}/${locale}` : `${root}store/app-store-tvos/screenshots/${locale}`;
    if (!args.out) rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    for (const [name, paths] of SHOTS) {
      for (const path of paths) await mock(path);
      // Charts, pictures and the dissolve between items.
      await sleep(7000);
      const raw = `${dir}/${name}.raw.png`;
      simctl("io", args.device, "screenshot", "--type=png", raw);
      const file = `${dir}/${name}-appletv.png`;
      // PNG for the store: sRGB, no alpha, a 256-colour palette (as store-export.mjs).
      writeFileSync(file, await sharp(raw).removeAlpha().toColourspace("srgb").png({ palette: true, colours: 256, quality: 92, dither: 0.8, effort: 10, compressionLevel: 9 }).toBuffer());
      rmSync(raw);
      console.log(file.replace(root, ""));
    }
  }
} finally {
  server.close();
  server.closeAllConnections?.();
}
