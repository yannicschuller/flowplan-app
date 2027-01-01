// The Apple Watch app (flowplan#1471): the phone's side of pairing
// (src/watch.ts), the texts of the watch's Swift, and what the config
// plugin and the release setup add. The Swift itself is compiled only by
// Xcode (build.yml); here its contract with the phone and the instance is
// checked by reading it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import config from "../app.config";
import { call, type Connection } from "../src/widgets/api";
import { sha256Base64Js, sha256HexJs } from "../src/sha256-js";
import { toBase64Url } from "../src/approval-key";
import { PROFILE_KEYS } from "../src/profiles";
import {
  connectWatch,
  isUuid,
  listedWatches,
  parseTokenAnswer,
  parseWatchInfo,
  parseWatchRecord,
  revokeWatch,
  serializeWatchRecord,
  tokenRequest,
  watchApprovalKey,
  watchIdFor,
  watchProfiles,
  watchStatus,
  type WatchInfo,
} from "../src/watch";

const root = join(import.meta.dirname, "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");
const sha256Hex = async (value: string) => sha256HexJs(value);
const sha256Base64 = async (value: string) => sha256Base64Js(value);
const random = (bytes: number) => Uint8Array.from({ length: bytes }, (_, i) => (i * 37 + 11) & 0xff);
const connection: Connection = { server: "https://flow.example", token: "fpd_phone", lang: "de" };
const info: WatchInfo = { installation: "8D2C4A1B-0F3E-4C55-9A77-1E2B3C4D5E6F", name: "Yannics Apple Watch", model: "Apple Watch", appVersion: "1.5.0", profiles: [] };

type Seen = { url: string; method?: string; headers: Record<string, string>; body?: unknown };
function fakeFetch(status: number, body: unknown, seen: Seen[] = []) {
  return async (url: string, init: { method?: string; headers: Record<string, string>; body?: string | FormData }) => {
    seen.push({ url, method: init.method, headers: init.headers, body: typeof init.body === "string" ? JSON.parse(init.body) : undefined });
    return { status, ok: status >= 200 && status < 300, json: async () => body };
  };
}

test("the watchId is a UUID, stable per installation and profile, different per profile", async () => {
  const a = await watchIdFor(info.installation, "main", sha256Hex);
  assert.ok(isUuid(a), a);
  assert.equal(a[14], "5");
  assert.match(a[19], /[89ab]/);
  assert.equal(await watchIdFor(info.installation, "main", sha256Hex), a);
  assert.notEqual(await watchIdFor(info.installation, "work", sha256Hex), a);
  assert.notEqual(await watchIdFor("11111111-2222-3333-4444-555555555555", "main", sha256Hex), a);
});

test("the approval key: a 43-character secret for the watch, its SHA-256 (base64url) for the instance", async () => {
  const key = await watchApprovalKey(random, sha256Base64);
  assert.match(key.secret, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(key.approvalKey, toBase64Url(sha256Base64Js(key.secret)));
  assert.notEqual(key.approvalKey, key.secret);
});

test("connecting: POST /api/watch/token with the profile's device token; the token goes to the watch, never into the record", async () => {
  const seen: Seen[] = [];
  const answer = { id: "w-entry-1", token: "fpw_abcdefghijklmnopqrstuvwxyz012345", scopes: ["tasks.read"], approvals: true, createdAt: 1766300000000 };
  const outcome = await connectWatch({ connection, profileId: "main", info, fallbackName: "Apple Watch", call, fetcher: fakeFetch(200, answer, seen), sha256Hex, sha256Base64, random, now: 5 });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].method, "POST");
  assert.equal(seen[0].url, "https://flow.example/api/watch/token?lang=de");
  assert.equal(seen[0].headers.Authorization, "Bearer fpd_phone");
  const body = seen[0].body as Record<string, unknown>;
  assert.equal(body.watchId, await watchIdFor(info.installation, "main", sha256Hex));
  assert.equal(body.platform, "watchos");
  assert.equal(body.name, "Yannics Apple Watch");
  assert.match(String(body.approvalKey), /^[A-Za-z0-9_-]{43}$/);
  assert.ok(outcome.ok);
  if (!outcome.ok) return;
  assert.deepEqual(outcome.record, { entry: "w-entry-1", installation: info.installation, name: "Yannics Apple Watch", at: 5 });
  assert.ok(!JSON.stringify(outcome.record).includes("fpw_"));
  assert.equal(outcome.pairing.token, answer.token);
  assert.equal(outcome.pairing.server, connection.server);
  assert.equal(outcome.pairing.profile, "main");
  // The secret's verifier is what the instance got.
  assert.equal(toBase64Url(sha256Base64Js(outcome.pairing.approvalSecret ?? "")), body.approvalKey);
});

