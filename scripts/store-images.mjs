// Google Play images from the raw screenshots (scripts/screenshots.mjs): each
// screen in a device frame under a short headline, on Flowplan's warm paper
// with its ultramarine accent, in the exact sizes of the stores – PNG, sRGB,
// no alpha, compressed to a palette. Plus Google Play's feature graphic.
//
//   npm run store:images
//   npm run store:images -- --contact <folder>   (also one contact sheet per language)
//   npm run store:images -- --locales zh        (only these languages)
//
// The App Store's screenshots and creative asset come from the store editor
// instead (tools/store-editor, npm run store:export – store/README.md →
// Screenshots); this script only writes Google Play's images, from Play's
// captures (the android-* devices, which the App Store run leaves out):
//   npm run screenshots -- --locales es --only iphone-69,ipad-13,android-phone,android-7,android-10
// The screens are those of the App Store set, in its order (PLAY_SHOTS),
// with the channel in place of the closer. German, English, French and
// Chinese still have the earlier set (made from captures that no longer
// exist); running this for them replaces it with this one.
//
// Writes the layout fastlane supply reads:
//   store/google-play/<de-DE|en-US|…|ru-RU>/images/{phoneScreenshots,sevenInchScreenshots,tenInchScreenshots}/N.png
//   store/google-play/<de-DE|en-US|…|ru-RU>/images/{featureGraphic.png,icon.png}
// A language whose Play captures are missing is left as it is.
import { chromium } from "playwright";
import sharp from "sharp";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { DEVICES } from "./devices.mjs";
import { dataUrl, screen } from "./frame.mjs";
import { BRAND_FONTS, CAPTIONS, FONTS, PAPER, STORE_LOCALES, esc, headline, htmlLang } from "./store-style.mjs";

const { values: args } = parseArgs({
  options: {
    contact: { type: "string", default: "" },
    locales: { type: "string", default: Object.keys(STORE_LOCALES).join(",") },
    chromium: { type: "string", default: process.env.CHROMIUM_PATH || "" },
  },
});
const root = new URL("..", import.meta.url).pathname;
const raw = `${root}store/.cache/raw`;

// Output size per device (the stores' required pixel sizes).
const OUTPUT = {
  "iphone-69": [1320, 2868],
  "iphone-65": [1284, 2778],
  "ipad-13": [2064, 2752],
  "android-phone": [1080, 1920],
  "android-7": [1200, 1920],
  "android-10": [1600, 2560],
};
const PLAY_FOLDER = { "android-phone": "phoneScreenshots", "android-7": "sevenInchScreenshots", "android-10": "tenInchScreenshots" };
// The raw shots (scripts/screenshots.mjs) Play shows, in this order.
const PLAY_SHOTS = ["home", "tasks", "together", "inbox", "board", "whiteboard", "plan", "chat"];
// Instrument Serif and Sans have no Cyrillic or Devanagari: there the
// headline and its line are set in the App Store deck's faces (Inter Tight,
// Noto Sans Devanagari), as the store editor does.
const SCRIPT_FONTS = `${BRAND_FONTS}
  :lang(ru) h1,:lang(hi) h1{font-family:"Inter Tight","Noto Sans Devanagari",sans-serif;font-weight:750;letter-spacing:-.025em;line-height:1.2}
  :lang(ru) p,:lang(hi) p{font-family:"Inter Tight","Noto Sans Devanagari",sans-serif}`;

const FEATURE = {
  de: "Notizen, Projekte und dein Team – auf deinem Server.",
  en: "Notes, projects and your team – on your own server.",
  fr: "Notes, projets et ton équipe – sur ton serveur.",
  zh: "笔记、项目和你的团队——在你自己的服务器上。",
  es: "Notas, proyectos y tu equipo – en tu propio servidor.",
  hi: "नोट्स, प्रोजेक्ट और आपकी टीम – आपके अपने सर्वर पर।",
  pl: "Notatki, projekty i Twój zespół – na Twoim serwerze.",
  pt: "Notas, projetos e a sua equipa – no seu próprio servidor.",
  ru: "Заметки, проекты и команда – на вашем сервере.",
};

