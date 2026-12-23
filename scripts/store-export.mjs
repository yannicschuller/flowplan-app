// The App Store screenshots and the creative asset from the store editor
// (tools/store-editor, its deck in app-store-screenshots.json): drives the
// editor's own "Export bundle → All devices" in Chromium (scale 1, the exact
// pixel sizes) and writes the files fastlane deliver reads.
//
//   (cd tools/store-editor && npm install && npm run dev -- --port 3300)
//   npm run store:export                            (editor on http://127.0.0.1:3300)
//   npm run store:export -- --editor http://127.0.0.1:3000 --contact /tmp/review
//
// Writes
//   store/app-store/screenshots/<de-DE|en-US|fr-FR|zh-Hans|es-ES|hi|pl|pt-PT|ru>/NN-name-<iphone-69|iphone-65|ipad-13>.png
//   store/app-store/creative/<de-DE|…|ru>/universal.png   (5244×2950)
// replacing what was there, as PNG without alpha, compressed to a palette.
// --contact also writes one contact sheet per device and language.
import { chromium } from "playwright";
import sharp from "sharp";
import { createRequire } from "node:module";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({
  options: {
    editor: { type: "string", default: "http://127.0.0.1:3300" },
    chromium: { type: "string", default: process.env.CHROMIUM_PATH || "" },
    contact: { type: "string", default: "" },
    zip: { type: "string", default: "" },
  },
});
const root = new URL("..", import.meta.url).pathname;
// The zip library the editor itself uses (tools/store-editor/node_modules).
const JSZip = createRequire(`${root}tools/store-editor/package.json`)("jszip");
// The editor's language codes → the App Store's folders (fastlane deliver).
const STORE = { de: "de-DE", en: "en-US", fr: "fr-FR", "zh-Hans": "zh-Hans", es: "es-ES", hi: "hi", pl: "pl", "pt-PT": "pt-PT", ru: "ru" };
// The editor's export sizes → the App Store device slots of the upload.
const SLOTS = { "iphone/1320x2868": "iphone-69", "iphone/1284x2778": "iphone-65", "ipad/2064x2752": "ipad-13" };
const project = JSON.parse(readFileSync(`${root}tools/store-editor/app-store-screenshots.json`, "utf8"));
// Slide names from their ids (iphone-01-home → 01-home), by position.
const names = (device) => project.slidesByDevice[device].map((slide) => slide.id.replace(`${device}-`, ""));

async function exportZip() {
  if (args.zip) return readFileSync(args.zip);
  const browser = await chromium.launch(args.chromium ? { executablePath: args.chromium, args: ["--no-sandbox"] } : {});
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1, acceptDownloads: true });
  await page.goto(args.editor);
  await page.waitForTimeout(10_000);
  const download = page.waitForEvent("download", { timeout: 1_800_000 });
  const failed = page
    .locator("[data-sonner-toast][data-type=error]")
    .first()
    .waitFor({ timeout: 1_800_000 })
    .then(async () => {
      throw new Error(`The editor's export failed: ${await page.locator("[data-sonner-toast][data-type=error]").first().innerText()}`);
    });
  await page.getByRole("button", { name: "More export options" }).click();
  await page.getByText("All devices", { exact: true }).click();
  const file = await Promise.race([download, failed]);
  const saved = `${root}store/.cache/store-editor-export.zip`;
  mkdirSync(`${root}store/.cache`, { recursive: true });
  await file.saveAs(saved);
  const buffer = readFileSync(saved);
  await browser.close();
  return buffer;
}

// PNG for the store: sRGB, no alpha, a 256-colour palette with dithering.
const storePng = (buffer) =>
  sharp(buffer).removeAlpha().toColourspace("srgb").png({ palette: true, colours: 256, quality: 92, dither: 0.8, effort: 10, compressionLevel: 9 }).toBuffer();

const zip = await JSZip.loadAsync(await exportZip());
for (const locale of Object.values(STORE)) {
  // The watch's screenshots come from tools/watch-snapshots and stay.
  mkdirSync(`${root}store/app-store/screenshots/${locale}`, { recursive: true });
  for (const file of readdirSync(`${root}store/app-store/screenshots/${locale}`)) if (!file.endsWith("-watch.png")) rmSync(`${root}store/app-store/screenshots/${locale}/${file}`, { recursive: true, force: true });
  rmSync(`${root}store/app-store/creative/${locale}`, { recursive: true, force: true });
  mkdirSync(`${root}store/app-store/creative/${locale}`, { recursive: true });
}
const sheets = {};
for (const [path, entry] of Object.entries(zip.files)) {
  const m = /^ios\/([\w-]+)\/(\d+x\d+)\/([\w-]+)\/(\d\d)-[\w-]+\.png$/.exec(path);
  if (!m || entry.dir) continue;
  const [, device, size, locale, number] = m;
  if (!STORE[locale]) continue;
  const data = await entry.async("nodebuffer");
  let out;
  if (device === "creative-universal") out = `${root}store/app-store/creative/${STORE[locale]}/universal.png`;
  else if (SLOTS[`${device}/${size}`]) out = `${root}store/app-store/screenshots/${STORE[locale]}/${names(device)[Number(number) - 1]}-${SLOTS[`${device}/${size}`]}.png`;
  else continue;
  writeFileSync(out, await storePng(data));
  console.log(out.replace(root, ""));
  const slot = SLOTS[`${device}/${size}`];
  if (args.contact && (device === "creative-universal" || slot === "iphone-69" || slot === "ipad-13")) (sheets[`${device}-${STORE[locale]}`] ??= []).push([path, data]);
}

// Contact sheets: every slide of a device and language side by side.
if (args.contact) {
  mkdirSync(args.contact, { recursive: true });
  for (const [name, files] of Object.entries(sheets)) {
    files.sort(([a], [b]) => a.localeCompare(b));
    const height = name.startsWith("creative") ? 900 : 1100, gap = 30;
    const items = await Promise.all(files.map(async ([, data]) => {
      const { data: input, info } = await sharp(data).resize({ height }).png().toBuffer({ resolveWithObject: true });
      return { input, width: info.width };
    }));
    let x = gap;
    const composite = items.map((item) => ({ input: item.input, left: (x += item.width + gap) - item.width - gap, top: gap }));
    await sharp({ create: { width: x, height: height + 2 * gap, channels: 3, background: "#d9d6cf" } }).composite(composite).png({ compressionLevel: 9 }).toFile(`${args.contact}/${name}.png`);
    console.log(`${args.contact}/${name}.png`);
  }
}