test("connecting: without registered approvals the watch gets no secret; refusals say why", async () => {
  const noApprovals = { id: "w2", token: "fpw_abcdefghijklmnopqrstuvwxyz012345", scopes: [], approvals: false, createdAt: 1 };
  const outcome = await connectWatch({ connection, profileId: "main", info, fallbackName: "Apple Watch", call, fetcher: fakeFetch(200, noApprovals), sha256Hex, sha256Base64, random });
  assert.ok(outcome.ok && outcome.pairing.approvalSecret === undefined);
  const reason = async (status: number) => {
    const result = await connectWatch({ connection, profileId: "main", info, fallbackName: "x", call, fetcher: fakeFetch(status, { error: "nope" }), sha256Hex, sha256Base64, random });
    return result.ok ? "ok" : result.reason;
  };
  assert.equal(await reason(401), "signedOut");
  assert.equal(await reason(404), "unsupported");
  assert.equal(await reason(409), "tooMany");
  assert.equal(await reason(429), "rateLimited");
  assert.equal(await reason(500), "failed");
  // A token of another kind (a device or personal token) is never handed on.
  const wrong = await connectWatch({ connection, profileId: "main", info, fallbackName: "x", call, fetcher: fakeFetch(200, { id: "x", token: "fpd_notawatchtoken000000000" }), sha256Hex, sha256Base64, random });
  assert.equal(wrong.ok, false);
});

test("the token answer and the watch's report are checked", () => {
  assert.equal(parseTokenAnswer({ id: "a", token: "fp_personal0000000000000" }), null);
  assert.equal(parseTokenAnswer({ token: "fpw_abcdefghijklmnopqrst" }), null);
  assert.ok(parseTokenAnswer({ id: "a", token: "fpw_abcdefghijklmnopqrst" }));
  assert.equal(parseWatchInfo({ installation: "x" }), null);
  const parsed = parseWatchInfo({ installation: info.installation, name: "A\nB", model: 3, profiles: ["main", "../evil", 7] });
  assert.deepEqual(parsed, { installation: info.installation, name: "A B", model: "", appVersion: "", profiles: ["main"] });
  assert.deepEqual(tokenRequest({ ...info, name: "" }, "id", null, "Apple Watch"), { watchId: "id", name: "Apple Watch", model: "Apple Watch", platform: "watchos", appVersion: "1.5.0" });
});

test("the record keeps the entry's id only, and goes with the profile", () => {
  const record = { entry: "w1", installation: info.installation, name: "W", at: 3 };
  assert.deepEqual(parseWatchRecord(serializeWatchRecord(record)), record);
  assert.equal(parseWatchRecord("{"), null);
  assert.equal(parseWatchRecord(JSON.stringify({ installation: "x" })), null);
  // A PROFILE_KEYS entry: forgetInstance (signing out, removing) takes it along.
  assert.ok((PROFILE_KEYS as readonly string[]).includes("watch"));
});

