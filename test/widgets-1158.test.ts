// flowplan#1158: the instance cockpit (one instance or all of them), chat,
// next call, on this day and progress – settings, requests and what the
// Android widgets make of the instance's answers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULTS, NEWER_KINDS, normalizeConfig, OFFERED_KINDS, serverRequest, SUITE_WIDGETS } from "../src/widgets/suite";
import { closedReason, cockpitAllOf, cockpitIssueText, cockpitOf, sampleResult, suiteView, type SuiteView } from "../src/widgets/present";

const PAGE = "3f2b8c1e-7d4a-4b6e-9a1c-2e5f6a7b8c9d";
const now = Date.parse("2026-12-15T10:00:00Z");
const today = "2026-12-15";
const options = { locale: "en" as const, today, signedIn: true, now };
const root = join(__dirname, "..");
const KINDS = ["cockpit", "chat", "call", "onthisday", "progress"] as const;
const answer = (kind: string, data: Record<string, unknown>) => ({ id: "1", kind, ok: true as const, data });

test("the five widgets: names, offered, known only to newer instances", () => {
  assert.deepEqual(
    KINDS.map((kind) => SUITE_WIDGETS[kind]),
    ["FlowplanCockpit", "FlowplanChat", "FlowplanCall", "FlowplanOnThisDay", "FlowplanProgress"],
  );
  for (const kind of KINDS) {
    assert.ok(OFFERED_KINDS.includes(kind), kind);
    assert.ok(NEWER_KINDS.includes(kind), kind);
    assert.equal(closedReason(kind, 400), "outdated", kind);
  }
  // Only the cockpit is for administrators: others answer 403 as "gone".
  assert.equal(closedReason("cockpit", 403), "adminOnly");
  assert.equal(closedReason("chat", 403), "forbidden");
});

test("settings: defaults, checked values, what the instance gets", () => {
  assert.deepEqual(DEFAULTS.cockpit, { instances: "one" });
  assert.deepEqual(normalizeConfig("cockpit", { instances: "all" }), { instances: "all" });
  assert.deepEqual(normalizeConfig("cockpit", { instances: "some" }), { instances: "one" });
  // "All instances" is the app's: the instance gets {} either way.
  assert.deepEqual(serverRequest("cockpit", normalizeConfig("cockpit", { instances: "all" })), { kind: "cockpit", config: {} });

  assert.deepEqual(normalizeConfig("chat", {}), { max: 5 });
  assert.deepEqual(serverRequest("chat", normalizeConfig("chat", { max: 40 })), { kind: "chat", config: { max: 10 } });

  assert.deepEqual(normalizeConfig("call", { sources: [{ pageId: PAGE, viewId: "v1" }, { pageId: "nope" }] }), { sources: [{ pageId: PAGE, viewId: "v1" }] });
  assert.deepEqual(serverRequest("call", DEFAULTS.call), { kind: "call", config: {} });
  assert.deepEqual(serverRequest("call", normalizeConfig("call", { sources: [{ pageId: PAGE }] })), { kind: "call", config: { sources: [{ pageId: PAGE }] } });

  assert.deepEqual(DEFAULTS.onthisday, { years: [1, 2, 5], include: "both" });
  assert.deepEqual(normalizeConfig("onthisday", { years: [10, "2", 2, 0, 99, 1.5], include: "journal" }), { years: [2, 10], include: "journal" });
  assert.deepEqual(normalizeConfig("onthisday", { years: [], include: "x" }), { years: [1, 2, 5], include: "both" });
  assert.deepEqual(serverRequest("onthisday", DEFAULTS.onthisday), { kind: "onthisday", config: { years: [1, 2, 5], include: "both" } });

  assert.deepEqual(serverRequest("progress", normalizeConfig("progress", { anything: 1 })), { kind: "progress", config: {} });
});

