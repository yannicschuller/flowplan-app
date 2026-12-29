import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// The store listings (store/README.md): the limits App Store Connect and
// Play Console enforce, and screenshots in the sizes and format fastlane
// uploads (scripts/store-images.mjs).
const STORE = join(__dirname, "..", "store");
// fastlane's folder names: Simplified Chinese is zh-Hans in the App Store
// (deliver) and zh-CN on Google Play (supply); Polish, European Portuguese
// and Russian are pl, pt-PT and ru in the App Store, pl-PL, pt-PT and ru-RU
// on Google Play; the one neutral Spanish is es-ES in both (one folder per
// language, as flowplan-translate maps them); Hindi is hi in the App Store
// (Apple's code for it) and hi-IN on Google Play; Traditional Chinese
// (Taiwan) is zh-Hant in the App Store and zh-TW on Google Play; Brazilian
// Portuguese is pt-BR in both.
const APP_STORE = ["de-DE", "en-US", "es-ES", "fr-FR", "hi", "pl", "pt-PT", "pt-BR", "ru", "zh-Hans", "zh-Hant"];
const PLAY = ["de-DE", "en-US", "es-ES", "fr-FR", "hi-IN", "pl-PL", "pt-PT", "pt-BR", "ru-RU", "zh-CN", "zh-TW"];
// Listings that have their texts but no pictures of their own yet: until
// npm run screenshots / store:captures / store:export make them, both stores
// show the primary language's (en-US) screenshots for them (store/README.md
// → Screenshots). Traditional Chinese and Brazilian Portuguese have none of
// their own yet.
const TEXT_ONLY = new Set<string>(["zh-Hant", "zh-TW", "pt-BR"]);
// App Store languages without a preview video of their own yet (npm run
// preview): App Store Connect shows none for them (store/README.md →
// Preview video).
const NO_PREVIEW = new Set(["es-ES", "hi", "pl", "pt-PT", "ru"]);
const SHOTS = APP_STORE.filter((locale) => !TEXT_ONLY.has(locale));
const PLAY_SHOTS = PLAY.filter((locale) => !TEXT_ONLY.has(locale));
const read = (...path: string[]) => readFileSync(join(STORE, ...path), "utf8").trim();
const bytes = (text: string) => Buffer.byteLength(text, "utf8");
// Characters as App Store Connect and Play Console count them (code points).
const chars = (text: string) => [...text].length;
// Apple rejects other apps' names in the metadata (guideline 2.3.7).
const COMPETITORS = /\b(notion|evernote|obsidian|onenote|trello|asana|confluence|miro|todoist|coda)\b/i;

// Width, height, colour type and whether a PNG has transparency.
function png(file: string) {
  const data = readFileSync(file);
  assert.equal(data.toString("latin1", 1, 4), "PNG", `${file} is not a PNG`);
  let alpha = false;
  for (let at = 8; at < data.length; ) {
    const length = data.readUInt32BE(at);
    const type = data.toString("latin1", at + 4, at + 8);
    if (type === "tRNS") alpha = true;
    if (type === "IDAT") break;
    at += length + 12;
  }
  const colourType = data[25];
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20), depth: data[24], alpha: alpha || colourType === 4 || colourType === 6 };
}

test("the store folders are the languages fastlane knows, the same in both stores", () => {
  const folders = (store: string) => readdirSync(join(STORE, store)).filter((f) => /^[a-z]{2}(-[A-Za-z]+)?$/.test(f)).sort();
  assert.deepEqual(folders("app-store"), [...APP_STORE].sort());
  assert.deepEqual(folders("google-play"), [...PLAY].sort());
});

