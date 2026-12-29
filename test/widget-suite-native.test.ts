import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import config from "../app.config";
import { IOS_KINDS, LEGACY_KINDS, RETIRED_KINDS, SUITE_KINDS, SUITE_WIDGETS } from "../src/widgets/suite";
import { configFor, forgetProfile, parseConfigState, removeWidget, setConfig } from "../src/widgets/widget-config";

const { strings, phrases, gallery, galleryStrings, localizable, LANGS, lproj } = require("../plugins/widget-suite/strings") as {
  LANGS: string[];
  lproj: (lang: string) => string;
  strings: Record<string, { de: string; fr: string; zh: string }>;
  phrases: Record<string, { de: string; fr: string; zh: string }>;
  gallery: Record<string, { label: string[]; description: string[] }>;
  galleryStrings: (lang: string) => Record<string, string>;
  localizable: (table: Record<string, { de: string; fr: string; zh: string }>, lang: string) => Record<string, string>;
};
// The App Shortcuts provider also lists plugins/intents' shortcuts, whose
// texts and phrases are in its own table.
const intents = require("../plugins/intents/strings") as {
  phrases: Record<string, { de: string; fr: string; zh: string }>;
  localizable: (lang: string) => Record<string, string>;
};
const { swiftKeys, shortcutPhrases } = require("../plugins/widget-suite/swift-keys") as {
  swiftKeys: (source: string) => Set<string>;
  shortcutPhrases: (source: string) => Set<string>;
};

const root = join(__dirname, "..");
const swiftFiles = [
  ...readdirSync(join(root, "plugins/widget-suite/ios")).map((f) => join(root, "plugins/widget-suite/ios", f)),
  ...readdirSync(join(root, "plugins/widget-suite/app")).map((f) => join(root, "plugins/widget-suite/app", f)),
].filter((f) => f.endsWith(".swift"));
const placeholders = (text: string) => [...text.matchAll(/%(?:\d+\$)?[@dfs]|\$\{applicationName\}/g)].map((m) => m[0]).sort();

test("every text of the Swift sources is translated, with the same placeholders", () => {
  const missing: string[] = [];
  for (const file of swiftFiles)
    for (const key of swiftKeys(readFileSync(file, "utf8"))) {
      for (const lang of ["de", "en", "fr", "zh"]) {
        const table = { ...localizable(strings, lang), ...intents.localizable(lang) };
        if (!table[key]) missing.push(`${lang}: ${key} (${file.split("/").pop()})`);
        else assert.deepEqual(placeholders(table[key]), placeholders(key), `${lang}: ${key}`);
      }
    }
  assert.deepEqual(missing, []);
  for (const [key, value] of Object.entries(strings)) {
    assert.ok(value.de?.trim() && value.fr?.trim() && value.zh?.trim(), key);
    assert.deepEqual(placeholders(value.de), placeholders(key), `de: ${key}`);
    assert.deepEqual(placeholders(value.fr), placeholders(key), `fr: ${key}`);
    assert.deepEqual(placeholders(value.zh), placeholders(key), `zh: ${key}`);
  }
});

test("Siri phrases exist in German, English, French and Chinese and name the app", () => {
  const source = readFileSync(join(root, "plugins/widget-suite/app/FlowplanAppIntents.swift"), "utf8");
  const used = shortcutPhrases(source);
  assert.ok(used.size >= 6);
  const all = { ...phrases, ...intents.phrases };
  for (const phrase of used) {
    assert.ok(all[phrase], `phrase without translation: ${phrase}`);
    for (const lang of ["de", "fr", "zh"] as const) assert.ok(all[phrase][lang].includes("${applicationName}"), `${lang}: ${phrase}`);
  }
  assert.deepEqual(Object.keys(all).sort(), [...used].sort());
});

test("every widget has a gallery name and description in every language", () => {
  // FlowplanStudy is a widget of the suite (#352).
  const names = ["FlowplanTasks", "FlowplanInbox", "FlowplanInstance", "FlowplanLive", "FlowplanStorage", ...SUITE_KINDS.map((k) => SUITE_WIDGETS[k])];
  assert.deepEqual(Object.keys(gallery).sort(), [...names].sort());
  for (const lang of ["de", "en", "fr", "zh"]) {
    const android = galleryStrings(lang);
    for (const name of names) {
      assert.ok(android[`widget_label_${name.toLowerCase()}`], `${lang} ${name}`);
      assert.ok(android[`widget_${name.toLowerCase()}_description`], `${lang} ${name}`);
    }
    // iOS: expo-widgets writes the English names into Swift.
    const ios = localizable(strings, lang);
    for (const name of names) assert.ok(ios[gallery[name].description[1]], `${lang} ${name}`);
  }
});