test("cockpit: traffic light, the main problem in words, tiles with their tones", () => {
  const data = {
    state: "problem",
    problems: ["backup", "workers"],
    notices: ["quota"],
    metrics: true,
    activeNow: 14,
    signinsToday: 27,
    requestsPerMinute: 86,
    errorRate: 0.062,
    series: [0, 5, 10],
    disk: { used: 96, total: 100 },
    backup: { enabled: true, lastAt: new Date(now - 3 * 86_400_000).toISOString(), failed: false },
    quota: { share: 0.92, nearlyFull: 2, workspaces: 6 },
    version: "1.4.2",
    update: "1.5.0",
    mail: { pending: 1, failed: 3 },
    push: "ok",
    ai: { tokensToday: 48_200, budgetShare: 85 },
    security: { failedSignins: 4, openIncidents: 1, reports: 0 },
    server: { cpu: 0.95, memory: null },
    restarts: { total: 2, crashes: 1 },
  };
  const c = cockpitOf(data, now, "en");
  assert.equal(c.light, "late");
  assert.equal(c.lightLabel, "Problem");
  assert.equal(c.issue, "Backup failed");
  assert.equal(c.more, "+2 more");
  assert.deepEqual(
    c.issues.map((i) => [i.text, i.tone]),
    [
      ["Backup failed", "late"],
      ["Workers failing", "late"],
      ["2 workspaces nearly full", "warn"],
    ],
  );
  const tile = (id: string) => c.tiles.find((t) => t.id === id)!;
  assert.deepEqual(c.tiles.map((t) => t.id), ["active", "errors", "disk", "backup", "signins", "requests", "version", "mail"]);
  assert.deepEqual([tile("active").value, tile("errors").tone, tile("disk").value, tile("disk").tone], ["14", "late", "4%", "late"]);
  assert.deepEqual([tile("backup").value, tile("backup").tone], ["3 d ago", "late"]);
  assert.deepEqual([tile("version").value, tile("version").tone], ["1.4.2 → 1.5.0", "warn"]);
  assert.deepEqual([tile("mail").value, tile("mail").tone], ["3 failed", "late"]);
  const extra = c.extra.flatMap((g) => g.tiles);
  const x = (id: string) => extra.find((t) => t.id === id)!;
  // Shares as 0–1 or as a percentage.
  assert.deepEqual([x("aiBudget").value, x("aiBudget").tone], ["85%", "warn"]);
  assert.deepEqual([x("cpu").value, x("cpu").tone, x("memory").value], ["95%", "late", "–"]);
  assert.deepEqual([x("incidents").tone, x("reports").tone, x("crashes").tone], ["late", "", "warn"]);
  assert.deepEqual(c.series, [0, 5, 10]);
  // Statistics off: no live numbers, no chart.
  const off = cockpitOf({ ...data, metrics: false }, now, "en");
  assert.equal(off.active.value, "–");
  assert.deepEqual(off.series, []);
  // All fine, nothing else known: no issue line, quiet tiles.
  const fine = cockpitOf({ state: "ok", problems: [], notices: [] }, now, "en");
  assert.deepEqual([fine.light, fine.lightLabel, fine.issue, fine.more], ["good", "All fine", "", ""]);
  assert.equal(fine.tiles.find((t) => t.id === "backup")!.value, "No backup yet");
  // Unknown codes of newer instances: a general word.
  assert.equal(cockpitIssueText("newthing", true, {}, "en"), "Problem");
  assert.equal(cockpitIssueText("newthing", false, {}, "de"), "Hinweis");
});

test("cockpit: one instance through suiteView, 403 is 'Administrators only', the tap opens monitoring", () => {
  const view = suiteView("cockpit", DEFAULTS.cockpit, sampleResult("cockpit", "en", today, now), options) as Extract<SuiteView, { state: "cockpit" }>;
  assert.equal(view.state, "cockpit");
  assert.equal(view.url, "flowplan://open?path=%2F%23admin%2Fmonitoring");
  const refused = suiteView("cockpit", DEFAULTS.cockpit, { id: "1", kind: "cockpit", ok: false, status: 403, error: "" }, options);
  assert.equal(refused.state, "closed");
  assert.equal((refused as Extract<SuiteView, { state: "closed" }>).message, "Administrators only");
});