test("App Store texts of every language stay within App Store Connect's limits", () => {
  const files = ["name", "subtitle", "keywords", "promotional_text", "description", "release_notes", "support_url", "marketing_url", "privacy_url"];
  for (const locale of APP_STORE) {
    for (const file of files) assert.ok(read("app-store", locale, `${file}.txt`), `${locale}/${file}.txt is empty`);
    const at = (file: string) => read("app-store", locale, `${file}.txt`);
    assert.ok(chars(at("name")) <= 30, `${locale} name: ${chars(at("name"))} > 30`);
    assert.ok(chars(at("subtitle")) <= 30, `${locale} subtitle: ${chars(at("subtitle"))} > 30`);
    // Bytes, not characters: the stricter reading of Apple's 100 – a
    // Chinese character is 3 bytes in UTF-8.
    assert.ok(bytes(at("keywords")) <= 100, `${locale} keywords: ${bytes(at("keywords"))} bytes > 100`);
    const keywords = at("keywords").split(",");
    assert.ok(keywords.every((word) => word && word === word.trim()), `${locale} keywords: no empty entries, no spaces around commas`);
    assert.equal(new Set(keywords).size, keywords.length, `${locale} keywords repeat`);
    assert.ok(chars(at("promotional_text")) <= 170, `${locale} promotional text: ${chars(at("promotional_text"))} > 170`);
    assert.ok(chars(at("description")) <= 4000, `${locale} description: ${chars(at("description"))} > 4000`);
    assert.ok(chars(at("release_notes")) <= 4000, `${locale} release notes: ${chars(at("release_notes"))} > 4000`);
    // The App Store shows these on iPhone and iPad: changes only Android
    // gets belong in the GitHub release / Play changelogs, not here.
    assert.doesNotMatch(at("release_notes"), /android/i, `${locale} release notes mention Android`);
    for (const file of ["support_url", "marketing_url", "privacy_url"]) assert.match(at(file), /^https:\/\/\S+$/, `${locale}/${file}.txt`);
    for (const file of ["name", "subtitle", "keywords", "promotional_text", "description", "release_notes"])
      assert.doesNotMatch(at(file), COMPETITORS, `${locale}/${file}.txt names another app`);
  }
});

test("the privacy text App Store Connect asks for with an Apple TV version is there in every language", () => {
  for (const locale of APP_STORE) {
    const text = read("app-store", locale, "apple_tv_privacy_policy.txt");
    assert.ok(chars(text) > 400 && chars(text) <= 4000, `${locale}: ${chars(text)} characters`);
    assert.ok(text.endsWith(read("app-store", locale, "privacy_url.txt")), `${locale}: ends with the address of the full policy`);
    assert.doesNotMatch(text, COMPETITORS);
  }
});

test("Google Play texts of every language stay within Play Console's limits", () => {
  const changelogs = (locale: string) => readdirSync(join(STORE, "google-play", locale, "changelogs")).sort();
  for (const locale of PLAY) {
    const at = (file: string) => read("google-play", locale, `${file}.txt`);
    assert.ok(at("title") && chars(at("title")) <= 30, `${locale} title`);
    assert.ok(at("short_description") && chars(at("short_description")) <= 80, `${locale} short description: ${chars(at("short_description"))} > 80`);
    assert.ok(at("full_description") && chars(at("full_description")) <= 4000, `${locale} full description`);
    assert.deepEqual(changelogs(locale), changelogs(PLAY[1]), `${locale} has other changelogs than ${PLAY[1]}`);
    for (const file of changelogs(locale))
      assert.ok(chars(read("google-play", locale, "changelogs", file)) <= 500, `${locale} changelog ${file} > 500`);
    for (const file of ["title", "short_description", "full_description"]) assert.doesNotMatch(at(file), COMPETITORS, `${locale}/${file}.txt names another app`);
  }
});

test("App Store screenshots: every device and language, exact sizes, PNG without alpha, at most 10", () => {
  const SIZES: Record<string, [number, number]> = { "iphone-69": [1320, 2868], "iphone-65": [1284, 2778], "ipad-13": [2064, 2752], watch: [416, 496] };
  const frames = (locale: string) => readdirSync(join(STORE, "app-store", "screenshots", locale)).filter((f) => !f.startsWith(".")).sort();
  const reference = frames(APP_STORE[0]);
  for (const locale of APP_STORE.filter((l) => TEXT_ONLY.has(l))) assert.ok(!existsSync(join(STORE, "app-store", "screenshots", locale)), `${locale} has screenshots now: take it out of TEXT_ONLY`);
  for (const locale of SHOTS) {
    const files = frames(locale);
    assert.deepEqual(files, reference, `${locale} has other screenshots than ${APP_STORE[0]}`);
    for (const [device, [width, height]] of Object.entries(SIZES)) {
      const shots = files.filter((f) => f.endsWith(`-${device}.png`));
      assert.ok(shots.length >= 3 && shots.length <= 10, `${locale} ${device}: ${shots.length} screenshots`);
      for (const file of shots) {
        const image = png(join(STORE, "app-store", "screenshots", locale, file));
        assert.deepEqual([image.width, image.height], [width, height], `${locale}/${file} size`);
        assert.equal(image.alpha, false, `${locale}/${file} has an alpha channel`);
        assert.equal(image.depth, 8, `${locale}/${file} bit depth`);
      }
    }
    assert.equal(files.filter((f) => !Object.keys(SIZES).some((d) => f.endsWith(`-${d}.png`))).length, 0, `${locale}: files of no known device`);
  }
});