test("every language has its .lproj: the app's and the extensions' localizations and the config's locales", () => {
  const folders = LANGS.map(lproj);
  assert.deepEqual(folders, ["de", "en", "es", "fr", "hi", "pl", "pt-PT", "pt-BR", "ru", "zh-Hans", "zh-Hant"]);
  assert.deepEqual(config.ios?.infoPlist?.CFBundleLocalizations, folders);
  assert.deepEqual(Object.keys(config.locales ?? {}), folders);
  assert.match(readFileSync(join(root, "plugins/with-capture.js"), "utf8"), /CFBundleLocalizations: \["de", "en", "es", "fr", "hi", "pl", "pt-PT", "pt-BR", "ru", "zh-Hans", "zh-Hant"\]/);
});

test("the overview is not called a tasks widget and points to the one that checks off", () => {
  // The overview is an old widget now (flowplan#1147), marked so.
  const expected: Record<string, [string, string]> = {
    de: ["Übersicht (alt)", "Aufgaben"],
    en: ["Overview (old)", "Tasks"],
    es: ["Resumen (antiguo)", "Tareas"],
    fr: ["Aperçu (ancien)", "Tâches"],
    hi: ["अवलोकन (पुराना)", "टास्क"],
    pl: ["Przegląd (stary)", "Zadania"],
    pt: ["Visão geral (antigo)", "Tarefas"],
    "pt-BR": ["Visão geral (antigo)", "Tarefas"],
    ru: ["Обзор (старый)", "Задачи"],
    zh: ["概览（旧版）", "任务"],
    "zh-Hant": ["概覽（舊版）", "任務"],
  };
  assert.deepEqual(Object.keys(expected), [...LANGS]);
  LANGS.forEach((lang, i) => {
    const ios = localizable(strings, lang);
    const overview = ios[gallery.FlowplanTasks.label[1]];
    const tasks = ios[gallery.FlowplanTaskList.label[1]];
    assert.equal(overview, expected[lang][0]);
    assert.equal(tasks, expected[lang][1]);
    assert.equal(tasks, gallery.FlowplanTaskList.label[i]);
    assert.ok(gallery.FlowplanTasks.description[i].includes(tasks), `${lang}: the overview's description names "${tasks}"`);
  });
});

test("the app config wires the suite: Android settings screens, iOS plugin before expo-widgets", () => {
  const plugins = (config.plugins ?? []).map((p) => (Array.isArray(p) ? p[0] : p));
  const suite = plugins.indexOf("./plugins/with-widget-suite");
  assert.ok(suite >= 0 && suite < plugins.indexOf("expo-widgets"));
  assert.ok(plugins.indexOf("./plugins/with-widget-gallery") < plugins.indexOf("react-native-android-widget"));
  const android = (config.plugins ?? []).find((p) => Array.isArray(p) && p[0] === "react-native-android-widget") as [string, { widgets: { name: string; label: string; widgetFeatures?: string }[] }];
  for (const kind of SUITE_KINDS) {
    const widget = android[1].widgets.find((w) => w.name === SUITE_WIDGETS[kind]);
    assert.ok(widget, kind);
    // Works without configuring: optional, can be changed later; the ones
    // merged into others or given up are kept out of the picker (those on
    // screens keep working).
    const hidden = LEGACY_KINDS.includes(kind) || RETIRED_KINDS.includes(kind);
    assert.equal(widget.widgetFeatures, hidden ? "reconfigurable|configuration_optional|hide_from_picker" : "reconfigurable|configuration_optional", kind);
    assert.equal(widget.label, `@string/widget_label_${SUITE_WIDGETS[kind].toLowerCase()}`);
  }
  // The localized texts reach Localizable.strings of app and extension.
  const de = (config.locales as Record<string, { ios: Record<string, unknown> }>).de;
  assert.equal((de.ios["Localizable.strings"] as Record<string, string>)["Mark as done"], "Als erledigt markieren");
  // The widget suite lives in the existing extension: no new bundle ID.
  const widgets = (config.plugins ?? []).find((p) => Array.isArray(p) && p[0] === "expo-widgets") as [string, { bundleIdentifier: string; widgets: { name: string }[] }];
  assert.equal(widgets[1].bundleIdentifier, "app.flowplan.mobile.widgets");
  // A kind is either expo-widgets' or the suite's, never both (one bundle).
  for (const kind of SUITE_KINDS) assert.ok(!widgets[1].widgets.some((w) => w.name === SUITE_WIDGETS[kind]), kind);
});

