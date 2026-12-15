// The App Store preview video (and a GIF for the README and the website),
// in the style of the store screenshots (tools/store-editor): for each scene
// a short card with the screenshot's headline on Flowplan's paper, then the
// real screen in motion, in the order of the screenshots – the start page;
// My tasks, a task typed with its date and "!1h" reminder; the kick-off
// document while Mara writes in it live; the home screen with the widgets
// (the real renders of the widget screenshot CI, German only – the other
// languages show the inbox instead, as the screenshots do); the projects
// board; the whiteboard – joined by cross-fades, ending on the app icon.
// 886×1920 (the App Store's size for 6.9" and 6.5" iPhones), 30 fps, H.264
// with a silent AAC track, 15–30 s.
//
//   npm run preview                         (German, English, French, Chinese)
//   npm run preview -- --locales fr
//
// Like scripts/screenshots.mjs it starts a Flowplan development server per
// language (--flowplan ../flowplan, --port 3151). Needs ffmpeg. Writes
// store/app-store/preview/<de-DE|en-US|fr-FR|zh-Hans>/flowplan-preview-iphone.mp4
// (also usable as Google Play's promo video on YouTube) and
// store/preview/flowplan-<de|en|fr|zh>.gif; --stills <folder> also saves a few
// frames of each video for review.
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { homeIndicator, statusBar } from "./frame.mjs";
import { BRAND, BRAND_FONTS, PAPER, STORE_LOCALES, deckCopy, deckSlides, htmlLang } from "./store-style.mjs";
import { acceptLanguage, hideOnLoad, LOCALE_TAGS, othersAtWork, recent, seedChat, sessionsFor, typeQuickTask, userAgent, withFlowplan } from "./store-flowplan.mjs";
import { homeScreen, widgets } from "./store-widgets.mjs";

const { values: args } = parseArgs({
  options: {
    locales: { type: "string", default: "de,en,fr,zh" },
    flowplan: { type: "string", default: "../flowplan" },
    port: { type: "string", default: "3151" },
    chromium: { type: "string", default: process.env.CHROMIUM_PATH || "" },
    stills: { type: "string", default: "" },
  },
});
const root = new URL("..", import.meta.url).pathname;
const flowplan = resolve(root, args.flowplan);

// 886×1920 at scale 2: 443×960 points, status bar 62, home indicator 34.
const device = { width: 443, height: 960, scale: 2, top: 62, bottom: 34, platform: "ios" };
const SIZE = [886, 1920];
const FPS = 30;
const CARD = 1.1; // seconds a headline card is shown
const FADE = 0.4; // cross-fade between clips
const esc = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const ffmpeg = (...options) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...options]);

// ---- Cards ----

const cardStyle = `${BRAND_FONTS}
  html,body{margin:0;width:${SIZE[0]}px;height:${SIZE[1]}px;overflow:hidden}
  body{background:${PAPER};color:${BRAND.ink};display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:"Inter Tight","PingFang SC","Noto Sans CJK SC",sans-serif;padding-bottom:120px;box-sizing:border-box;text-align:center}
  .label{font-size:26px;font-weight:650;letter-spacing:.14em;color:${BRAND.accent};margin:0 0 28px}
  h1{margin:0 56px;font-weight:750;font-size:96px;line-height:1;letter-spacing:-.02em;text-wrap:balance}
  h1 em{font-family:"Instrument Serif",Georgia,serif;font-style:italic;font-weight:400;font-size:1.1em;letter-spacing:-.01em;color:${BRAND.accent}}
  :lang(zh-Hans) h1{line-height:1.2}:lang(zh-Hans) h1 em{font-family:inherit;font-style:normal;font-weight:inherit;font-size:1em}
  p{font-weight:500;color:${BRAND.muted};text-wrap:balance;line-height:1.3}`;

// The headline card of a screenshot of the deck (its label and headline).
function card(slide, short) {
  const { label, headline } = deckCopy(slide, short);
  return `<!doctype html><html lang="${htmlLang(short)}"><head><meta charset="utf-8"><style>${cardStyle}</style></head><body><div class="label">${label}</div><h1>${headline}</h1></body></html>`;
}

function endCard(slide, short, icon) {
  const { headline } = deckCopy(slide, short);
  return `<!doctype html><html lang="${htmlLang(short)}"><head><meta charset="utf-8"><style>${cardStyle}
    img{width:200px;height:200px;border-radius:46px;box-shadow:0 18px 50px rgba(44,40,92,.2);margin-bottom:56px}
    h1{font-size:84px}
    p{margin:40px 90px 0;font-size:34px}
  </style></head><body><img src="${icon}"><h1>${headline}</h1><p>${TAGLINE[short]}</p></body></html>`;
}
const TAGLINE = {
  de: "Für iPhone und iPad – mit app.flowplan.org oder deinem eigenen Server.",
  en: "For iPhone and iPad – with app.flowplan.org or your own server.",
  fr: "Pour iPhone et iPad – avec app.flowplan.org ou votre propre serveur.",
  zh: "适用于 iPhone 和 iPad——使用 app.flowplan.org 或你自己的服务器。",
};

