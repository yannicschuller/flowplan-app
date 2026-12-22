// The Apple TV app's icon and Top Shelf images, from the Flowplan logo in
// resources/ (as `npm run icons` makes the phone's from it): a layered icon
// (background and logo, so the system can move them apart under focus) and
// the Top Shelf banners, written into the asset catalog. The PNGs are
// committed; run again after a change of the logo.
//   npm run tvos:icons
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import sharp from "sharp";

const root = new URL("../..", import.meta.url).pathname;
const catalog = new URL("../App/Assets.xcassets/", import.meta.url).pathname;
const brand = `${catalog}App Icon & Top Shelf Image.brandassets/`;
const svg = (name) => readFileSync(`${root}resources/${name}.svg`, "utf8").trim();
const info = { author: "xcode", version: 1 };
const json = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + "\n");

// The gradient of the icon, stretched to any size.
const background = (width, height) =>
  svg("icon-background").replace('viewBox="0 0 32 32"', 'viewBox="0 0 32 32" preserveAspectRatio="none"').replace("<svg ", `<svg width="${width}" height="${height}" `);
// The white layers of the logo (viewBox cropped to the glyph) at a height, centred.
const glyph = (width, height, size, x = (width - size) / 2) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><svg x="${x}" y="${(height - size) / 2}" width="${size}" height="${size}" viewBox="5.5 5.5 21 21">${svg("icon-foreground").replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "")}</svg></svg>`;
const png = (markup, file, { opaque = false } = {}) => {
  const image = sharp(Buffer.from(markup));
  return (opaque ? image.flatten({ background: "#4146e6" }).removeAlpha() : image).png().toFile(file);
};

rmSync(brand, { recursive: true, force: true });
mkdirSync(brand, { recursive: true });
json(`${catalog}Contents.json`, { info });

async function stack(name, [width, height], scales) {
  const dir = `${brand}${name}.imagestack/`;
  mkdirSync(dir, { recursive: true });
  json(`${dir}Contents.json`, { info, layers: [{ filename: "Front.imagestacklayer" }, { filename: "Back.imagestacklayer" }] });
  for (const layer of ["Front", "Back"]) {
    const set = `${dir}${layer}.imagestacklayer/Content.imageset/`;
    mkdirSync(set, { recursive: true });
    json(`${dir}${layer}.imagestacklayer/Contents.json`, { info });
    const images = [];
    for (const scale of scales) {
      const [w, h] = [width * scale, height * scale];
      const file = `${layer.toLowerCase()}${scale > 1 ? `@${scale}x` : ""}.png`;
      if (layer === "Back") await png(background(w, h), `${set}${file}`, { opaque: true });
      else await png(glyph(w, h, h * 0.62), `${set}${file}`);
      images.push({ filename: file, idiom: "tv", scale: `${scale}x` });
    }
    json(`${set}Contents.json`, { images, info });
  }
}

async function shelf(name, [width, height]) {
  const set = `${brand}${name}.imageset/`;
  mkdirSync(set, { recursive: true });
  const images = [];
  for (const scale of [1, 2]) {
    const [w, h] = [width * scale, height * scale];
    const size = h * 0.34;
    const word = h * 0.2;
    // Logo and name together in the middle.
    const total = size + word * 0.45 + word * 4.1;
    const left = (w - total) / 2;
    const markup = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${background(w, h)}${glyph(w, h, size, left).replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "")}<text x="${left + size + word * 0.45}" y="${h / 2 + word * 0.36}" font-family="SF Pro Display, Helvetica Neue, Helvetica, Arial, sans-serif" font-weight="600" font-size="${word}" fill="#fff">Flowplan</text></svg>`;
    const file = `top-shelf${scale > 1 ? `@${scale}x` : ""}.png`;
    await png(markup, `${set}${file}`, { opaque: true });
    images.push({ filename: file, idiom: "tv", scale: `${scale}x` });
  }
  json(`${set}Contents.json`, { images, info });
}

await stack("App Icon", [400, 240], [1, 2]);
await stack("App Icon - App Store", [1280, 768], [1]);
await shelf("Top Shelf Image", [1920, 720]);
await shelf("Top Shelf Image Wide", [2320, 720]);
json(`${brand}Contents.json`, {
  assets: [
    { filename: "App Icon - App Store.imagestack", idiom: "tv", role: "primary-app-icon", size: "1280x768" },
    { filename: "App Icon.imagestack", idiom: "tv", role: "primary-app-icon", size: "400x240" },
    { filename: "Top Shelf Image Wide.imageset", idiom: "tv", role: "top-shelf-image-wide", size: "2320x720" },
    { filename: "Top Shelf Image.imageset", idiom: "tv", role: "top-shelf-image", size: "1920x720" },
  ],
  info,
});
// The brand colour as the app's accent (focus, buttons).
mkdirSync(`${catalog}AccentColor.colorset`, { recursive: true });
json(`${catalog}AccentColor.colorset/Contents.json`, {
  colors: [{ color: { "color-space": "srgb", components: { red: "0x41", green: "0x46", blue: "0xE6", alpha: "1.000" } }, idiom: "universal" }],
  info,
});
console.log("tvOS icon and Top Shelf images written");