test("cockpit, all instances: one row per instance, 403 left out, the ones that need attention first", () => {
  const instances = [
    { id: "work", name: "Work", light: "#111111", dark: "#222222", result: answer("cockpit", { state: "ok", problems: [], notices: [] }) },
    { id: "club", name: "Club", light: "#333333", dark: "#444444", result: answer("cockpit", { state: "problem", problems: ["s3"], notices: [] }) },
    { id: "family", name: "Family", light: "#555555", dark: "#666666", result: { id: "1", kind: "cockpit", ok: false as const, status: 403, error: "" } },
    { id: "lab", name: "Lab", light: "#777777", dark: "#888888", result: null },
  ];
  const view = suiteView("cockpit", { instances: "all" }, null, { ...options, instances }) as Extract<SuiteView, { state: "cockpitAll" }>;
  assert.equal(view.state, "cockpitAll");
  assert.deepEqual(
    view.rows.map((r) => [r.name, r.light, r.issue]),
    [
      ["Club", "late", "S3 reports errors"],
      ["Lab", "", "Can’t be reached right now"],
      ["Work", "good", "All fine"],
    ],
  );
  assert.equal(view.headline, "Attention needed: 1");
  // Each row opens that instance's monitoring page in its own profile.
  assert.equal(view.rows[0].url, "flowplan://open?path=%2F%23admin%2Fmonitoring&profile=club");
  // Nowhere an administrator: "Administrators only"; no profile signed in: sign in.
  assert.equal((cockpitAllOf([instances[2]], "en") as Extract<SuiteView, { state: "closed" }>).reason, "adminOnly");
  assert.equal((cockpitAllOf([], "en") as Extract<SuiteView, { state: "closed" }>).reason, "signedOut");
});

test("chat: unread conversations, sender and preview; encrypted ones without text", () => {
  const view = suiteView("chat", DEFAULTS.chat, sampleResult("chat", "en", today, now), options) as Extract<SuiteView, { state: "chat" }>;
  assert.equal(view.state, "chat");
  assert.equal(view.headline, "4 unread");
  assert.deepEqual(
    view.items.map((i) => [i.title, i.line, i.encrypted]),
    [
      ["Team", "Ada: Can someone take over the retro?", false],
      // A direct conversation: no sender; encrypted: a lock, no text.
      ["Ben", "", true],
      ["Sales", "Clara: The offer is out.", false],
    ],
  );
  assert.equal(view.items[0].url, "flowplan://open?path=%2F%23chat");
  const empty = suiteView("chat", DEFAULTS.chat, answer("chat", { unread: 0, items: [] }), options) as Extract<SuiteView, { state: "chat" }>;
  assert.equal(empty.empty, "No unread messages");
  assert.equal(empty.headline, "");
});

test("call: countdown to the next one, Join opens its video address or its page", () => {
  const view = suiteView("call", DEFAULTS.call, sampleResult("call", "en", today, now), options) as Extract<SuiteView, { state: "call" }>;
  assert.equal(view.state, "call");
  assert.equal(view.next?.countdown, "in 25 min");
  assert.equal(view.next?.join, "https://zoom.us/j/0000000000");
  assert.match(view.after, /^Then: Retro · /);
  const room = suiteView(
    "call",
    DEFAULTS.call,
    answer("call", { next: { title: "Team call", start: new Date(now - 300_000).toISOString(), end: new Date(now + 1_500_000).toISOString(), joinUrl: "http://insecure.example", url: "/#chat" }, after: null }),
    options,
  ) as Extract<SuiteView, { state: "call" }>;
  assert.equal(room.next?.countdown, "Now");
  assert.equal(room.next?.join, "flowplan://open?path=%2F%23chat");
  const none = suiteView("call", DEFAULTS.call, answer("call", { next: null, after: null }), options) as Extract<SuiteView, { state: "call" }>;
  assert.equal(none.next, undefined);
  assert.equal(none.empty, "No calls coming up");
});

test("on this day: grouped by years ago, the most recent first; a friendly empty state", () => {
  const view = suiteView("onthisday", DEFAULTS.onthisday, sampleResult("onthisday", "de", today, now), { ...options, locale: "de" }) as Extract<SuiteView, { state: "onthisday" }>;
  assert.equal(view.state, "onthisday");
  assert.deepEqual(view.groups.map((g) => g.label), ["Vor 1 Jahr", "Vor 2 Jahren", "Vor 5 Jahren"]);
  assert.equal(view.date, "15. Dezember");
  const empty = suiteView("onthisday", DEFAULTS.onthisday, answer("onthisday", { date: today, items: [] }), options) as Extract<SuiteView, { state: "onthisday" }>;
  assert.deepEqual(empty.groups, []);
  assert.match(empty.empty, /next year/);
});