test("Swift widget kinds match the app's widget names", () => {
  const swift = readFileSync(join(root, "plugins/widget-suite/ios/SuiteWidgets.swift"), "utf8");
  const intents = readFileSync(join(root, "plugins/widget-suite/ios/SuiteIntents.swift"), "utf8");
  for (const kind of IOS_KINDS) {
    assert.ok(swift.includes(`kind: "${SUITE_WIDGETS[kind]}"`), kind);
    assert.ok(intents.includes(`static let kind = "${kind}"`), kind);
  }
  // Given up on iOS: no widget, no settings (a kind left in the bundle would
  // stay in the gallery).
  for (const kind of RETIRED_KINDS) {
    assert.ok(!swift.includes(`kind: "${SUITE_WIDGETS[kind]}"`), kind);
    assert.ok(!intents.includes(`static let kind = "${kind}"`), kind);
  }
  // The merged ones stay with their kind, marked old in the gallery.
  for (const kind of LEGACY_KINDS) assert.match(swift, new RegExp(`kind: "${SUITE_WIDGETS[kind]}"[\\s\\S]*?configurationDisplayName\\("[^"]+ \\(old\\)"\\)`), kind);
});

const PAGE = "3f2b8c1e-7d4a-4b6e-9a1c-2e5f6a7b8c9d";

test("Android keeps settings per profile and widget; sign-out keeps them, removal drops them", () => {
  let state = parseConfigState(null);
  assert.deepEqual(configFor(state, "work", 7, "tasks"), { source: "mine", filter: "open", max: 10 });
  state = setConfig(state, "work", 7, "tasks", { source: "page", pageId: PAGE, filter: "today", max: 3 });
  assert.deepEqual(configFor(state, "work", 7, "tasks"), { source: "page", pageId: PAGE, filter: "today", max: 3 });
  // Another profile: the defaults (its pages are another instance's) …
  assert.deepEqual(configFor(state, "home", 7, "tasks"), { source: "mine", filter: "open", max: 10 });
  // … and back: the settings are still there (stored as text and read again).
  state = parseConfigState(JSON.stringify(state));
  assert.equal(configFor(state, "work", 7, "tasks").filter, "today");
  // A stored kind that does not match (id reused by another widget): defaults.
  assert.deepEqual(configFor(state, "work", 7, "mentions"), { show: "all", unreadOnly: true, max: 5 });
  state = setConfig(state, "home", 7, "tasks", { filter: "overdue" });
  assert.deepEqual(Object.keys(removeWidget(state, 7)), []);
  assert.deepEqual(Object.keys(forgetProfile(state, "home")), ["work"]);
  // Broken or foreign data is ignored.
  assert.deepEqual(parseConfigState("{"), {});
  assert.deepEqual(parseConfigState(JSON.stringify({ "../x": { 1: { kind: "tasks" } }, work: { abc: { kind: "tasks" }, 2: { kind: "nope" } } })), {});
});

test("the settings of the expo-widgets widgets are translated", () => {
  const widgets = (config.plugins ?? []).find((p) => Array.isArray(p) && p[0] === "expo-widgets") as [
    string,
    { widgets: { name: string; ios?: { configuration?: { title: string; parameters: Record<string, { title: string; values?: { name: string; value: string }[] }> } } }[] },
  ];
  const texts: string[] = [];
  for (const widget of widgets[1].widgets) {
    const configuration = widget.ios?.configuration;
    if (!configuration) continue;
    texts.push(`${configuration.title} Configuration`);
    for (const parameter of Object.values(configuration.parameters)) {
      texts.push(parameter.title);
      for (const value of parameter.values ?? []) texts.push(value.name);
    }
  }
  assert.ok(texts.length > 10);
  for (const lang of ["de", "fr", "zh"]) {
    const table = localizable(strings, lang);
    for (const text of texts) assert.ok(table[text] && table[text] !== "", `${lang}: ${text}`);
  }
  // The layouts read these settings.
  const layouts = readFileSync(join(root, "src/widgets/ios.tsx"), "utf8");
  for (const name of ["show", "timer", "metric"]) assert.ok(layouts.includes(`configuration?.${name}`), name);
});