test("App Store creative asset: one universal 5244×2950 (16:9) per language, PNG without alpha", () => {
  // App Store Connect Help → Creative assets specifications: a universal
  // asset serves the product page header and the search results
  // (tools/store-editor, npm run store:export).
  for (const locale of SHOTS) {
    const dir = join(STORE, "app-store", "creative", locale);
    assert.deepEqual(readdirSync(dir).filter((f) => !f.startsWith(".")).sort(), ["universal.png"], `${locale} creative assets`);
    const image = png(join(dir, "universal.png"));
    assert.deepEqual([image.width, image.height], [5244, 2950], `${locale} universal size`);
    assert.equal(image.alpha, false, `${locale}/universal.png has an alpha channel`);
    assert.equal(image.depth, 8, `${locale}/universal.png bit depth`);
  }
});

// Size and length of an MP4 from its container boxes (moov → mvhd, trak →
// tkhd), without decoding: what fastlane's VideoUtils reads too.
function mp4(file: string) {
  const data = readFileSync(file);
  let width = 0;
  let height = 0;
  let seconds = 0;
  const walk = (from: number, to: number) => {
    for (let at = from; at + 8 <= to; ) {
      let size = data.readUInt32BE(at);
      const type = data.toString("latin1", at + 4, at + 8);
      let header = 8;
      if (size === 1) {
        size = Number(data.readBigUInt64BE(at + 8));
        header = 16;
      } else if (size === 0) size = to - at;
      const body = at + header;
      if (type === "moov" || type === "trak") walk(body, at + size);
      if (type === "mvhd") {
        const v1 = data[body] === 1;
        const scale = data.readUInt32BE(body + (v1 ? 20 : 12));
        const duration = v1 ? Number(data.readBigUInt64BE(body + 24)) : data.readUInt32BE(body + 16);
        seconds = duration / scale;
      }
      if (type === "tkhd") {
        const end = at + size;
        const w = data.readUInt32BE(end - 8) / 65536;
        const h = data.readUInt32BE(end - 4) / 65536;
        if (w && h) [width, height] = [w, h];
      }
      at += size;
    }
  };
  walk(0, data.length);
  return { width, height, seconds };
}

test("App Store preview video: one per language, 886×1920, 15–30 s, uploaded by fastlane ios previews", () => {
  // App Store Connect Help → App preview specifications; the 6.9" iPhone set
  // is previewType IPHONE_67 in the API (fastlane/Fastfile → App preview videos).
  for (const locale of SHOTS.filter((l) => NO_PREVIEW.has(l))) assert.ok(!existsSync(join(STORE, "app-store", "preview", locale)), `${locale} has a preview video now: take it out of NO_PREVIEW`);
  for (const locale of SHOTS.filter((l) => !NO_PREVIEW.has(l))) {
    const file = join(STORE, "app-store", "preview", locale, "flowplan-preview-iphone.mp4");
    assert.ok(existsSync(file), `${locale} has no preview video`);
    const video = mp4(file);
    assert.deepEqual([video.width, video.height], [886, 1920], `${locale} preview size`);
    assert.ok(video.seconds >= 15 && video.seconds <= 30, `${locale} preview is ${video.seconds} s`);
    assert.ok(readFileSync(file).length < 500 * 1024 * 1024, `${locale} preview over 500 MB`);
  }
  const fastfile = readFileSync(join(__dirname, "..", "fastlane", "Fastfile"), "utf8");
  assert.match(fastfile, /PREVIEW_FILE = "flowplan-preview-iphone\.mp4"/);
  assert.match(fastfile, /PREVIEW_TYPE = "IPHONE_67"/);
  assert.match(fastfile, /PREVIEW_FRAME_TIME_CODE = "\d\d:\d\d:\d\d:\d\d"/);
  assert.match(fastfile, /lane :previews do/);
  // The universal creative goes to both placements.
  assert.match(fastfile, /File\.join\(dir, "universal\.png"\)/);
  const workflow = readFileSync(join(__dirname, "..", ".github", "workflows", "ios-setup.yml"), "utf8");
  for (const input of ["creative", "previews"]) {
    assert.match(workflow, new RegExp(`\\n      ${input}:\\n        description:`), `ios-setup.yml has no ${input} input`);
    assert.match(workflow, new RegExp(`${input}:\\$\\{\\{ inputs\\.${input} \\}\\}`), `ios-setup.yml does not pass ${input}`);
    assert.match(fastfile, new RegExp(`flag\\.call\\(:${input}, false\\)`), `fastlane ios setup does not read ${input}`);
  }
});