// ---- Recording ----

// Every frame Chromium paints, with its time; then a clip of exactly
// `seconds` at 30 fps – over web pages with the status bar and home
// indicator the app paints.
async function record(page, work, name, seconds, act, overlay) {
  const dir = `${work}/${name}`;
  mkdirSync(dir, { recursive: true });
  const frames = [];
  const cdp = await page.context().newCDPSession(page);
  cdp.on("Page.screencastFrame", async ({ data, metadata, sessionId }) => {
    const file = `${dir}/${String(frames.length).padStart(5, "0")}.jpg`;
    writeFileSync(file, Buffer.from(data, "base64"));
    frames.push({ file, time: metadata.timestamp });
    await cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 95, maxWidth: SIZE[0], maxHeight: SIZE[1], everyNthFrame: 1 });
  const started = Date.now();
  // A first frame even when nothing moves yet.
  await page.evaluate(() => (document.body.style.outline = "0 solid transparent"));
  await act();
  const rest = seconds * 1000 - (Date.now() - started);
  if (rest > 0) await page.waitForTimeout(rest);
  await cdp.send("Page.stopScreencast");
  await page.waitForTimeout(100);
  if (!frames.length) throw new Error(`No frames for ${name}`);
  let list = "";
  frames.forEach((frame, i) => {
    const next = i + 1 < frames.length ? frames[i + 1].time : frames[0].time + seconds + 1;
    list += `file '${frame.file}'\nduration ${Math.max(0.001, next - frame.time).toFixed(4)}\n`;
  });
  list += `file '${frames.at(-1).file}'\n`;
  writeFileSync(`${dir}.txt`, list);
  const clip = `${work}/${name}.mp4`;
  const filter = overlay
    ? `[0:v]scale=${SIZE[0]}:${SIZE[1] - (device.top + device.bottom) * 2},pad=${SIZE[0]}:${SIZE[1]}:0:${device.top * 2}:color=0xfcfbf8,fps=${FPS}[p];[p][1:v]overlay=0:0,format=yuv420p[v]`
    : `[0:v]scale=${SIZE[0]}:${SIZE[1]},fps=${FPS},format=yuv420p[v]`;
  ffmpeg("-f", "concat", "-safe", "0", "-i", `${dir}.txt`, ...(overlay ? ["-i", overlay] : []), "-filter_complex", filter, "-map", "[v]", "-t", String(seconds), "-r", String(FPS), "-c:v", "libx264", "-preset", "medium", "-crf", "14", clip);
  rmSync(dir, { recursive: true, force: true });
  return { file: clip, seconds };
}

