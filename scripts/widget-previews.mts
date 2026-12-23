// The pictures of Android's widget picker (previewImage, Android 8 to 14;
// from Android 15 on the app draws its own, src/native/suite.ts): the shipped
// widgets (src/widgets/android-suite.tsx) with their neutral English sample
// content, their trees drawn as HTML in Chromium at the size they are added
// with. Writes assets/widget-previews/<widget>.webp (3×; plugins/
// with-android-widget-sizes.js puts them into drawable-xxhdpi). Run it again
// after a change to a widget's look.
//   npm run widget-previews
// CHROMIUM=/path/to/chrome uses an installed browser instead of Playwright's own.
process.env.TZ = "UTC";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import sharp from "sharp";
import { withClock } from "../src/i18n";
import { sampleConfig, sampleExtras, sampleResult, suiteView } from "../src/widgets/present";
import { FLOWPLAN_ACCENT, OFFERED_KINDS, SUITE_WIDGETS, type SuiteKind } from "../src/widgets/suite";
import { buildWidgetTree, renderSuite, type Tree } from "../test/android-widget-tree";

const { default: config } = createRequire(import.meta.url)("../app.config") as typeof import("../app.config");
const root = new URL("..", import.meta.url).pathname;
const SCALE = 3;
const today = "2026-11-20";
const now = Date.parse(`${today}T09:41:00Z`);

type Props = Record<string, any>;
const px = (value: number) => `${value}px`;
const box = (sides: Record<string, number>) => ["top", "right", "bottom", "left"].map((side) => px(sides[side] ?? 0)).join(" ");
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

// One view of the tree as Android lays it out: a LinearLayout is a flex box,
// its gravity the alignment, a weight the share of the free space.
function html(tree: Tree, parent: "HORIZONTAL" | "VERTICAL"): string {
  const p = tree.props as Props;
  const css: Record<string, string> = {};
  for (const side of ["width", "height"] as const) {
    if (typeof p[side] === "number") css[side] = px(p[side]);
    else if (p[side] === "match_parent") css[side] = "100%";
  }
  if (p.weight) css.flex = `${p.weight} 1 0`;
  else if (typeof p[parent === "HORIZONTAL" ? "width" : "height"] === "number") css["flex-shrink"] = "0";
  if (p.margin) css.margin = box(p.margin);
  if (p.padding) css.padding = box(p.padding);
  if (p.backgroundColor) css.background = p.backgroundColor;
  if (p.borderRadius) css["border-radius"] = ["topLeft", "topRight", "bottomRight", "bottomLeft"].map((corner) => px(p.borderRadius[corner] ?? 0)).join(" ");
  let inner = "";
  if (tree.type === "SvgWidget") inner = p.svgString;
  else if (tree.type === "TextWidget") {
    Object.assign(css, { "font-size": px(p.fontSize), "font-weight": String(p.fontWeight ?? 400), color: p.color });
    Object.assign(css, p.maxLines === 1 ? { "white-space": "nowrap", "text-overflow": "ellipsis" } : { display: "-webkit-box", "-webkit-box-orient": "vertical", "-webkit-line-clamp": String(p.maxLines ?? 99) });
    css.overflow = "hidden";
    // Android cuts a text off, it does not squeeze it.
    if (parent === "VERTICAL") css["flex-shrink"] = "0";
    inner = escape(p.text);
  } else {
    const row = p.orientation === "HORIZONTAL";
    const x = (p.gravity & 7) === 1 ? "center" : (p.gravity & 7) === 5 ? "flex-end" : "flex-start";
    const y = (p.gravity & 112) === 16 ? "center" : (p.gravity & 112) === 80 ? "flex-end" : "flex-start";
    Object.assign(css, { display: "flex", "flex-direction": row ? "row" : "column", "justify-content": row ? x : y, "align-items": row ? y : x });
    inner = (tree.children ?? []).map((child) => html(child, row ? "HORIZONTAL" : "VERTICAL")).join("");
  }
  return `<div style="${escape(Object.entries(css).filter(([, value]) => value).map(([name, value]) => `${name}:${value}`).join(";"))}">${inner}</div>`;
}

// The size it is added with, from its cells (app.config.ts).
const [, { widgets }] = (config.plugins ?? []).find((plugin) => Array.isArray(plugin) && plugin[0] === "react-native-android-widget") as [string, { widgets: { name: string; targetCellWidth: number; targetCellHeight: number }[] }];
const sizeOf = (name: string) => {
  const widget = widgets.find((entry) => entry.name === name)!;
  return { width: widget.targetCellWidth > 2 ? 340 : 180, height: widget.targetCellHeight === 1 ? 110 : 196 };
};

// The samples, with what would read badly in a picture put right.
type Answer = ReturnType<typeof sampleResult>;
type Item = Record<string, unknown>;
function sample(kind: SuiteKind): { answer: Answer; extras: Record<string, Answer> } {
  const answer = structuredClone(sampleResult(kind, "en", today, now));
  const extras = structuredClone(sampleExtras(kind, "en", today, now));
  const dataOf = (result: Answer) => (result as unknown as { data: Item }).data;
  // English digits; "2 workspaces", not "1 workspaces".
  if (kind === "metric") dataOf(answer).formatted = "€48,200";
  if (kind === "cockpit") (dataOf(answer).quota as Item).nearlyFull = 2;
  // Two narrow columns: no room for "Overdue" and an appointment's end.
  if (kind === "myday") {
    for (const item of dataOf(extras.tasks).items as Item[]) item.due = today;
    for (const item of dataOf(answer).items as Item[]) delete item.end;
  }
  return { answer, extras };
}

const out = `${root}assets/widget-previews`;
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
// The repository's own font, so that the pictures are the same everywhere.
const font = readFileSync(`${root}scripts/fonts/instrument-sans-latin-standard-normal.woff2`).toString("base64");
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const page = await browser.newPage({ deviceScaleFactor: SCALE });
for (const kind of OFFERED_KINDS) {
  const name = SUITE_WIDGETS[kind];
  const size = sizeOf(name);
  const { answer, extras } = sample(kind);
  const view = withClock(true, () => suiteView(kind, sampleConfig(kind), answer, { locale: "en", today, signedIn: true, now, extras }));
  const tree = buildWidgetTree(renderSuite(view, size, 0, { ...FLOWPLAN_ACCENT }).light);
  await page.setViewportSize(size);
  await page.setContent(`<style>
    @font-face { font-family: Preview; font-weight: 400 700; src: url(data:font/woff2;base64,${font}) format("woff2") }
    html, body { margin: 0; height: 100%; background: transparent; font: 14px/1.2 Preview, sans-serif }
    div { box-sizing: border-box; min-width: 0; min-height: 0; max-width: 100% }
    svg { display: block; width: 100%; height: 100% }
  </style>${html(tree, "VERTICAL")}`);
  await page.evaluate(() => document.fonts.ready);
  const png = await page.screenshot({ omitBackground: true });
  await sharp(png).webp({ quality: 90, alphaQuality: 100, effort: 6 }).toFile(`${out}/${name}.webp`);
}
await browser.close();
console.log(`${OFFERED_KINDS.length} pictures in assets/widget-previews`);