test("Google Play images: sizes, no alpha, two to eight screenshots per device", () => {
  const SIZES: Record<string, [number, number]> = { phoneScreenshots: [1080, 1920], sevenInchScreenshots: [1200, 1920], tenInchScreenshots: [1600, 2560] };
  for (const locale of PLAY.filter((l) => TEXT_ONLY.has(l))) assert.ok(!existsSync(join(STORE, "google-play", locale, "images")), `${locale} has images now: take it out of TEXT_ONLY`);
  for (const locale of PLAY_SHOTS) {
    const images = join(STORE, "google-play", locale, "images");
    for (const [folder, [width, height]] of Object.entries(SIZES)) {
      const shots = readdirSync(join(images, folder)).filter((f) => f.endsWith(".png"));
      assert.ok(shots.length >= 2 && shots.length <= 8, `${locale} ${folder}: ${shots.length}`);
      for (const file of shots) {
        const image = png(join(images, folder, file));
        assert.deepEqual([image.width, image.height], [width, height], `${locale}/${folder}/${file} size`);
        assert.equal(image.alpha, false, `${locale}/${folder}/${file} has an alpha channel`);
      }
    }
    const feature = png(join(images, "featureGraphic.png"));
    assert.deepEqual([feature.width, feature.height, feature.alpha], [1024, 500, false], `${locale} feature graphic`);
    assert.ok(existsSync(join(images, "icon.png")), `${locale} icon`);
  }
});

// The Apple TV app's listing (store/app-store-tvos, fastlane ios
// tvos_metadata): only what belongs to the tvOS version. Name, subtitle,
// privacy policy, categories and age rating are the app record's, shared
// with iOS.
const TVOS = join(STORE, "app-store-tvos");

test("Apple TV texts of every language stay within App Store Connect's limits, version texts only", () => {
  const folders = readdirSync(TVOS).filter((f) => /^[a-z]{2}(-[A-Za-z]+)?$/.test(f)).sort();
  assert.deepEqual(folders, [...APP_STORE].sort());
  for (const locale of APP_STORE) {
    const at = (file: string) => readFileSync(join(TVOS, locale, `${file}.txt`), "utf8").trim();
    for (const file of ["description", "keywords", "promotional_text", "support_url", "marketing_url"]) assert.ok(at(file), `${locale}/${file}.txt is empty`);
    for (const file of ["name", "subtitle", "privacy_url"]) assert.ok(!existsSync(join(TVOS, locale, `${file}.txt`)), `${locale}/${file}.txt belongs to the app record (store/app-store)`);
    assert.ok(bytes(at("keywords")) <= 100, `${locale} keywords: ${bytes(at("keywords"))} bytes > 100`);
    const keywords = at("keywords").split(",");
    assert.ok(keywords.every((word) => word && word === word.trim()), `${locale} keywords: no empty entries, no spaces around commas`);
    assert.equal(new Set(keywords).size, keywords.length, `${locale} keywords repeat`);
    assert.ok(chars(at("promotional_text")) <= 170, `${locale} promotional text: ${chars(at("promotional_text"))} > 170`);
    assert.ok(chars(at("description")) <= 4000, `${locale} description`);
    for (const file of ["support_url", "marketing_url"]) assert.match(at(file), /^https:\/\/\S+$/, `${locale}/${file}.txt`);
    for (const file of ["keywords", "promotional_text", "description"]) assert.doesNotMatch(at(file), COMPETITORS, `${locale}/${file}.txt names another app`);
  }
  assert.ok(readFileSync(join(TVOS, "review_information", "notes.txt"), "utf8").trim().length <= 4000, "review notes > 4000");
});

