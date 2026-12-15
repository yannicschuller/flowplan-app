// The pull request comment of .github/workflows/widget-screenshots.yml: one
// table per widget (its families in rows; light, dark and a second
// instance's colour in columns), the images from raw.githubusercontent.com.
// Usage: node tools/widget-snapshots/comment.js <folder with shots.json>
// (env GITHUB_REPOSITORY, FOLDER, SHA, RUN_URL)
const { readFileSync, existsSync } = require("node:fs");

const dir = process.argv[2];
const { FOLDER, SHA, RUN_URL, GITHUB_REPOSITORY } = process.env;
const meta = existsSync(`${dir}/shots.json`) ? JSON.parse(readFileSync(`${dir}/shots.json`, "utf8")) : { files: [] };
const safe = (value) => /^[a-z0-9-]+$/.test(value);
const files = (meta.files || []).filter((f) => safe(f.case) && safe(f.family) && safe(f.variant) && /^[a-z0-9-]+--[a-z]+-[a-z-]+\.png$/.test(f.file));
const raw = (file) => `https://raw.githubusercontent.com/${GITHUB_REPOSITORY}/widget-screenshots/${FOLDER}/${SHA}/${file}`;

const TITLES = {
  myday: "My day",
  tasks: "Tasks",
  calendar: "Today",
  pinned: "Pages (favorites)",
  "pinned-recent": "Pages (recently opened)",
  metric: "Key figure",
  "metric-counter": "Key figure (database)",
  journal: "Journal and habits",
  time: "Time this week",
  study: "Cards due",
  deadline: "Deadline",
  inbox: "Inbox",
  "inbox-mentions": "Inbox (mentions)",
  "status-health": "Instance status: health",
  "status-problem": "Instance status: problems",
  "status-backup": "Instance status: last backup",
  "status-disk": "Instance status: disk used",
  "status-live": "Instance status: live number",
  capture: "Quick capture",
  "old-counter": "Database counter (old)",
  "old-reading": "Continue reading (old)",
  "old-event": "Next appointment (old)",
  "state-signed-out": "Signed out",
  "state-offline": "Offline",
};
const FAMILIES = ["small", "medium", "large", "xl", "circular", "rectangular", "inline"];
const FAMILY_NAMES = { small: "Small", medium: "Medium", large: "Large", xl: "Extra large (iPad)", circular: "Lock screen, circular", rectangular: "Lock screen, rectangular", inline: "Lock screen, inline" };
// Shown width in the comment (points of the widget, scaled down).
const WIDTH = { small: 130, medium: 270, large: 270, xl: 440, circular: 80, rectangular: 160, inline: 230 };
const COLUMNS = [
  ["light", "Light"],
  ["dark", "Dark"],
  ["light-instance", "Second instance, light"],
  ["dark-instance", "Second instance, dark"],
];

const img = (f) => `<a href="${raw(f.file)}"><img src="${raw(f.file)}" width="${WIDTH[f.family] || 200}" alt="${f.case} ${f.family} ${f.variant}"></a>`;
const cases = [...new Set(files.map((f) => f.case))];
const lines = [
  "<!-- flowplan-widget-screenshots -->",
  "### Widget screenshots",
  "",
  `Commit ${String(SHA).slice(0, 7)}: the iOS widgets of plugins/widget-suite with the sample content of tools/widget-snapshots/Fixtures.swift, drawn in the simulator at iPhone 15 Pro sizes (extra large: iPad Pro 12.9"), German ([run](${RUN_URL})).`,
  "",
];
for (const id of cases) {
  const shots = files.filter((f) => f.case === id);
  const instance = shots.some((f) => f.variant.endsWith("-instance"));
  const columns = COLUMNS.filter(([v]) => instance || !v.endsWith("-instance"));
  lines.push(`<details open><summary><b>${TITLES[id] || id}</b> <code>${id}</code></summary>`, "");
  lines.push(`| Size | ${columns.map(([, name]) => name).join(" | ")} |`, `| --- | ${columns.map(() => "---").join(" | ")} |`);
  for (const family of FAMILIES) {
    const row = shots.filter((f) => f.family === family);
    if (!row.length) continue;
    const lock = row.find((f) => f.variant === "lock");
    const cells = columns.map(([variant], i) => {
      if (lock) return i === 0 ? img(lock) : "";
      const shot = row.find((f) => f.variant === variant);
      return shot ? img(shot) : "";
    });
    lines.push(`| ${FAMILY_NAMES[family]} | ${cells.join(" | ")} |`);
  }
  lines.push("", "</details>", "");
}
const failed = (meta.failed || []).filter((f) => /^[a-z0-9.-]+$/.test(f));
if (failed.length) lines.push(`Not rendered: ${failed.join(", ")}.`, "");
lines.push("<sub>Updated on every commit that changes the widgets. Lock screen widgets are drawn once, light on a wallpaper (the system tints them). The old expo-widgets widgets (src/widgets/ios.tsx) and Android are not drawn.</sub>");
console.log(lines.join("\n"));