test("progress: done of planned as a ring, the streak", () => {
  const view = suiteView("progress", DEFAULTS.progress, sampleResult("progress", "en", today, now), options) as Extract<SuiteView, { state: "progress" }>;
  assert.deepEqual([view.value, view.share, view.label, view.streak, view.best], ["3/5", 0.6, "done today", "6-day streak", "Best: 14 days"]);
  const nothing = suiteView("progress", DEFAULTS.progress, answer("progress", { done: 0, planned: 0, streak: 0, best: 0 }), options) as Extract<SuiteView, { state: "progress" }>;
  assert.deepEqual([nothing.share, nothing.label, nothing.streak], [0, "Nothing planned today", ""]);
  const more = suiteView("progress", DEFAULTS.progress, answer("progress", { done: 7, planned: 5 }), options) as Extract<SuiteView, { state: "progress" }>;
  assert.equal(more.share, 1);
});

test("iOS: the five widgets with their families, Profile and Colors, all instances from every profile", () => {
  const widgets = readFileSync(join(root, "plugins/widget-suite/ios/SuiteWidgets.swift"), "utf8");
  const families = (kind: string) => {
    const block = widgets.slice(widgets.indexOf(`kind: "${kind}"`) - 400, widgets.indexOf(`kind: "${kind}"`));
    return block.match(/static let families: \[WidgetFamily\] = \[([^\]]*)\]/)?.[1];
  };
  assert.equal(families("FlowplanCockpit"), ".systemSmall, .systemMedium, .systemLarge, .systemExtraLarge");
  assert.equal(families("FlowplanChat"), ".systemSmall, .systemMedium, .systemLarge");
  assert.equal(families("FlowplanCall"), ".systemSmall, .systemMedium, .accessoryRectangular, .accessoryInline");
  assert.equal(families("FlowplanOnThisDay"), ".systemMedium, .systemLarge");
  assert.equal(families("FlowplanProgress"), ".systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline");
  for (const name of ["FPCockpitWidget()", "FPChatWidget()", "FPCallWidget()", "FPOnThisDayWidget()", "FPProgressWidget()"]) assert.ok(widgets.includes(name), name);
  const provider = readFileSync(join(root, "plugins/widget-suite/ios/SuiteProvider.swift"), "utf8");
  assert.match(provider, /\(kind == "status" \|\| kind == "cockpit"\) && status == 403/);
  assert.match(provider, /if configuration\.allProfiles \{\s*return await allInstances\(configuration\)/);
  // 403 leaves an instance out; every profile asked with its own session.
  assert.match(provider, /if !result\.ok && result\.status == 403 \{ return FPInstanceAnswer\(index: index, row: nil/);
  assert.match(provider, /FPRequest\(kind: request\.kind, config: request\.config, profile: info\.id\)/);
  // The screenshots draw every new widget.
  const fixtures = readFileSync(join(root, "tools/widget-snapshots/Fixtures.swift"), "utf8");
  for (const kind of KINDS) assert.match(fixtures, new RegExp(`kind: "${kind}"`), kind);
});

test("Android: the five in the picker with their smallest sizes; all instances ask every profile", () => {
  const config = readFileSync(join(root, "app.config.ts"), "utf8");
  for (const [name, cells, min] of [
    ["FlowplanCockpit", "[2, 2]", "[110, 110]"],
    ["FlowplanChat", "[4, 2]", "[180, 110]"],
    ["FlowplanCall", "[2, 2]", "[110, 110]"],
    ["FlowplanOnThisDay", "[4, 2]", "[250, 110]"],
    ["FlowplanProgress", "[2, 2]", "[110, 110]"],
  ])
    assert.ok(config.includes(`["${name}", ${cells}, ${min}]`), name);
  const suite = readFileSync(join(root, "src/native/suite.ts"), "utf8");
  assert.match(suite, /everywhere\.map\(\(w\) => \(\{ id: `\$\{w\.id\}:all`, kind: "cockpit" as const, config: \{\} \}\)\)/);
  assert.match(suite, /readAnswers\(p\.id\)\[`\$\{widgetId\}:all`\]/);
});