async function still(browser, work, name, html, seconds) {
  const page = await browser.newPage({ viewport: { width: SIZE[0], height: SIZE[1] }, deviceScaleFactor: 1 });
  await page.setContent(html, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${work}/${name}.png` });
  await page.close();
  const clip = `${work}/${name}.mp4`;
  ffmpeg("-loop", "1", "-i", `${work}/${name}.png`, "-t", String(seconds), "-r", String(FPS), "-vf", "format=yuv420p", "-c:v", "libx264", "-preset", "medium", "-crf", "14", clip);
  return { file: clip, seconds };
}

// A soft circle where the screen is touched.
async function touch(page, x, y) {
  await page.evaluate(
    ([x, y]) => {
      const dot = document.createElement("div");
      dot.style.cssText = `position:fixed;left:${x - 22}px;top:${y - 22}px;width:44px;height:44px;border-radius:50%;background:rgba(29,28,34,.18);box-shadow:0 0 0 2px rgba(255,255,255,.6);z-index:99999;pointer-events:none;transition:opacity .45s,transform .45s;transform:scale(.7)`;
      document.body.append(dot);
      requestAnimationFrame(() => (dot.style.transform = "scale(1)"));
      setTimeout(() => (dot.style.opacity = "0"), 380);
      setTimeout(() => dot.remove(), 900);
    },
    [x, y],
  );
}

// Smooth scrolling of the page, or (selector "board") of the widest scroller.
const smooth = (page, selector, by) =>
  page.evaluate(
    ([selector, by]) => {
      const el =
        selector === "board"
          ? [...document.querySelectorAll("*")].filter((e) => e.scrollWidth - e.clientWidth > 80 && /auto|scroll/.test(getComputedStyle(e).overflowX)).sort((a, b) => b.scrollWidth - a.scrollWidth)[0]
          : [...document.querySelectorAll("*")].filter((e) => e.scrollHeight - e.clientHeight > 80 && /auto|scroll/.test(getComputedStyle(e).overflowY)).sort((a, b) => b.clientHeight - a.clientHeight)[0];
      el?.scrollBy({ ...by, behavior: "smooth" });
    },
    [selector, by],
  );

async function scenes(browser, locale, { base, state, ids, dataDir }, work) {
  const context = (full) =>
    browser.newContext({
      viewport: full ? { width: device.width, height: device.height } : { width: device.width, height: device.height - device.top - device.bottom },
      deviceScaleFactor: device.scale,
      isMobile: !full,
      hasTouch: true,
      locale: LOCALE_TAGS[locale],
      timezoneId: "Europe/Berlin",
      extraHTTPHeaders: { "Accept-Language": acceptLanguage(locale) },
      userAgent: userAgent(device),
      storageState: state,
    });
  // The status bar and home indicator over web pages.
  const chrome = await browser.newPage({ viewport: { width: SIZE[0], height: SIZE[1] } });
  await chrome.setContent(`<html><body style="margin:0;width:${SIZE[0]}px;height:${SIZE[1]}px;background:transparent;position:relative">
    ${statusBar(device, "rgb(252, 251, 248)", 2)}
    <div style="position:absolute;left:0;right:0;bottom:0;height:${device.bottom * 2}px">${homeIndicator(device, "rgb(252, 251, 248)", 2)}</div></body></html>`);
  await chrome.screenshot({ path: `${work}/chrome.png`, omitBackground: true });
  await chrome.close();

  const web = async (name, hash, seconds, act) => {
    const ctx = await context(false);
    const page = await ctx.newPage();
    await hideOnLoad(page);
    await page.goto(`${base}/${hash}`);
    await page.waitForTimeout(4500);
    await page.evaluate(() => {
      document.activeElement?.blur?.();
      for (const el of document.querySelectorAll("*")) if (el.scrollTop > 0) el.scrollTop = 0;
    });
    await page.waitForTimeout(300);
    const clip = await record(page, work, name, seconds, () => act(page), `${work}/chrome.png`);
    await ctx.close();
    return clip;
  };
  const native = async (name, html, seconds, act) => {
    const ctx = await context(true);
    const page = await ctx.newPage();
    await page.setContent(html, { waitUntil: "load" });
    await page.waitForTimeout(300);
    const clip = await record(page, work, name, seconds, () => act(page), null);
    await ctx.close();
    return clip;
  };
  const clips = [];
  // The deck's slides, by the name at the end of their id (iphone-01-home …).
  const slides = Object.fromEntries(deckSlides("iphone").map((slide) => [slide.id.replace(/^iphone-\d+-/, ""), slide]));
  const scene = async (name, make) => {
    clips.push(await still(browser, work, `${name}-card`, card(slides[name], locale), CARD));
    clips.push(await make());
    console.log(`${locale} ${name}`);
  };
  // The others at work: Mara and Jonas in the kick-off document, Aylin's
  // comment, a call in the channel (scripts/store-flowplan.mjs).
  const sessions = sessionsFor(dataDir, ids, state);
  const channelId = await seedChat(browser, base, ids, sessions, locale);
  const others = await othersAtWork(browser, base, ids, sessions, locale, channelId);
  try {
    recent(dataDir, ids);
    await scene("home", () =>
      web("01-home", "", 3.0, async (page) => {
        await page.waitForTimeout(700);
        await smooth(page, "page", { top: 330 });
        await page.waitForTimeout(1200);
        await smooth(page, "page", { top: -330 });
      }),
    );
    await scene("tasks", () =>
      web("02-tasks", "#tasks", 5.0, async (page) => {
        // A task with its date and reminder, typed: the chips appear below the field.
        await typeQuickTask(page, locale, 25);
      }),
    );
    await scene("together", () =>
      web("03-together", `#page=${ids.kickoff}`, 3.6, async () => {
        // Mara writes on, live.
        await others.mara.keyboard.type(TYPING_ON[locale], { delay: 60 });
      }),
    );
    if (locale === "de") {
      const w = await widgets();
      await scene("glance", () =>
        native("04-widgets", homeScreen(device, w, "de"), 3.0, async (page) => {
          // A slow push in towards the widgets.
          await page.evaluate(() => {
            document.body.style.transition = "transform 3s cubic-bezier(.2,.8,.2,1)";
            document.body.style.transformOrigin = "50% 40%";
            requestAnimationFrame(() => (document.body.style.transform = "scale(1.06)"));
          });
        }),
      );
    } else {
      // No widget renders in this language: the inbox, as in the screenshots.
      await scene("glance", () => web("04-inbox", "#inbox", 2.6, (page) => page.waitForTimeout(400)));
    }
    await scene("board", () =>
      web("05-board", `#page=${ids.projects}`, 3.2, async (page) => {
        const tab = page.getByRole("button", { name: "Board", exact: true }).first();
        const box = await tab.boundingBox();
        await touch(page, box.x + box.width / 2, box.y + box.height / 2);
        await tab.click();
        await page.waitForTimeout(1200);
        await smooth(page, "board", { left: 190 });
      }),
    );
    await scene("whiteboard", () =>
      web("06-whiteboard", `#page=${ids.whiteboard}`, 3.0, async (page) => {
        await page.waitForTimeout(500);
        // A slow zoom towards the notes.
        for (let i = 0; i < 18; i++) {
          await page.evaluate(() => {
            const el = document.querySelector("svg.wb-canvas");
            const r = el.getBoundingClientRect();
            el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -3, ctrlKey: true, clientX: r.left + r.width * 0.22, clientY: r.top + r.height * 0.45 }));
          });
          await page.waitForTimeout(40);
        }
      }),
    );
  } finally {
    await others.stop();
  }
  const icon = `data:image/png;base64,${readFileSync(`${root}store/icons/app-store-1024.png`).toString("base64")}`;
  clips.push(await still(browser, work, "end", endCard(slides.servers, locale, icon), 2.0));
  return clips;
}
// What Mara types on while the document is recorded.
const TYPING_ON = { de: " Und schnell.", en: " And fast.", fr: " Et rapide.", zh: "还要快。" };