test("where a profile's watch stands", () => {
  const record = { entry: "w1", installation: info.installation, name: "W", at: 3 };
  const base = { available: true, info: { ...info, profiles: ["main"] }, record, profileId: "main", listed: ["w1"] };
  assert.equal(watchStatus({ ...base, available: false }), "unavailable");
  assert.equal(watchStatus({ ...base, record: null }), "none");
  assert.equal(watchStatus(base), "paired");
  assert.equal(watchStatus({ ...base, info: { ...info, profiles: [] } }), "sending");
  assert.equal(watchStatus({ ...base, listed: ["other"] }), "revoked");
  assert.equal(watchStatus({ ...base, listed: null }), "paired");
  // Another watch than the one the profile was connected to.
  assert.equal(watchStatus({ ...base, info: { ...info, installation: "AAAAAAAA-0000-0000-0000-000000000000", profiles: ["main"] } }), "none");
  assert.deepEqual(listedWatches({ watches: [{ id: "a" }, { id: 3 }, null] }), ["a"]);
  assert.equal(listedWatches({}), null);
});

test("disconnecting: DELETE /api/watch/token?id=… with the device token; gone or signed out counts as done", async () => {
  const seen: Seen[] = [];
  const record = { entry: "w 1", installation: info.installation, name: "W", at: 3 };
  assert.equal(await revokeWatch(connection, record, call, fakeFetch(200, { ok: true, removed: true }, seen)), true);
  assert.equal(seen[0].method, "DELETE");
  assert.equal(seen[0].url, "https://flow.example/api/watch/token?id=w%201&lang=de");
  assert.equal(seen[0].headers.Authorization, "Bearer fpd_phone");
  assert.equal(await revokeWatch(connection, record, call, fakeFetch(401, {})), true);
  assert.equal(await revokeWatch(connection, record, call, fakeFetch(404, {})), true);
  assert.equal(await revokeWatch(connection, record, call, fakeFetch(500, {})), false);
});

test("the profiles for the watch carry no tokens", () => {
  const state = { active: "main", profiles: [{ id: "main", name: "Home", server: "https://a.example" }, { id: "work", name: "Work", server: "https://b.example" }] } as unknown as Parameters<typeof watchProfiles>[0];
  const list = watchProfiles(state, () => ({ light: "#111111", dark: "#222222" }), "de", (id) => (id === "work" ? [{ name: "CF-Access-Client-Id", value: "x" }] : []));
  assert.deepEqual(list[0], { id: "main", name: "Home", color: "#111111", colorDark: "#222222", active: true, server: "https://a.example", lang: "de" });
  assert.deepEqual(list[1].headers, { "CF-Access-Client-Id": "x" });
  assert.ok(!JSON.stringify(list).includes("fpd_"));
  assert.ok(list.every((p) => !("token" in p)));
});

test("nothing of end-to-end encrypted spaces reaches the watch", () => {
  assert.match(read("plugins/watch/shared/WatchShared.swift"), /filter \{ \$0\.encrypted != true \}/);
  assert.doesNotMatch(read("src/bridge-script.ts"), /watchTitles/);
  assert.doesNotMatch(read("modules/flowplan-native/ios/FlowplanWatchBridge.swift"), /decrypted|fillIn/);
});

// ---- the watch's Swift: texts ----

const { swiftKeys, shortcutPhrases } = require("../plugins/widget-suite/swift-keys") as {
  swiftKeys: (source: string) => Set<string>;
  shortcutPhrases: (source: string) => Set<string>;
};
const watchStrings = require("../plugins/watch/strings") as {
  localizable: (lang: string) => Record<string, string>;
  shortcuts: (lang: string) => Record<string, string>;
  infoPlist: (lang: string) => Record<string, string>;
  phrases: Record<string, Record<string, string>>;
};
const watchSwift = [
  ...readdirSync(join(root, "plugins/watch/app")).map((f) => `plugins/watch/app/${f}`),
  ...readdirSync(join(root, "plugins/watch/widgets")).map((f) => `plugins/watch/widgets/${f}`),
  "plugins/watch/shared/WatchShared.swift",
].filter((f) => f.endsWith(".swift"));
const placeholders = (text: string) => [...text.matchAll(/%(?:\d+\$)?[@dfs]|\$\{applicationName\}/g)].map((m) => m[0]).sort();

