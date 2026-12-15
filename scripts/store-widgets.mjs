// The home screen with Flowplan's widgets for the store material
// (scripts/store-captures.mjs, scripts/preview-video.mjs), from the real
// renders of the widget screenshot CI: tools/widget-snapshots on the branch
// ci/widget-screenshots draws the shipped SwiftUI views
// (plugins/widget-suite/ios) with German sample content in a simulator and
// puts the PNGs on the branch widget-screenshots. They are fetched once
// into store/.cache/widgets/ and only cut out of their margin here – the
// wallpaper, the status bar and the dock around them are drawn.
import sharp from "sharp";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dataUrl, homeIndicator, statusBar } from "./frame.mjs";

const root = new URL("..", import.meta.url).pathname;
// The widget renders: pull request #13 (widgets: cockpit, chat, next call,
// on this day, progress), commit e3e167e.
export const WIDGET_RENDERS = "https://raw.githubusercontent.com/yannicschuller/flowplan-app/widget-screenshots/13/e3e167e561014f2e42e3e6bf943847d62e641213";
const WIDGET_FILES = [
  "calendar--medium-light-instance", "call--medium-light", "tasks--large-light", "progress--small-light", "time--small-light",
  "tasks--xl-light", "cockpit--medium-light", "chat--medium-light-instance", "journal--small-light", "deadline--small-light", "capture--small-light", "calendar--small-light",
];
// Each render is the widget at iPhone 15 Pro size, 3×, on a 14 pt grey margin.
const MARGIN = 42;

export async function widgets() {
  const dir = `${root}store/.cache/widgets`;
  mkdirSync(dir, { recursive: true });
  for (const name of WIDGET_FILES) {
    const file = `${dir}/${name}.png`;
    if (existsSync(file)) continue;
    const response = await fetch(`${WIDGET_RENDERS}/${name}.png`);
    if (!response.ok) throw new Error(`${name}.png: ${response.status} – is the widget screenshot branch still there?`);
    writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  }
  // Cut each widget out of its margin (8-bit sRGB PNG, as data URL).
  const cut = {};
  for (const name of WIDGET_FILES) {
    const image = sharp(`${dir}/${name}.png`);
    const { width, height } = await image.metadata();
    const png = await image.extract({ left: MARGIN, top: MARGIN, width: width - 2 * MARGIN, height: height - 2 * MARGIN }).toColourspace("srgb").png().toBuffer();
    cut[name] = { url: `data:image/png;base64,${png.toString("base64")}`, ratio: (width - 2 * MARGIN) / (height - 2 * MARGIN) };
  }
  return cut;
}

// A home screen: Flowplan's widgets on a calm wallpaper in the brand's
// colours, the app icon in the dock. Points; rendered at the device scale.
export function homeScreen(device, w, lang) {
  const tablet = device.tablet;
  const s = (v) => `${v}px`;
  // iOS widget corners: about 22 pt on iPhone, 24 on iPad.
  const radius = tablet ? 24 : 23;
  const widget = (name, x, y, width) => {
    const { url, ratio } = w[name];
    return `<div class="w" style="left:${s(x)};top:${s(y)};width:${s(width)};height:${s(width / ratio)};border-radius:${s(radius)}"><img src="${url}"></div>`;
  };
  const icon = dataUrl(`${root}store/icons/app-store-1024.png`);
  let body;
  if (!tablet) {
    // 6.9" iPhone: 440 × 956 pt. Widget sizes of the iPhone 16/17 Pro Max.
    // The widgets fill the page; no dock (it would hide the small ones).
    const side = 26, full = 440 - 2 * side, small = 170, gap = 22;
    let y = 76;
    body = widget("calendar--medium-light-instance", side, y, full);
    y += full / w["calendar--medium-light-instance"].ratio + gap;
    body += widget("tasks--large-light", side, y, full);
    y += full / w["tasks--large-light"].ratio + gap;
    body += widget("progress--small-light", side, y, small) + widget("time--small-light", 440 - side - small, y, small);
  } else {
    // 13" iPad: 1032 × 1376 pt.
    const side = 60, gap = 28, full = 1032 - 2 * side, half = (full - gap) / 2, small = (full - 3 * gap) / 4;
    let y = 72;
    body = widget("calendar--medium-light-instance", side, y, half) + widget("call--medium-light", side + half + gap, y, half);
    y += half / w["call--medium-light"].ratio + gap;
    body += widget("tasks--xl-light", side, y, full);
    y += full / w["tasks--xl-light"].ratio + gap;
    body += widget("cockpit--medium-light", side, y, half) + widget("chat--medium-light-instance", side + half + gap, y, half);
    y += half / w["chat--medium-light-instance"].ratio + gap;
    body += ["progress--small-light", "time--small-light", "deadline--small-light", "journal--small-light"].map((name, i) => widget(name, side + i * (small + gap), y, small)).join("");
  }
  const dockWidth = tablet ? 120 : 110;
  const bar = statusBar(device, "rgb(40,36,110)", 1).replace("background:rgb(40,36,110)", "background:transparent");
  const indicator = homeIndicator(device, "rgb(40,36,110)", 1).replace("background:rgb(40,36,110)", "background:transparent");
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><style>
    html,body{margin:0;width:${device.width}px;height:${device.height}px;overflow:hidden}
    body{position:relative;background:
      radial-gradient(ellipse 70% 45% at 85% 8%,rgba(240,160,122,.55),rgba(240,160,122,0) 70%),
      radial-gradient(ellipse 80% 50% at 0% 60%,rgba(106,63,224,.75),rgba(106,63,224,0) 72%),
      radial-gradient(ellipse 90% 55% at 70% 100%,rgba(65,70,230,.9),rgba(65,70,230,0) 75%),
      linear-gradient(170deg,#2f2a86 0%,#3a2f9e 45%,#231f63 100%);font-family:-apple-system,system-ui,sans-serif}
    .w{position:absolute;overflow:hidden;box-shadow:0 10px 30px rgba(15,10,60,.28),0 2px 6px rgba(15,10,60,.18)}
    .w img{display:block;width:100%;height:100%}
    .dock{position:absolute;left:50%;bottom:${tablet ? 30 : 24}px;transform:translateX(-50%);padding:${tablet ? 16 : 14}px;border-radius:${tablet ? 34 : 32}px;background:rgba(255,255,255,.22);backdrop-filter:blur(20px);box-shadow:inset 0 0 0 1px rgba(255,255,255,.25)}
    .dock img{display:block;width:${dockWidth - (tablet ? 32 : 28)}px;height:${dockWidth - (tablet ? 32 : 28)}px;border-radius:${tablet ? 20 : 19}px}
    .dots{position:absolute;left:50%;bottom:${tablet ? 150 : 44}px;transform:translateX(-50%);display:flex;gap:9px}
    .dots i{width:7px;height:7px;border-radius:50%;background:rgba(255,255,255,.45)}.dots i:first-child{background:#fff}
  </style></head><body>${bar}${body}<div class="dots"><i></i><i></i></div>${tablet ? `<div class="dock"><img src="${icon}" alt=""></div>` : ""}${indicator}</body></html>`;
}