test("iOS: the widgets' session heals itself; a refusal counts for the refused token only", async () => {
  const { sessionReloaded } = await import("../src/widgets/suite");
  assert.ok(sessionReloaded("written") && sessionReloaded("recovered") && sessionReloaded("cleared"));
  assert.ok(!sessionReloaded("unchanged") && !sessionReloaded("failed") && !sessionReloaded(null));
  const shared = readFileSync(join(root, "modules/flowplan-native/ios/WidgetShared.swift"), "utf8");
  // A late 401 for a replaced token must not sign out the new one: the
  // refusal is the refused token's fingerprint, compared on every load.
  assert.match(shared, /return refused == fingerprint\(token\)/);
  assert.doesNotMatch(shared, /bool\(forKey: signedOutKey/);
  const module = readFileSync(join(root, "modules/flowplan-native/ios/FlowplanNativeModule.swift"), "utf8");
  // The same session handed over again clears a refusal (and reloads).
  assert.match(module, /if previous == next \{\s*if !refused \{ return "unchanged" \}\s*FPStore\.signedIn\(next\)/);
  // The app hands it over on start and on every return to the foreground,
  // not only after a sign-in.
  const app = readFileSync(join(root, "src/App.tsx"), "utf8");
  assert.ok((app.match(/syncWidgetSession\(\);/g) ?? []).length >= 2);
  const suite = readFileSync(join(root, "src/native/suite.ts"), "utf8");
  assert.doesNotMatch(suite, /lastSession/);
});

test("iOS (flowplan#1018): short ids on the wire; a refusal or an error of the instance is not 'Can't be reached'", () => {
  const shared = readFileSync(join(root, "modules/flowplan-native/ios/WidgetShared.swift"), "utf8");
  const data = shared.slice(shared.indexOf("static func data("), shared.indexOf("/// The widgets' settings and answers in the App Group."));
  // The position in the batch is the id; the settings key (longer than 100
  // characters with chosen calendars or databases) never goes on the wire.
  assert.match(data, /\["id": String\(index\), "kind": request\.kind, "config": request\.config\]/);
  assert.doesNotMatch(data, /"id": \$0\.key/);
  assert.match(data, /results\[batch\[index\]\.key\] = FPResult/);
  // An HTTP error for the whole request is kept per widget; only no answer
  // at all leaves them "not reachable".
  assert.match(shared, /catch FPError\.http\(let status, let error\) \{[\s\S]*?FPResult\(ok: false, status: status, error: error/);
  // Failures are asked again soon.
  assert.match(shared, /result\.ok \? maxAge : min\(maxAge, 300\)/);
  const provider = readFileSync(join(root, "plugins/widget-suite/ios/SuiteProvider.swift"), "utf8");
  assert.match(provider, /closed\(FPFailure\.state\(kind: request\.kind, status: result\.status\)\)/);
  assert.match(provider, /case 400, 422: return \.refused/);
  assert.match(provider, /case 1\.\.\.: return \.serverError/);
  assert.match(provider, /default: return \.offline/);
  assert.match(provider, /case \.unavailable:\s*return closed\(\.offline\)/);
  const views = readFileSync(join(root, "plugins/widget-suite/ios/SuiteViews.swift"), "utf8");
  assert.match(views, /case \.refused:\s*FPClosedView\([^\n]*L\("Check the widget settings"\), said: entry\.message\)/);
  assert.match(views, /case \.serverError:\s*FPClosedView\([^\n]*FPFormat\.count\("The server answered with an error \(HTTP %d\)", entry\.status\), said: entry\.message\)/);
});

test("iOS: every widget button's intent logs first, and intent types have unique names", () => {
  const intents = readFileSync(join(root, "plugins/widget-suite/ios/SuiteIntents.swift"), "utf8");
  const names: string[] = [];
  for (const file of swiftFiles) {
    for (const match of readFileSync(file, "utf8").matchAll(/struct (\w+): (?:AppIntent|SetValueIntent|WidgetConfigurationIntent|AppEntity|EntityQuery)\b/g)) names.push(match[1]);
  }
  assert.deepEqual(names.filter((name, i) => names.indexOf(name) !== i), []);
  // Each struct on its own; the buttons' intents call FPWidgets.run or .act.
  const buttons = intents
    .split(/\n(?=@available|struct )/)
    .map((block) => ({ name: block.match(/struct (\w+): (?:AppIntent|SetValueIntent) \{/)?.[1], block }))
    .filter(({ name, block }) => name && /FPWidgets\.(run|act)\(/.test(block));
  assert.ok(buttons.length >= 5, String(buttons.length));
  for (const { name, block } of buttons) {
    const first = block.match(/func perform\(\) async throws -> some IntentResult \{\n(.*)\n/)?.[1]?.trim();
    assert.equal(first, `FPLog.intent("${name}")`, String(name));
  }
});