test("every text of the watch's Swift is in German and English, with the same placeholders", () => {
  const de = JSON.parse(read("plugins/watch/locales/de.json")) as Record<string, string>;
  const missing: string[] = [];
  for (const file of watchSwift)
    for (const key of swiftKeys(read(file))) {
      if (!de[key]?.trim()) missing.push(`de: ${key} (${file})`);
      for (const lang of ["de", "en", "fr"]) {
        const text = watchStrings.localizable(lang)[key];
        if (!text) missing.push(`${lang}: ${key}`);
        else assert.deepEqual(placeholders(text), placeholders(key), `${lang}: ${key}`);
      }
    }
  assert.deepEqual(missing, []);
});

test("the watch's Siri phrases name the app in every language; the permission texts are there", () => {
  const used = shortcutPhrases(read("plugins/watch/app/WatchIntents.swift"));
  assert.ok(used.size >= 6);
  for (const phrase of used) {
    assert.ok(phrase in watchStrings.phrases, `phrase not in the catalogue: ${phrase}`);
    for (const lang of ["de", "en", "fr"]) assert.ok(watchStrings.shortcuts(lang)[phrase]?.includes("${applicationName}"), `${lang}: ${phrase}`);
  }
  for (const lang of ["de", "en"]) {
    const plist = watchStrings.infoPlist(lang);
    assert.ok(plist.NSHealthUpdateUsageDescription?.trim(), lang);
    assert.ok(plist.NSHealthShareUsageDescription?.trim(), lang);
    assert.ok(plist.NSMicrophoneUsageDescription?.trim(), lang);
  }
  // Write only: Apple still wants the reading text with HealthKit (ITMS-90683); it says that nothing is read.
  assert.match(watchStrings.infoPlist("en").NSHealthShareUsageDescription, /never reads/);
});

// ---- the watch's Swift: contract with the phone and the instance ----

test("the watch speaks the instance's API exactly (docs/specs/watch.md)", () => {
  const api = read("plugins/watch/app/WatchAPI.swift");
  for (const path of ['"/api/watch/snapshot"', '"/api/watch/actions"', '"/api/watch/audio"', '"/api/watch/token"']) assert.ok(api.includes(path), path);
  assert.match(api, /If-None-Match/);
  assert.match(api, /name=\\"file\\"/);
  const model = read("plugins/watch/app/WatchModel.swift");
  for (const type of ["task.done", "task.postpone", "capture", "timer.start", "timer.stop", "focus.start", "focus.stop", "chat.reply", "mention.reply", "mention.read", "approval.answer", "journal.answer", "habit.tick", "quick.set"])
    assert.ok(model.includes(`.make("${type}"`), type);
  // At most 25 actions per request, each with its clientId.
  assert.match(model, /by: 25/);
  assert.match(read("plugins/watch/app/WatchStore.swift"), /out\["clientId"\] = clientId/);
  // "Approve" never through the phone (it checks the phone's own key).
  assert.match(read("plugins/watch/app/WatchStore.swift"), /type == "approval\.answer" && \(fields\["approve"\] as\? Bool\) == true/);
});

