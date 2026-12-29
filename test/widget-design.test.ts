// flowplan#1147: one design system for every widget on both platforms, the
// instance's colour, the profile in the links and as a badge, the inbox and
// the instance's state, "Last opened" as the profile default, and the
// Android widgets' push.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import config from "../app.config";
import {
  DEFAULTS,
  FLOWPLAN_ACCENT,
  LEGACY_WIDGETS,
  normalizeConfig,
  NEWER_KINDS,
  OFFERED_KINDS,
  parseTheme,
  serverRequest,
  STATUS_COLORS,
  SUITE_KINDS,
  SUITE_WIDGETS,
  WIDGET_COLORS,
  WIDGET_SURFACE,
  widgetAccent,
} from "../src/widgets/suite";
import { bindingFor, parseBindings } from "../src/widgets/widget-config";
import { closedReason, closedView, sampleConfig, sampleResult, suiteView, type SuiteView } from "../src/widgets/present";
import { tapItem } from "../src/widgets/actions";
import { CLOSED_ICONS, ICON_NAMES, iconSvg, KIND_ICONS } from "../src/widgets/android-icons";
import { profileOfLink, withProfile } from "../src/navigation";
import { sendAndroidWidgetPush } from "../src/push-relay";

const root = join(__dirname, "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");
const now = Date.parse("2026-11-20T10:00:00Z");
const today = "2026-11-20";
const options = { locale: "en" as const, today, signedIn: true, now };
const LANGS = ["de", "en", "es", "fr", "hi", "pl", "pt", "pt-BR", "ru", "zh", "zh-Hant"] as const;

