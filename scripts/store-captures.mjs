// The captures the store editor (tools/store-editor) frames: each raw page
// of scripts/screenshots.mjs as the whole device screen – the status bar and
// home indicator the app paints in the page's edge colours, the page between
// them – at the device's pixel size, plus the home screen with Flowplan's
// widgets.
//
//   npm run store:captures                    (all languages)
//   npm run store:captures -- --locales de
//
// It also draws the closer's picture (tools/store-editor/public/art/servers.png).
//
// The widgets are the real renders of the widget screenshot CI
// (tools/widget-snapshots on the branch ci/widget-screenshots: the shipped
// SwiftUI views with their German sample content, drawn in a simulator) –
// fetched once from the branch widget-screenshots (scripts/store-widgets.mjs,
// WIDGET_RENDERS) into store/.cache/widgets/. They exist in German only, so only the German set
// has the widgets screen; the other languages show the inbox in its place
// (GLANCE below).
//
// Writes tools/store-editor/public/screenshots/apple/<iphone|ipad>/<de|en|fr|zh-Hans|es|hi|pl|pt-PT|ru>/<name>.png.
import { chromium } from "playwright";
import sharp from "sharp";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { DEVICES } from "./devices.mjs";
import { dataUrl, screen } from "./frame.mjs";
import { homeScreen, widgets } from "./store-widgets.mjs";
import { BRAND_FONTS, DECK_LOCALE } from "./store-style.mjs";

const { values: args } = parseArgs({
  options: {
    locales: { type: "string", default: Object.keys(DECK_LOCALE).join(",") },
    chromium: { type: "string", default: process.env.CHROMIUM_PATH || "" },
  },
});
const root = new URL("..", import.meta.url).pathname;
const raw = `${root}store/.cache/raw`;
const out = `${root}tools/store-editor/public/screenshots/apple`;
// The editor's language codes (zh-Hans, pt-PT; store-style.mjs DECK_LOCALE), the raw folders the short ones.
export const EDITOR_LOCALE = DECK_LOCALE;
// Raw device → editor deck (the 6.5" iPhone is exported from the 6.9" deck).
const DECKS = { "iphone-69": "iphone", "ipad-13": "ipad" };

// The slot of the widgets: German has them, the others the inbox (see above).
export const GLANCE = (short) => (short === "de" ? "widgets" : "inbox");

const browser = await chromium.launch(args.chromium ? { executablePath: args.chromium, args: ["--no-sandbox"] } : {});
// The closer's picture (slide 8): one app, several Flowplan servers, each in
// its own colour (the colour the widgets take, see above). Hosts only, so it
// needs no translation; example.org/.net are reserved for examples.
const SERVERS = [
  ["#4146e6", "app.flowplan.org", true],
  ["#2f7d6d", "team.example.org", false],
  ["#e0663a", "home.example.net", false],
];
function serversArt() {
  const icon = dataUrl(`${root}store/icons/app-store-1024.png`);
  const card = ([color, host, active], i) => `<div class="card" style="--c:${color};transform:translateX(${i * 30}px) rotate(${[-2, 1.5, -1][i]}deg)">
    <span class="dot"></span><span class="host">${host}</span>${active ? '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>' : ""}</div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>${BRAND_FONTS}
    html,body{margin:0;background:transparent}
    body{width:1200px;padding:60px 140px 80px 40px;box-sizing:border-box;font-family:"Inter Tight",sans-serif}
    .icon{display:block;width:220px;height:220px;border-radius:50px;margin:0 auto 70px;box-shadow:0 30px 70px rgba(0,0,0,.45)}
    .card{display:flex;align-items:center;gap:34px;width:820px;margin:0 0 34px 70px;padding:44px 52px;border-radius:44px;background:#fbfaf7;box-shadow:0 24px 60px rgba(0,0,0,.35)}
    .dot{width:54px;height:54px;border-radius:50%;background:var(--c);box-shadow:inset 0 -6px 0 rgba(0,0,0,.15)}
    .host{flex:1;font-size:58px;font-weight:650;letter-spacing:-.02em;color:#17172b}
    svg{width:64px;height:64px;fill:none;stroke:var(--c);stroke-width:3;stroke-linecap:round;stroke-linejoin:round}
  </style></head><body><img class="icon" src="${icon}">${SERVERS.map(card).join("")}</body></html>`;
}
{
  const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1 });
  const p = await context.newPage();
  await p.setContent(serversArt(), { waitUntil: "load" });
  await p.evaluate(() => document.fonts.ready);
  mkdirSync(`${root}tools/store-editor/public/art`, { recursive: true });
  await p.locator("body").screenshot({ path: `${root}tools/store-editor/public/art/servers.png`, omitBackground: true });
  await context.close();
}

let w = null;
for (const short of args.locales.split(",")) {
  for (const [key, deck] of Object.entries(DECKS)) {
    const device = DEVICES[key];
    const dir = `${raw}/${short}/${key}`;
    if (!existsSync(dir)) {
      console.log(`No captures in ${dir.replace(root, "")} – run npm run screenshots -- --locales ${short}`);
      continue;
    }
    const target = `${out}/${deck}/${EDITOR_LOCALE[short]}`;
    mkdirSync(target, { recursive: true });
    const context = await browser.newContext({ viewport: { width: device.width, height: device.height }, deviceScaleFactor: device.scale });
    const shotPage = await context.newPage();
    const shoot = async (html, file) => {
      await shotPage.setContent(html, { waitUntil: "load" });
      await shotPage.evaluate(() => document.fonts.ready);
      writeFileSync(file, await sharp(await shotPage.screenshot({ type: "png" })).removeAlpha().png({ compressionLevel: 9 }).toBuffer());
      console.log(file.replace(root, ""));
    };
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".png")).sort()) {
      const name = file.replace(/\.png$/, "");
      const meta = JSON.parse(readFileSync(`${dir}/${name}.json`, "utf8"));
      const inner = meta.full ? `<img src="${dataUrl(`${dir}/${file}`)}" style="display:block;width:${device.width}px">` : screen(device, `${dir}/${file}`, meta, device.width);
      await shoot(`<!doctype html><html><body style="margin:0">${inner}</body></html>`, `${target}/${name}.png`);
    }
    if (short === "de") {
      w ??= await widgets();
      await shoot(homeScreen(device, w, "de"), `${target}/widgets.png`);
    }
    // One name for the editor's {locale} path: the widgets in German, else the inbox.
    if (existsSync(`${target}/${GLANCE(short)}.png`)) copyFileSync(`${target}/${GLANCE(short)}.png`, `${target}/glance.png`);
    await context.close();
  }
}
await browser.close();