test("phone and watch share one set of message keys; each profile only with its own session", () => {
  const bridge = read("modules/flowplan-native/ios/FlowplanWatchBridge.swift");
  const connector = read("plugins/watch/app/WatchConnector.swift");
  const model = read("plugins/watch/app/WatchModel.swift");
  for (const kind of ["FPWatchKind.snapshot", "FPWatchKind.actions"]) {
    assert.ok(bridge.includes(kind), kind);
    assert.ok(model.includes(kind), kind);
  }
  for (const kind of ["FPWatchKind.pair", "FPWatchKind.unpair"]) {
    assert.ok(bridge.includes(kind), kind);
    assert.ok(connector.includes(kind), kind);
  }
  // Never the active profile's session in place of the asked one.
  assert.match(bridge, /session\.profile == profile/);
  // A token for an instance never goes to another address.
  assert.ok(/credential\.server != profile\.server \{[^}]*forget\(profile\.id\)/.test(connector));
  // Tokens in the watch's keychain, this device only.
  assert.match(read("plugins/watch/app/WatchStore.swift"), /kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly/);
  assert.match(read("plugins/watch/app/WatchStore.swift"), /kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly/);
  // The complications never ask an instance.
  assert.doesNotMatch(read("plugins/watch/widgets/WatchComplications.swift"), /URLSession|FWAPI/);
  assert.match(read("modules/flowplan-native/expo-module.config.json"), /"FlowplanWatchModule"/);
});

test("Apple Health: write only, off until switched on", () => {
  const health = read("plugins/watch/app/WatchHealth.swift");
  assert.match(health, /requestAuthorization\(toShare: \[mindful\], read: \[\]\)/);
  assert.match(health, /UserDefaults\.standard\.bool\(forKey: onKey\)/);
  assert.doesNotMatch(health, /HKSampleQuery|HKStatisticsQuery|HKAnchoredObjectQuery/);
});