test("Apple TV screenshots: 3840×2160, PNG without alpha, the same 1 to 10 in every language", () => {
  const frames = (locale: string) => readdirSync(join(TVOS, "screenshots", locale)).filter((f) => !f.startsWith(".")).sort();
  const reference = frames(APP_STORE[0]);
  assert.ok(reference.length >= 1 && reference.length <= 10, `${reference.length} screenshots`);
  for (const locale of APP_STORE.filter((l) => TEXT_ONLY.has(l))) assert.ok(!existsSync(join(TVOS, "screenshots", locale)), `${locale} has Apple TV screenshots now: take it out of TEXT_ONLY`);
  for (const locale of SHOTS) {
    assert.deepEqual(frames(locale), reference, `${locale} has other Apple TV screenshots than ${APP_STORE[0]}`);
    for (const file of reference) {
      // deliver tells Apple TV from Vision Pro (both 3840×2160) by the path.
      assert.match(file, /^\d\d-[a-z-]+-appletv\.png$/, `${locale}/${file}`);
      const image = png(join(TVOS, "screenshots", locale, file));
      assert.deepEqual([image.width, image.height], [3840, 2160], `${locale}/${file} size`);
      assert.equal(image.alpha, false, `${locale}/${file} has an alpha channel`);
    }
  }
});

// The Mac App Store version of the desktop app (store/app-store-mac, fastlane
// ios mac_metadata): version texts only, as for Apple TV. Screenshots
// (16:10, 2880×1800) come before the first submission.
const MAC = join(STORE, "app-store-mac");

test("Mac texts of every language stay within App Store Connect's limits, version texts only", () => {
  const folders = readdirSync(MAC).filter((f) => /^[a-z]{2}(-[A-Za-z]+)?$/.test(f)).sort();
  assert.deepEqual(folders, [...APP_STORE].sort());
  for (const locale of APP_STORE) {
    const at = (file: string) => readFileSync(join(MAC, locale, `${file}.txt`), "utf8").trim();
    for (const file of ["description", "keywords", "promotional_text", "support_url", "marketing_url"]) assert.ok(at(file), `${locale}/${file}.txt is empty`);
    for (const file of ["name", "subtitle", "privacy_url"]) assert.ok(!existsSync(join(MAC, locale, `${file}.txt`)), `${locale}/${file}.txt belongs to the app record (store/app-store)`);
    assert.ok(bytes(at("keywords")) <= 100, `${locale} keywords: ${bytes(at("keywords"))} bytes > 100`);
    const keywords = at("keywords").split(",");
    assert.ok(keywords.every((word) => word && word === word.trim()), `${locale} keywords: no empty entries, no spaces around commas`);
    assert.equal(new Set(keywords).size, keywords.length, `${locale} keywords repeat`);
    assert.ok(chars(at("promotional_text")) <= 170, `${locale} promotional text: ${chars(at("promotional_text"))} > 170`);
    assert.ok(chars(at("description")) <= 4000, `${locale} description`);
    // What only the phone has, and other systems, do not belong here.
    assert.doesNotMatch(at("description"), /Apple Pencil|Windows|Linux|Android/, `${locale} description`);
    for (const file of ["keywords", "promotional_text", "description"]) assert.doesNotMatch(at(file), COMPETITORS, `${locale}/${file}.txt names another app`);
  }
  assert.ok(readFileSync(join(MAC, "review_information", "notes.txt"), "utf8").trim().length <= 4000, "review notes > 4000");
});

test("Mac screenshots, once there are some: 2880×1800, PNG without alpha, 1 to 10", () => {
  const folder = join(MAC, "screenshots");
  if (!existsSync(folder)) return;
  for (const locale of readdirSync(folder).filter((f) => !f.startsWith("."))) {
    const files = readdirSync(join(folder, locale)).filter((f) => f.endsWith(".png"));
    assert.ok(files.length >= 1 && files.length <= 10, `${locale}: ${files.length} screenshots`);
    for (const file of files) {
      const image = png(join(folder, locale, file));
      assert.deepEqual([image.width, image.height, image.alpha], [2880, 1800, false], `${locale}/${file}`);
    }
  }
});