test("one palette: Flowplan's accent, the surface and late/warn/good are the same in TypeScript, Swift and the Live Activities", () => {
  assert.deepEqual(FLOWPLAN_ACCENT, { light: "#4146e6", dark: "#8f93ff" });
  const swift = read("plugins/widget-suite/ios/SuiteViews.swift");
  const hex = (value: string) => `0x${value.slice(1)}`;
  assert.match(swift, new RegExp(`static let brand = Color\\(rgb\\(${hex(FLOWPLAN_ACCENT.light)}\\)\\)`));
  assert.match(swift, new RegExp(`static let brandOnDark = Color\\(rgb\\(${hex(FLOWPLAN_ACCENT.dark)}\\)\\)`));
  assert.match(swift, new RegExp(`static let background = dynamic\\(${hex(WIDGET_SURFACE.light)}, ${hex(WIDGET_SURFACE.dark)}\\)`));
  for (const [name, tone] of Object.entries(STATUS_COLORS)) assert.match(swift, new RegExp(`static let ${name} = dynamic\\(${hex(tone.light)}, ${hex(tone.dark)}\\)`), name);
  // The Expo UI widgets and Live Activities (inline literals: they run in the
  // extension's own runtime) use only these colours – no third blue.
  const allowed = new Set([FLOWPLAN_ACCENT.light, FLOWPLAN_ACCENT.dark, WIDGET_SURFACE.light, WIDGET_SURFACE.dark, ...Object.values(STATUS_COLORS).flatMap((t) => [t.light, t.dark]), "#ffffff", "#e5484d"]);
  const used = new Set(read("src/widgets/ios.tsx").match(/#[0-9a-f]{6}\b/gi) ?? []);
  assert.deepEqual([...used].filter((c) => !allowed.has(c.toLowerCase())), []);
  assert.doesNotMatch(read("src/widgets/ios.tsx"), /#6f74ff|#3b3fd8|#d14343/i);
  // No fixed point sizes in the Expo UI widgets (Dynamic Type), none in the suite.
  assert.doesNotMatch(read("src/widgets/ios.tsx"), /font\(\{ size:/);
  for (const file of ["SuiteViews.swift", "SuiteMoreViews.swift"]) assert.doesNotMatch(read(`plugins/widget-suite/ios/${file}`), /\.system\(size:/, file);
});

test("colour: the instance's branding by default, the workspace accent without it, choices made before stay", () => {
  assert.equal(WIDGET_COLORS[0], "instance");
  const theme = parseTheme({ accent: "#C2410C", accentDark: "#fb923c", onAccent: "#ffffff", onAccentDark: "#121117", instance: { accent: "#0F766E", accentDark: "#2dd4bf", onAccent: "#ffffff", onAccentDark: "#121117" } });
  assert.deepEqual(theme?.instance, { accent: "#0f766e", accentDark: "#2dd4bf", onAccent: "#ffffff", onAccentDark: "#121117" });
  assert.deepEqual(widgetAccent("instance", { theme }), { light: "#0f766e", dark: "#2dd4bf" });
  assert.deepEqual(widgetAccent("accent", { theme }), { light: "#c2410c", dark: "#fb923c" });
  // No branding (instance: null, or an older instance): the workspace's.
  const plain = parseTheme({ accent: "#c2410c", accentDark: "#fb923c", onAccent: "#ffffff", onAccentDark: "#121117", instance: null });
  assert.equal(plain?.instance, undefined);
  assert.deepEqual(widgetAccent("instance", { theme: plain }), { light: "#c2410c", dark: "#fb923c" });
  assert.deepEqual(widgetAccent("instance", { theme: null }), FLOWPLAN_ACCENT);
  // Android: no colour stored is the new default; a stored one stays.
  assert.equal(bindingFor(parseBindings(null), 1).color, "instance");
  assert.equal(bindingFor(parseBindings(JSON.stringify({ 1: { color: "accent" } })), 1).color, "accent");
  // iOS: every configuration defaults to the instance's colour, offered first.
  const intents = read("plugins/widget-suite/ios/SuiteIntents.swift");
  assert.match(intents, /enum FPColorChoice: String, AppEnum \{\n {2}case instance, accent, profile, system, flowplan/);
  assert.doesNotMatch(intents, /default: \.accent\)/);
  // A closed widget keeps its colours: Swift reads the profile's last theme.
  assert.match(read("plugins/widget-suite/ios/SuiteProvider.swift"), /let palette = FPPalette\.resolve\(configuration\.color, theme: lastTheme, profile: profile\)/);
  assert.match(read("modules/flowplan-native/ios/WidgetShared.swift"), /static func lastTheme\(profile: String\?\) -> FPJSON/);
});

test("taps open the widget's own profile: every link of a view carries it, the app reads it", () => {
  assert.equal(withProfile("flowplan://open?path=%2F%23tasks", "work"), "flowplan://open?path=%2F%23tasks&profile=work");
  assert.equal(withProfile("flowplan://capture?mode=task", "work"), "flowplan://capture?mode=task&profile=work");
  assert.equal(withProfile("https://meet.example.com/x", "work"), "https://meet.example.com/x");
  assert.equal(withProfile("flowplan://open?path=%2F", "../x"), "flowplan://open?path=%2F");
  assert.equal(profileOfLink("flowplan://open?path=%2F&profile=work"), "work");
  assert.equal(profileOfLink("flowplan://open?path=%2F&profile=WORK!"), null);
  const view = suiteView("tasks", DEFAULTS.tasks, sampleResult("tasks", "en", today, now), { ...options, profile: "home" });
  const links = JSON.stringify(view).match(/flowplan:\/\/[^"]+/g) ?? [];
  assert.ok(links.length > 3);
  for (const link of links) assert.match(link, /profile=home$/, link);
  // The app switches first (App.tsx), iOS adds it to every link (FPLinkView).
  assert.match(read("src/App.tsx"), /const profile = profileOfLink\(link\);/);
  assert.match(read("plugins/widget-suite/ios/SuiteViews.swift"), /\.widgetURL\(FPLink\.with\(link, profile: entry\.profile\)\)/);
  assert.doesNotMatch(read("plugins/widget-suite/ios/SuiteViews.swift") + read("plugins/widget-suite/ios/SuiteMoreViews.swift"), /Link\(destination: FPLink\.(page|capture)/);
});

test("the profile badge: only with more than one profile, quiet in header and footer", () => {
  const badge = { id: "home", name: "Home", light: "#0f766e", dark: "#2dd4bf" };
  const view = suiteView("tasks", DEFAULTS.tasks, sampleResult("tasks", "en", today, now), { ...options, badge, fetchedAt: now });
  assert.deepEqual(view.profile, badge);
  assert.equal(suiteView("tasks", DEFAULTS.tasks, sampleResult("tasks", "en", today, now), options).profile, undefined);
  assert.match(read("src/native/suite.ts"), /if \(!id \|\| state\.profiles\.length < 2\) return null;/);
  assert.match(read("plugins/widget-suite/ios/SuiteViews.swift"), /guard FPProfiles\.all\(\)\.count > 1, let info = FPProfiles\.info\(profile\) else \{ return nil \}/);
});

test("\"Last opened\" is the profile setting's default, first, in both catalogues and every language", () => {
  const ui = Object.fromEntries(LANGS.map((lang) => [lang, JSON.parse(read(`locales/ui/${lang}.json`)) as Record<string, string>]));
  const swift = Object.fromEntries(LANGS.map((lang) => [lang, JSON.parse(read(`plugins/widget-suite/locales/${lang}.json`)) as Record<string, string>]));
  assert.equal(ui.de.configLastOpened, "Zuletzt geöffnet");
  assert.equal(ui.en.configLastOpened, "Last opened");
  for (const lang of LANGS) {
    assert.ok(ui[lang].configLastOpened?.trim(), lang);
    // The same words on iOS and Android.
    assert.equal(swift[lang]["Last opened"], lang === "en" ? "Last opened" : ui[lang].configLastOpened, lang);
    assert.equal(swift[lang]["Follows the profile you opened last"], lang === "en" ? "Follows the profile you opened last" : ui[lang].configLastOpenedHint, lang);
  }
  // Android: first, value "" (the active profile), only with several profiles.
  const screen = read("src/screens/WidgetConfig.tsx");
  assert.match(screen, /profiles\.profiles\.length > 1 \? \([\s\S]*?items=\{\[\s*\{ value: "", label: t\("configLastOpened"\)/);
  // iOS: the default result and the first suggestion, nil on the wire.
  const intents = read("plugins/widget-suite/ios/SuiteIntents.swift");
  assert.match(intents, /func defaultResult\(\) async -> FPProfileEntity\? \{\s*FPProfileEntity\.lastOpened/);
  assert.match(intents, /\[FPProfileEntity\.lastOpened\] \+ FPProfiles\.all\(\)\.map\(FPProfileEntity\.init\)/);
  assert.match(intents, /var profileId: String\? \{ FPProfileEntity\.resolved\(profile\?\.id\) \}/);
  // Every widget has it, the new ones and the configurable ones alike.
  assert.equal((intents.match(/@Parameter\(title: "Profile"\)\n {2}var profile: FPProfileEntity\?/g) ?? []).length, SUITE_KINDS.length - 2);
});

test("Android: vector symbols for every kind and closed state, no glyphs", () => {
  for (const kind of SUITE_KINDS) assert.ok(ICON_NAMES.includes(KIND_ICONS[kind]), kind);
  for (const name of Object.values(CLOSED_ICONS)) assert.ok(ICON_NAMES.includes(name), name);
  for (const name of ICON_NAMES) {
    const svg = iconSvg(name, "#4146e6", "#fcfbf8");
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 24 24"[^>]*>.*<\/svg>$/, name);
    assert.doesNotMatch(svg, /"[CO]"/, name);
  }
  assert.doesNotMatch(iconSvg("check", "red"), /red/);
  const android = read("src/widgets/android-suite.tsx");
  assert.doesNotMatch(android, /(text|glyph)=\{?["`][^"`]*[○●✓✎☑🎤📷⚙⟳🔒■▶✉⚠＋]/u);
  assert.match(android, /<SvgWidget svg=\{iconSvg\(name, color, on\)\}/);
});

test("the inbox: all or mentions, unread only, read and read all with its filter", () => {
  assert.ok(OFFERED_KINDS.includes("inbox") && OFFERED_KINDS.includes("status") && NEWER_KINDS.includes("inbox"));
  assert.equal(SUITE_WIDGETS.inbox, "FlowplanInboxList");
  assert.deepEqual(normalizeConfig("inbox", {}), { filter: "all", max: 5 });
  assert.deepEqual(normalizeConfig("inbox", { filter: "mentions", max: 30 }), { filter: "mentions", max: 10 });
  assert.deepEqual(serverRequest("inbox", normalizeConfig("inbox", { max: 3 })), { kind: "inbox", config: { filter: "all", max: 3 } });
  const answer = {
    id: "1",
    kind: "inbox",
    ok: true as const,
    data: { title: "Inbox", filter: "all", unread: 2, items: [{ id: "n1", title: "Ada mentioned you", text: "Roadmap", at: now - 600_000, link: "/#inbox" }, { id: "n2", title: "New task", at: now - 7_200_000, link: "/#page=x" }], url: "/#inbox" },
  };
  const view = suiteView("inbox", DEFAULTS.inbox, answer, options) as Extract<SuiteView, { state: "inbox" }>;
  assert.equal(view.state, "inbox");
  assert.equal(view.headline, "2 unread");
  assert.equal(view.items.length, 2);
  // Read here: read until the next answer.
  const marked = suiteView("inbox", DEFAULTS.inbox, answer, { ...options, marks: { pending: { [tapItem("inbox.read", { id: "n1" })]: now }, failed: {} } }) as Extract<SuiteView, { state: "inbox" }>;
  assert.ok(marked.items[0].read && !marked.items[1].read);
  assert.equal(marked.headline, "1 unread");
  const empty = suiteView("inbox", { filter: "mentions", max: 5 }, { ...answer, data: { ...answer.data, unread: 0, items: [] } }, options) as Extract<SuiteView, { state: "inbox" }>;
  assert.equal(empty.empty, "No new mentions");
  assert.equal(empty.filter, "mentions");
  assert.match(read("src/widgets/android-suite.tsx"), /clickActionData=\{inbox \? \{ widgetId, filter: view\.filter \} : \{ widgetId \}\}/);
  assert.match(read("plugins/widget-suite/ios/SuiteIntents.swift"), /FPWidgets\.run\("inbox\.readAll", \["filter": filter == "mentions" \? "mentions" : "all"\]/);
});

test("the instance's state: one thing big, refused for others than administrators", () => {
  assert.deepEqual(normalizeConfig("status", { show: "live" }), { show: "live", metric: "activeNow" });
  assert.deepEqual(normalizeConfig("status", { show: "nope" }), { show: "health" });
  assert.equal(closedReason("status", 403), "adminOnly");
  assert.equal(closedReason("tasks", 403), "forbidden");
  assert.equal(closedReason("status", 400), "outdated");
  assert.equal(closedView("status", "adminOnly", "en").message, "Administrators only");
  const status = (config: Record<string, unknown>, data: Record<string, unknown>) =>
    suiteView("status", normalizeConfig("status", config), { id: "1", kind: "status", ok: true, data: { title: "Instance", url: "/#admin", at: now, ...data } }, options) as Extract<SuiteView, { state: "status" }>;
  const health = status({}, { show: "health", state: "problem", problems: ["backup", "mail"], notices: [], version: "0.19.0" });
  assert.deepEqual([health.value, health.tone, health.detail], ["2 problems", "late", "0.19.0"]);
  assert.equal(status({}, { show: "health", state: "ok", problems: [], notices: [] }).value, "All fine");
  const disk = status({ show: "disk" }, { show: "disk", state: "ok", unit: "bytes", used: 50e9, total: 100e9 });
  assert.deepEqual([disk.value, disk.share, disk.tone], ["50%", 0.5, "good"]);
  const quota = status({ show: "quota" }, { show: "quota", state: "notice", unit: "share", used: 0.92, total: 1 });
  assert.deepEqual([quota.value, quota.tone, quota.detail], ["92%", "warn", ""]);
  const backup = status({ show: "backup" }, { show: "backup", state: "problem", enabled: true, lastAt: now - 3_600_000, failed: true });
  assert.deepEqual([backup.tone, backup.detail], ["late", "Backup failed"]);
  const live = status({ show: "live", metric: "requestsPerMinute" }, { show: "live", state: "ok", metric: "requestsPerMinute", value: 42, series: [1, null, 3, 42] });
  assert.deepEqual([live.value, live.label, live.series], ["42", "Requests/min", [1, 3, 42]]);
  // Swift reads the same fields.
  const swift = read("plugins/widget-suite/ios/SuiteMoreViews.swift");
  for (const field of ['data["state"]', 'data["problems"]', 'data["lastAt"]', 'data["unit"]', 'data["errorsHour"]', 'data["series"]']) assert.ok(swift.includes(field), field);
  assert.match(read("plugins/widget-suite/ios/SuiteIntents.swift"), /case activeNow, requestsPerMinute, errorRate, errorsHour, signinsToday/);
});

test("Deadline \"Done\" only where the instance says it can be done", () => {
  const config = sampleConfig("deadline");
  const data = { title: "Offer", due: "2026-11-22", allDay: true, done: false, overdue: false, url: "/" };
  const open = suiteView("deadline", config, { id: "1", kind: "deadline", ok: true, data: { ...data, completable: true } }, options) as Extract<SuiteView, { state: "deadline" }>;
  assert.deepEqual(open.complete, { pageId: config.pageId, rowId: config.rowId });
  const not = suiteView("deadline", config, { id: "1", kind: "deadline", ok: true, data }, options) as Extract<SuiteView, { state: "deadline" }>;
  assert.equal(not.complete, undefined);
  // Tapped: drawn done until the next answer.
  const id = tapItem("deadline.done", { pageId: config.pageId, rowId: config.rowId });
  const tapped = suiteView("deadline", config, { id: "1", kind: "deadline", ok: true, data: { ...data, completable: true } }, { ...options, marks: { pending: { [id]: now }, failed: {} } }) as Extract<SuiteView, { state: "deadline" }>;
  assert.ok(tapped.done && !tapped.complete);
  assert.match(read("plugins/widget-suite/ios/SuiteMoreViews.swift"), /entry\.data\["completable"\]\.bool/);
});

test("Number of items: tasks, pages and the inbox ask for at most that many", () => {
  assert.equal(serverRequest("pinned", normalizeConfig("pinned", { max: 4 })).config.max, 4);
  assert.equal(serverRequest("pinned", normalizeConfig("pinned", {})).config.max, 10);
  const view = suiteView("tasks", normalizeConfig("tasks", { max: 2 }), sampleResult("tasks", "en", today, now), options);
  assert.ok(view.state === "tasks" && view.items.length === 2);
});

test("the old widgets: kept for the screens they are on, out of the picker, rebuilt in the suite", () => {
  const android = (config.plugins ?? []).find((p) => Array.isArray(p) && p[0] === "react-native-android-widget") as [string, { widgets: { name: string; widgetFeatures?: string }[] }];
  for (const name of LEGACY_WIDGETS) assert.equal(android[1].widgets.find((w) => w.name === name)?.widgetFeatures, "configuration_optional|hide_from_picker", name);
  const { gallery } = require("../plugins/widget-suite/strings") as { gallery: Record<string, { label: string[] }> };
  const old = ["(alt)", "(old)", "(antiguo)", "(ancien)", "(पुराना)", "(stary)", "(antigo)", "(antigo)", "(старый)", "（旧版）", "（舊版）"];
  for (const name of LEGACY_WIDGETS) gallery[name].label.forEach((label, i) => assert.ok(label.endsWith(old[i]), `${name} ${label}`));
  // iOS: the expo-widgets ones keep their kinds (registered), the new ones are the suite's.
  const swift = read("plugins/widget-suite/ios/SuiteWidgets.swift");
  assert.match(swift, /kind: "FlowplanInboxList"/);
  assert.match(swift, /kind: "FlowplanAdminStatus"/);
});

test("Android widgets refresh by push: a background message for the widgets updates them", async () => {
  const kotlin = read("modules/flowplan-push/android/src/main/java/app/flowplan/push/WidgetPush.kt");
  assert.match(kotlin, /if \(message\.data\["type"\] != "background"\) return false/);
  assert.match(kotlin, /json\.optJSONObject\("data"\)\?\.optString\("type"\) == "widgets"/);
  assert.match(kotlin, /AppWidgetManager\.ACTION_APPWIDGET_UPDATE/);
  for (const file of ["FlowplanMessagingService.kt", "UnifiedPushService.kt"]) assert.match(read(`modules/flowplan-push/android/src/main/java/app/flowplan/push/${file}`), /WidgetPush\.refresh\(/, file);
  // The update ends in the suite's refresh (widget-task.ts).
  assert.match(read("src/native/widget-task.ts"), /if \(widgetAction === "WIDGET_UPDATE" \|\| widgetAction === "WIDGET_ADDED"\) await refreshAndroidSuite\(\{ fetch: true \}\)/);
  // Registration: platform "android" with the profile's device token.
  const calls: { url: string; method?: string; body?: string; auth?: string }[] = [];
  const answers = [{ status: 200, body: { ok: true, widgetPush: true, pushRelay: true } }, { status: 200, body: { ok: false, widgetPush: false, reason: "relay" } }, { status: 404, body: {} }, { status: 200, body: { ok: true } }];
  const http = async (url: string, init: { method?: string; body?: string; headers?: Record<string, string> }) => {
    calls.push({ url, method: init.method, body: init.body, auth: init.headers?.Authorization });
    const answer = answers.shift()!;
    return { status: answer.status, ok: answer.status < 300, json: async () => answer.body };
  };
  assert.equal(await sendAndroidWidgetPush("https://a.example", "tok", true, http), "ok");
  assert.deepEqual(calls[0], { url: "https://a.example/api/mobile/widget-push", method: "POST", body: JSON.stringify({ platform: "android" }), auth: "Bearer tok" });
  assert.equal(await sendAndroidWidgetPush("https://a.example", "tok", true, http), "waiting");
  assert.equal(await sendAndroidWidgetPush("https://a.example", "tok", true, http), "missing");
  assert.equal(await sendAndroidWidgetPush("https://a.example", "tok", false, http), "ok");
  assert.equal(calls[3].method, "DELETE");
  assert.match(read("src/native/widget-push.ts"), /Platform\.OS === "android" \? syncAndroid\(\) : sync\(\)/);
});