test("Double Tap, complications and the Smart Stack", () => {
  const app = read("plugins/watch/app/FlowplanWatchApp.swift");
  assert.match(app, /handGestureShortcut\(\.primaryAction\)/);
  assert.match(read("plugins/watch/app/WatchTodayView.swift"), /\.fwPrimaryAction\(primary\)/);
  const widgets = read("plugins/watch/widgets/WatchComplications.swift");
  for (const family of [".accessoryCircular", ".accessoryRectangular", ".accessoryInline", ".accessoryCorner"]) assert.ok(widgets.includes(family), family);
  assert.match(widgets, /TimelineEntryRelevance/);
  assert.equal((widgets.match(/StaticConfiguration\(/g) ?? []).length, 4);
});

// ---- the targets ----

const plugin = require("../plugins/with-watch") as {
  APP: string;
  WIDGETS: string;
  appInfoPlist: (o: { appGroup: string; companion: string }) => string;
  appEntitlements: (group: string) => string;
  appSources: () => [string, string][];
  widgetSources: () => [string, string][];
};

test("the watch app: companion of the iPhone app, in the App Group, HealthKit, its sources", () => {
  const info = plugin.appInfoPlist({ appGroup: "group.app.flowplan.mobile", companion: "app.flowplan.mobile" });
  assert.match(info, /<key>WKCompanionAppBundleIdentifier<\/key>\s*<string>app\.flowplan\.mobile<\/string>/);
  assert.match(info, /<key>WKApplication<\/key>\s*<true\/>/);
  assert.match(info, /NSHealthUpdateUsageDescription/);
  assert.match(info, /NSHealthShareUsageDescription/);
  const entitlements = plugin.appEntitlements("group.app.flowplan.mobile");
  assert.match(entitlements, /com\.apple\.developer\.healthkit/);
  assert.match(entitlements, /group\.app\.flowplan\.mobile/);
  const sources = plugin.appSources().map(([name]) => name);
  assert.ok(sources.includes("WatchProtocol.swift") && sources.includes("WatchShared.swift") && sources.includes("FlowplanWatchApp.swift"));
  assert.deepEqual(plugin.widgetSources().map(([name]) => name).sort(), ["WatchComplications.swift", "WatchShared.swift"]);
});

test("app.config.ts: the watch plugin runs after the widget suite; personal builds leave it out", () => {
  const names = (config.plugins ?? []).map((p) => (Array.isArray(p) ? p[0] : p));
  const watch = names.indexOf("./plugins/with-watch");
  assert.ok(watch >= 0);
  assert.ok(watch < names.indexOf("./plugins/with-intents") && watch < names.indexOf("./plugins/with-widget-suite"));
  const entry = (config.plugins ?? []).find((p) => Array.isArray(p) && p[0] === "./plugins/with-watch") as [string, Record<string, string>];
  assert.equal(entry[1].bundleIdentifier, `${config.ios?.bundleIdentifier}.watchkitapp`);
  assert.equal(entry[1].appGroup, `group.${config.ios?.bundleIdentifier}`);
  assert.match(read("app.config.ts"), /const WATCH = WIDGETS && !PERSONAL && process\.env\.FLOWPLAN_WATCH !== "0";/);
});

test("fastlane registers the watch's App IDs and profiles; the simulator build has no -sdk", () => {
  const fastfile = read("fastlane/Fastfile");
  assert.match(fastfile, /target: "FlowplanWatch", bundle_id: WATCH_ID, name: "Flowplan Watch", capabilities: %w\[APP_GROUPS HEALTHKIT\]/);
  assert.match(fastfile, /target: "FlowplanWatchWidgets", bundle_id: WATCH_WIDGETS_ID/);
  assert.match(fastfile, /WATCH_WIDGETS_ID = "#\{WATCH_ID\}\.complications"/);
  const build = read(".github/workflows/build.yml");
  assert.ok(!/\n\s+-sdk iphonesimulator/.test(build));
  assert.ok(!read("package.json").includes("-sdk iphonesimulator"));
});

// The body of one of the model's functions.
const modelBody = (name: string) => {
  const model = read("plugins/watch/app/WatchModel.swift");
  const start = model.indexOf(`func ${name}(`);
  assert.ok(start >= 0, name);
  return model.slice(start, model.indexOf("\n  }\n", start));
};

test("a refresh without a connection does not end the watch's background refreshes", () => {
  // Planned before the first way out: no profile yet, no answer, an answer it cannot read.
  const load = modelBody("load").split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("//"));
  assert.equal(load[1], "FWBackground.schedule()");
  const app = read("plugins/watch/app/FlowplanWatchApp.swift");
  assert.match(app, /\.backgroundTask\(\.appRefresh\(FWBackground\.task\)\) \{\s*await FWModel\.shared\.refresh\(\)/);
});

test("a task ticked while the watch refreshes stays ticked; one the instance refused comes back", () => {
  // Every action counts, in the same step in which it is queued.
  const perform = modelBody("perform");
  assert.match(perform, /FWQueue\.add\(action, profile: id\)\s*pending = FWQueue\.count\(id\)\s*performed \+= 1/);
  // After it a refresh of its own: one already running may have asked before.
  assert.match(perform, /await flush\(\)\s*(\/\/[^\n]*\s*)?if let running = refreshing \{ await running\.value \}\s*await refresh\(\)/);
  // A refresh that is through makes room before those who wait for it go on, else they would wait for the same one again.
  assert.match(modelBody("refresh"), /await self\.load\(\)\s*(\/\/[^\n]*\s*)?self\.refreshing = nil\s*\}\s*refreshing = task\s*await task\.value$/);
  // What the refresh knows is noted before it sends and asks; an older answer is neither drawn nor kept.
  const load = modelBody("load");
  assert.ok(load.indexOf("let known = performed") > 0 && load.indexOf("let known = performed") < load.indexOf("await flush()"));
  const fresh = load.slice(load.indexOf("case 200:"), load.indexOf("case 304:"));
  assert.ok(fresh.indexOf("guard known == performed else") > 0 && fresh.indexOf("guard known == performed else") < fresh.indexOf("FWCache.save("));
  assert.ok(fresh.indexOf("FWCache.save(") < fresh.indexOf("apply(next)"));
  // Unchanged: the kept snapshot in place of what a refused action drew, but not while one waits.
  const unchanged = load.slice(load.indexOf("case 304:"), load.indexOf("case 401:"));
  assert.match(unchanged, /if known == performed, pending == 0, let kept = FWCache\.snapshot\(id\), kept != snapshot \{ apply\(kept\) \}/);
  assert.match(read("plugins/watch/shared/WatchShared.swift"), /struct FWSnapshot: Codable, Equatable/);
});