// Cross-fades all clips into one video with a silent sound track (the App
// Store wants one).
function join(clips, out) {
  let filter = "";
  let last = "[0:v]";
  let offset = 0;
  clips.slice(1).forEach((clip, i) => {
    offset += clips[i].seconds - FADE;
    filter += `${last}[${i + 1}:v]xfade=transition=fade:duration=${FADE}:offset=${offset.toFixed(3)}[x${i}];`;
    last = `[x${i}]`;
  });
  const total = clips.reduce((sum, clip) => sum + clip.seconds, 0) - FADE * (clips.length - 1);
  filter += `${last}format=yuv420p[v]`;
  ffmpeg(
    ...clips.flatMap((clip) => ["-i", clip.file]),
    "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
    "-filter_complex", filter,
    "-map", "[v]", "-map", `${clips.length}:a`, "-t", total.toFixed(3),
    "-c:v", "libx264", "-profile:v", "high", "-level", "4.0", "-preset", "slow", "-crf", "20", "-r", String(FPS), "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart",
    out,
  );
  return total;
}

// Fake camera and microphone: the made-up people join a call, cameras off.
const media = ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"];
const browser = await chromium.launch(args.chromium ? { executablePath: args.chromium, args: ["--no-sandbox", ...media] } : { args: media });
for (const locale of args.locales.split(",")) {
  const work = `${root}store/.cache/video-${locale}`;
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const options = { flowplan, port: args.port, distDir: ".next/store-preview", locale, browser };
  const clips = await withFlowplan(options, (server) => scenes(browser, locale, server, work));
  const out = `${root}store/app-store/preview/${STORE_LOCALES[locale].appStore}`;
  mkdirSync(out, { recursive: true });
  mkdirSync(`${root}store/preview`, { recursive: true });
  const mp4 = `${out}/flowplan-preview-iphone.mp4`;
  const seconds = join(clips, mp4);
  if (seconds < 15 || seconds > 30) console.warn(`The preview is ${seconds.toFixed(1)} s long; the App Store wants 15–30 s.`);
  const gif = `${root}store/preview/flowplan-${locale}.gif`;
  ffmpeg("-i", mp4, "-vf", "fps=10,scale=320:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle", gif);
  if (args.stills) {
    mkdirSync(args.stills, { recursive: true });
    for (const at of [0.6, 6, 10, 18]) ffmpeg("-ss", String(at), "-i", mp4, "-frames:v", "1", `${args.stills}/preview-${STORE_LOCALES[locale].appStore}-${String(at).replace(".", "_")}s.png`);
  }
  rmSync(work, { recursive: true, force: true });
  console.log(`${mp4.replace(root, "")} (${seconds.toFixed(1)} s)\n${gif.replace(root, "")}`);
}
await browser.close();