// A modern device: thin dark bezel, a light metal edge, a soft shadow.
function device(dev, meta, shot, screenWidth) {
  const inner = meta.full
    ? `<img src="${dataUrl(shot)}" style="display:block;width:${screenWidth}px;height:${(screenWidth * dev.height) / dev.width}px">`
    : screen(dev, shot, meta, screenWidth);
  const bezel = Math.round(screenWidth * (dev.tablet ? 0.024 : 0.032));
  const radius = Math.round(screenWidth * (dev.tablet ? 0.04 : dev.platform === "ios" ? 0.125 : 0.085));
  const edge = Math.max(2, Math.round(screenWidth * 0.004));
  return `<div style="padding:${bezel}px;background:#141318;border-radius:${radius + bezel}px;box-shadow:0 0 0 ${edge}px #c9c6cf,0 ${bezel * 3}px ${bezel * 7}px rgba(44,40,92,.20),0 ${bezel}px ${bezel * 2}px rgba(44,40,92,.10)">
    <div style="border-radius:${radius}px;overflow:hidden;transform:translateZ(0)">${inner}</div></div>`;
}

function poster(width, height, dev, shot, meta, [title, subtitle], lang) {
  const tablet = dev.tablet;
  // The sans faces of Cyrillic and Devanagari run larger than Instrument Serif.
  const title1 = Math.round(width * (tablet ? 0.062 : 0.086) * (lang === "ru" || lang === "hi" ? 0.78 : 1));
  const sub = Math.round(width * (tablet ? 0.024 : 0.036));
  const top = Math.round(height * (tablet ? 0.055 : 0.062));
  // The same room for the text on every frame (one line of headline, two
  // below it), so the devices line up across the set.
  const header = top + title1 * 1.04 + sub * 0.55 + sub * 1.3 * 2;
  const textHeight = header + height * 0.035;
  // The device is as large as fits, running a little off the bottom edge.
  const bleed = height * (tablet ? 0.05 : 0.07);
  const screenWidth = Math.round(Math.min(width * (tablet ? 0.8 : 0.82), ((height - textHeight + bleed) * dev.width) / dev.height));
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><style>${FONTS}${SCRIPT_FONTS}
    *{box-sizing:border-box}html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden}
    body{background:${PAPER};color:#1d1c22;display:flex;flex-direction:column;align-items:center;font-family:"Instrument Sans",system-ui,sans-serif}
    h1{margin:${top}px ${Math.round(width * 0.07)}px 0;font:400 ${title1}px/1.04 "Instrument Serif",Georgia,serif;letter-spacing:-.012em;text-align:center;text-wrap:balance}
    .dot{color:#f0663a}
    p{margin:${Math.round(sub * 0.55)}px ${Math.round(width * 0.09)}px 0;font-size:${sub}px;line-height:1.3;font-weight:500;color:#5e5a66;text-align:center;text-wrap:balance}
    .device{margin-top:${Math.round(height * 0.035)}px}
    header{height:${Math.ceil(header)}px;display:flex;flex-direction:column;align-items:center;flex:none}
  </style></head><body><header><h1>${headline(title)}</h1><p>${esc(subtitle)}</p></header>
  <div class="device">${device(dev, meta, shot, screenWidth)}</div></body></html>`;
}

function featureGraphic(shot, meta, tagline, lang) {
  const dev = DEVICES["android-phone"];
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><style>${FONTS}${SCRIPT_FONTS}
    html,body{margin:0;width:1024px;height:500px;overflow:hidden}
    body{background:${PAPER};font-family:"Instrument Sans",system-ui,sans-serif;color:#1d1c22;position:relative}
    .text{position:absolute;left:64px;top:138px;width:540px}
    .logo{display:flex;align-items:center;gap:18px;font:400 64px/1 "Instrument Serif",Georgia,serif;letter-spacing:-.01em}
    .logo img{width:74px;height:74px;border-radius:17px;box-shadow:0 8px 22px rgba(44,40,92,.18)}
    p{font-size:29px;line-height:1.3;margin:26px 0 0;color:#5e5a66;font-weight:500}
    .phone{position:absolute;right:84px;top:44px;transform:rotate(-4deg)}
  </style></head><body>
  <div class="text"><div class="logo"><img src="${dataUrl(`${root}store/icons/google-play-512.png`)}">Flowplan<span style="color:#f0663a">.</span></div><p>${esc(tagline)}</p></div>
  <div class="phone">${device(dev, meta, shot, 240)}</div></body></html>`;
}

// PNG for the stores: sRGB, no alpha, palette with dithering (a fraction of
// the size of a full-colour PNG; the paper's gradients stay smooth).
async function writePng(buffer, file) {
  const png = await sharp(buffer).removeAlpha().toColourspace("srgb").png({ palette: true, colours: 256, quality: 92, dither: 0.8, effort: 10, compressionLevel: 9 }).toBuffer();
  writeFileSync(file, png);
}

const browser = await chromium.launch(args.chromium ? { executablePath: args.chromium, args: ["--no-sandbox"] } : {});
const page = await browser.newPage({ deviceScaleFactor: 1 });
async function render(html, [width, height], file) {
  await page.setViewportSize({ width, height });
  await page.setContent(html, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  // The header has room for one line of headline (poster()): a longer one
  // (Polish, Russian, Hindi) gets smaller until it fits.
  await page.evaluate(() => {
    const h1 = document.querySelector("header h1");
    if (!h1) return;
    const style = getComputedStyle(h1);
    let size = parseFloat(style.fontSize);
    const ratio = parseFloat(style.lineHeight) / size;
    while (h1.getBoundingClientRect().height > size * ratio * 1.5 && size > 24) {
      size -= 1;
      h1.style.fontSize = `${size}px`;
    }
  });
  await writePng(await page.screenshot({ type: "png" }), file);
}

for (const [short, { appStore: locale, play }] of Object.entries(STORE_LOCALES)) {
  if (!args.locales.split(",").includes(short)) continue;
  if (!existsSync(`${raw}/${short}`)) {
    console.log(`No screenshots for ${short} – run npm run screenshots -- --locales ${short}`);
    continue;
  }
  // Play's images are replaced only when Play's captures are there.
  if (!Object.keys(PLAY_FOLDER).some((key) => existsSync(`${raw}/${short}/${key}`))) {
    console.log(`No Google Play captures for ${short} – its images stay as they are`);
    continue;
  }
  for (const folder of Object.values(PLAY_FOLDER)) {
    const dir = `${root}store/google-play/${play}/images/${folder}`;
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
  }
  const sheet = [];
  for (const [key, size] of Object.entries(OUTPUT)) {
    const dev = DEVICES[key];
    if (dev.platform === "ios") continue;
    const dir = `${raw}/${short}/${key}`;
    if (!existsSync(dir)) continue;
    const row = [];
    let n = 0;
    for (const name of PLAY_SHOTS.filter((shot) => existsSync(`${dir}/${shot}.png`))) {
      const file = `${name}.png`;
      const meta = JSON.parse(readFileSync(`${dir}/${name}.json`, "utf8"));
      const caption = CAPTIONS[dev.width >= 760 && CAPTIONS[`${name}-wide`] ? `${name}-wide` : name]?.[short];
      if (!caption) continue;
      n++;
      const out = `${root}store/google-play/${play}/images/${PLAY_FOLDER[key]}/${n}.png`;
      await render(poster(size[0], size[1], dev, `${dir}/${file}`, meta, caption, htmlLang(short)), size, out);
      row.push(out);
      console.log(out.replace(root, ""));
    }
    if (key === "android-phone" && row.length) sheet.push(row);
  }
  const home = `${raw}/${short}/android-phone/home`;
  if (existsSync(`${home}.png`)) {
    const images = `${root}store/google-play/${play}/images`;
    await render(featureGraphic(`${home}.png`, JSON.parse(readFileSync(`${home}.json`, "utf8")), FEATURE[short], htmlLang(short)), [1024, 500], `${images}/featureGraphic.png`);
    copyFileSync(`${root}store/icons/google-play-512.png`, `${images}/icon.png`);
    console.log(`${images.replace(root, "")}/featureGraphic.png`);
  }
  // Contact sheet for review: one row per device class, all frames side by side.
  if (args.contact && sheet.length) {
    mkdirSync(args.contact, { recursive: true });
    const rowHeight = 760, gap = 28;
    const rows = await Promise.all(
      sheet.map((files) =>
        Promise.all(
          files.map(async (file) => {
            const { data, info } = await sharp(file).resize({ height: rowHeight }).png().toBuffer({ resolveWithObject: true });
            return { input: data, width: info.width };
          }),
        ),
      ),
    );
    const width = Math.max(...rows.map((r) => r.reduce((sum, item) => sum + item.width + gap, gap)));
    const composite = [];
    rows.forEach((r, y) => {
      let x = gap;
      for (const item of r) {
        composite.push({ input: item.input, left: x, top: gap + y * (rowHeight + gap) });
        x += item.width + gap;
      }
    });
    await sharp({ create: { width, height: gap + rows.length * (rowHeight + gap), channels: 3, background: "#d9d6cf" } })
      .composite(composite)
      .png({ compressionLevel: 9 })
      .toFile(`${args.contact}/contact-${locale}.png`);
    console.log(`${args.contact}/contact-${locale}.png`);
  }
}
await browser.close();