test("the watch says saved or sent only once the instance took it, else what it waits for or why it was refused", () => {
  const model = read("plugins/watch/app/WatchModel.swift");
  const outcome = model.slice(model.indexOf("func outcome("), model.indexOf("/// Sends the queue."));
  assert.match(outcome, /if let reason = refusals\[clientId\] \{ return \.refused\(reason\) \}/);
  assert.match(outcome, /FWQueue\.all\(\$0\)\.contains \{ \$0\.clientId == clientId \}/);
  // Out of the queue is not taken: the iPhone may disconnect the profile
  // meanwhile, and its queue goes with it. Only the instance's "ok" counts.
  assert.match(outcome, /if taken\.contains\(clientId\) \{ return \.done \}/);
  assert.equal(outcome.split(".done").length, 2, "nothing else is done");
  assert.match(outcome, /return waits \? \.waiting : \.refused\(L\("Connect the watch in Flowplan on your iPhone first\."\)\)/);
  assert.match(read("plugins/watch/app/WatchConnector.swift"), /func forget\(_ profile: String\) \{[^}]*FWQueue\.clear\(profile\)/);
  // Both ways out of the queue without the instance taking it leave a reason, before the action goes.
  const send = model.slice(model.indexOf("private func send("), model.indexOf("// MARK: ", model.indexOf("private func send(")));
  assert.ok(send.indexOf("refusals[action.clientId] = Self.message(answer)") < send.indexOf("FWQueue.remove(Set(batch.map"));
  assert.match(send, /if Self\.isFinal\(status\) \{ refusals\[clientId\] = error \?\? /);
  assert.ok(send.indexOf("refusals[clientId] = ") < send.indexOf("FWQueue.remove(settled"));
  assert.match(send, /let ok = \(result\["ok"\] as\? Bool\) == true\n[^\n]*\n\s*if ok \{ taken\.insert\(clientId\) \}/);
  assert.equal(model.split("taken.insert(").length, 2);
  // The screens show what the model says, for what was saved then, and until the next text.
  const capture = read("plugins/watch/app/WatchCaptureView.swift");
  assert.match(capture, /FWOutcomeLine\(clientId: saved, done: savedAs == "task" \? L\("Task saved\."\) : L\("Saved to the inbox\."\)\)/);
  assert.match(read("plugins/watch/app/WatchChatView.swift"), /FWOutcomeLine\(clientId: sent, done: L\("Sent\."\)\)/);
  for (const [file, line] of [
    ["WatchCaptureView", "saved = nil"],
    ["WatchChatView", "sent = nil"],
  ])
    assert.match(read(`plugins/watch/app/${file}.swift`), new RegExp(`\\.onChange\\(of: text\\) \\{ _, now in\\s*if !now\\.isEmpty \\{ ${line} \\}`));
});

test("Siri on the watch waits a few seconds for the instance and says done only then, else that it will be sent or why it was refused", () => {
  const intents = read("plugins/watch/app/WatchIntents.swift");
  const model = read("plugins/watch/app/WatchModel.swift");
  // A second caller of flush() (the iPhone comes near while Siri's task is
  // sent) waits for the first one's send. That one ends the wait itself, still
  // on the main actor: cleared after "await task.value", the second could go
  // on first and ask the finished send without end, and Siri never answered.
  const flush = model.slice(model.indexOf("func flush()"), model.indexOf("private func send("));
  assert.match(flush, /while let running = flushing \{ await running\.value \}/);
  assert.match(flush, /let task = Task \{\s*await self\.send\(\)\s*self\.flushing = nil\s*\}\s*flushing = task\s*await task\.value\s*\}/);
  // The same source as the screens, asked for a few seconds: Siri gives an intent up after some more.
  const settled = model.slice(model.indexOf("func settled("), model.indexOf("/// Sends the queue."));
  const seconds = Number(/within seconds: TimeInterval = (\d+)\) async -> FWOutcome/.exec(settled)?.[1]);
  assert.ok(seconds >= 2 && seconds <= 8, String(seconds));
  assert.match(settled, /while case \.waiting = outcome\(clientId\), Date\(\) < end, !Task\.isCancelled \{\s*try\? await Task\.sleep\(/);
  assert.match(settled, /\}\s*return outcome\(clientId\)\s*\}/);
  // A start by Siri may bring another profile from the phone meanwhile: what
  // waits in the first one's queue is not "done".
  const outcome = model.slice(model.indexOf("func outcome("), model.indexOf("func settled("));
  assert.match(outcome, /profiles\.map\(\\\.id\)\.contains \{/);
  assert.doesNotMatch(outcome, /profileId/);

  const answer = intents.slice(intents.indexOf("private func answer("), intents.indexOf("struct FWNewTaskIntent"));
  assert.match(answer, /switch await FWModel\.shared\.settled\(clientId\) \{/);
  assert.match(answer, /case \.done: return dialog\n/);
  assert.match(answer, /case \.waiting: return "Will be sent when connected\."\n/);
  assert.match(answer, /case \.refused\(let reason\): throw FWIntentError\.refused\(reason\)\n/);
  assert.match(intents, /case \.nothing\(let message\), \.refused\(let message\): return "\\\(message\)"/);
  // Everything that is queued is answered so, and nothing else says it is done.
  const actions = ["capture(clean, target: \"task\")", "capture(clean, target: \"inbox\")", "doneNext()", "startTimer(recent)", "stopTimer()", "startFocus(minutes: minutes)"];
  const performs = intents.split("func perform()").slice(1);
  assert.equal(performs.length, actions.length);
  for (const [at, action] of actions.entries()) {
    const body = performs[at];
    assert.ok(body.includes(`model.${action}`), action);
    assert.match(body, /let said = try await answer\((?:model\.|next\.clientId)[^\n]*, dialog: "[^\n]*"\)\n\s*return \.result\(dialog: said\)/, action);
  }
  assert.deepEqual([...intents.matchAll(/\.result\(dialog: ([^\n]*)\)/g)].map((each) => each[1]).filter((dialog) => dialog !== "said"), ['"The timer is running"']);
  for (const action of ["done(_ task: FWTask)", "startTimer(_ recent: FWRecentTimer)", "stopTimer()", "startFocus(minutes: Int, breakMinutes: Int = 5)"]) assert.ok(model.includes(`@discardableResult\n  func ${action} -> String? {`), action);
});

test("the watch: a recording that cannot start says so; what goes on on the iPhone says how", () => {
  const capture = read("plugins/watch/app/WatchCaptureView.swift");
  const begin = capture.slice(capture.indexOf("private func begin()"), capture.indexOf("nonisolated", capture.indexOf("private func begin()")));
  // Refused by the recorder, and an error: other apps get their sound back.
  assert.equal(begin.match(/failed = true\s*try\? session\.setActive\(false\)/g)?.length, 2);
  assert.match(begin, /^private func begin\(\) \{\s*failed = false/);
  assert.match(capture, /if recorder\.failed \{\s*Text\(L\("The recording could not start\./);
  const app = read("plugins/watch/app/FlowplanWatchApp.swift");
  assert.match(app.slice(app.indexOf("struct FWOpenOnPhone")), /L\("Open the app switcher on your iPhone to continue\."\)/);
  assert.match(read("plugins/watch/app/WatchMoreViews.swift"), /journal\.encrypted == true \{\s*Label\(L\("Encrypted: write on your iPhone\."\), systemImage: "lock"\)/);
});
