// The Android widgets' trees, built with react-native-android-widget's own
// builder as on the phone: it calls each component and cannot take one that
// renders nothing (flowplan#1634: "My day", "Time this week", "Inbox" and
// "Journal" never showed their data, a hint without a text rendered null).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { SUITE_KINDS } from "../src/widgets/suite";
import { sampleConfig, sampleExtras, sampleResult, suiteView, type SuiteView } from "../src/widgets/present";
import { actionMarks, emptyActions, tapItem, tapped } from "../src/widgets/actions";
import { adminLiveWidget, adminStatusWidget, adminStorageWidget } from "../src/admin";
import { inboxWidget, tasksWidget } from "../src/summary";
import { buildWidgetTree, legacy, renderSuite, type Tree } from "./android-widget-tree";

const root = join(__dirname, "..");
const now = Date.parse("2026-11-20T10:00:00Z");
const today = "2026-11-20";
const options = { locale: "en" as const, today, signedIn: true, now };
const SIZES = [
  { width: 160, height: 160 },
  { width: 320, height: 160 },
  { width: 320, height: 400 },
  { width: 600, height: 420 },
];
const texts = (tree: Tree): string[] => [...(tree.type === "TextWidget" ? [String(tree.props.text)] : []), ...(tree.children ?? []).flatMap(texts)];
const build = (drawn: { light: unknown; dark: unknown }) => [buildWidgetTree(drawn.light), buildWidgetTree(drawn.dark)];

function draw(view: SuiteView, label: string) {
  for (const size of SIZES)
    try {
      build(renderSuite(view, size, 7));
    } catch (error) {
      assert.fail(`${label} at ${size.width}x${size.height}: ${(error as Error).message}`);
    }
}

test("every configurable widget builds with its data and without a hint, in every size", () => {
  for (const kind of SUITE_KINDS) {
    const base = { ...options, extras: sampleExtras(kind, "en", today, now) };
    const view = suiteView(kind, sampleConfig(kind), sampleResult(kind, "en", today, now), base);
    assert.notEqual(view.state, "closed", kind);
    assert.ok(!("notice" in view && view.notice), `${kind}: the normal state has no hint`);
    draw(view, kind);
    // With the footer: fresh, and old.
    draw(suiteView(kind, sampleConfig(kind), sampleResult(kind, "en", today, now), { ...base, fetchedAt: now - 60_000 }), `${kind}, updated`);
    draw(suiteView(kind, sampleConfig(kind), sampleResult(kind, "en", today, now), { ...base, fetchedAt: now - 7_200_000 }), `${kind}, old`);
    // Before the first answer, and signed out.
    draw(suiteView(kind, sampleConfig(kind), null, options), `${kind}, no answer`);
    draw(suiteView(kind, sampleConfig(kind), null, { ...options, signedIn: false }), `${kind}, signed out`);
  }
});

test("the widgets of flowplan#1634 show their data; a hint shows when there is one", () => {
  for (const kind of ["myday", "time", "inbox", "journal"] as const) {
    const view = suiteView(kind, sampleConfig(kind), sampleResult(kind, "en", today, now), { ...options, extras: sampleExtras(kind, "en", today, now) });
    const plain = texts(build(renderSuite(view, SIZES[2], 7))[0]);
    assert.ok(plain.length > 3, `${kind}: ${plain.join(" | ")}`);
    const hinted = texts(build(renderSuite({ ...view, notice: "Not saved" } as SuiteView, SIZES[2], 7))[0]);
    assert.ok(hinted.includes("Not saved"), kind);
    assert.equal(hinted.length, plain.length + 1, kind);
  }
});

// Only what can be tapped has a name for TalkBack: the widget is a picture.
test("what a tap does is said: which task a checkbox checks off, whether a habit is done", () => {
  type Target = { action: string; label: string; props: Tree["props"] };
  const targets = (tree: Tree): Target[] => [
    ...(tree.props.clickAction ? [{ action: String(tree.props.clickAction), label: String(tree.props.accessibilityLabel), props: tree.props }] : []),
    ...(tree.children ?? []).flatMap(targets),
  ];
  const drawn = (kind: "tasks" | "journal" | "myday" | "inbox", more: Partial<Parameters<typeof suiteView>[3]> = {}) =>
    targets(build(renderSuite(suiteView(kind, sampleConfig(kind), sampleResult(kind, "en", today, now), { ...options, extras: sampleExtras(kind, "en", today, now), ...more }), SIZES[2], 7))[0]);
  const labels = (all: Target[], action: string) => all.filter((each) => each.action === action).map((each) => each.label);
  for (const kind of ["tasks", "myday"] as const) assert.equal(labels(drawn(kind), "SUITE_COMPLETE")[0], "Mark as done: Send offer to Miller", kind);
  assert.deepEqual(labels(drawn("journal"), "SUITE_HABIT"), ["Run, Done", "Read, Done", "No sugar, Open"]);
  // Just checked off: no checkbox left, its row says it.
  const row = (sampleResult("tasks", "en", today, now) as unknown as { data: { items: Record<string, unknown>[] } }).data.items[0];
  const marks = actionMarks(tapped(emptyActions(), tapItem("task.complete", { ...row }), now));
  const after = drawn("tasks", { marks });
  assert.ok(!labels(after, "SUITE_COMPLETE").includes("Mark as done: Send offer to Miller"));
  assert.ok(labels(after, "OPEN_URI").some((label) => label.startsWith("Send offer to Miller, Done")), labels(after, "OPEN_URI").join(" | "));
  // Every tap beside a row is 40 dp, also "Mark all read" in the header.
  for (const target of [...drawn("tasks"), ...drawn("journal"), ...drawn("inbox")].filter((each) => each.action !== "OPEN_URI")) assert.deepEqual([target.props.width, target.props.height], [40, 40], target.label);
  assert.deepEqual(labels(drawn("inbox"), "SUITE_INBOX_READ_ALL"), ["Mark all read"]);
});

test("a chart with too few values is left out", () => {
  for (const kind of ["counter", "metric", "cockpit", "status"] as const) {
    const view = suiteView(kind, sampleConfig(kind), sampleResult(kind, "en", today, now), options) as Record<string, unknown>;
    for (const series of [[], [3]]) draw({ ...view, series, ...(kind === "counter" ? { history: series.map((value) => ({ value, estimated: false })) } : {}) } as unknown as SuiteView, `${kind}, ${series.length} values`);
  }
});

test("the overview and administrators' widgets build without data", () => {
  for (const width of [160, 320]) {
    for (const drawn of [
      legacy.renderTasks(tasksWidget(null, "en"), width),
      legacy.renderInbox(inboxWidget(null, "en")),
      legacy.renderAdminStatus(adminStatusWidget(null, "en"), width, width),
      legacy.renderAdminLive(adminLiveWidget(null, "en"), width),
      legacy.renderAdminStorage(adminStorageWidget(null, "en")),
    ])
      build(drawn);
  }
  // Data without a time ("fresh"): no footer.
  const tile = { value: "3", label: "active", alert: false };
  build(legacy.renderAdminLive({ state: "data", title: "Live", url: "/", tiles: [tile], spark: [] } as never));
  build(legacy.renderAdminStorage({ state: "data", title: "Storage", url: "/", disk: 0.5, diskValue: "50 %", diskShort: "Disk", used: "1 GB", usedLabel: "used" } as never));
  build(legacy.renderAdminStatus({ state: "ok", title: "Status", url: "/", light: "ok", lightLabel: "Fine", version: "1", rows: [] } as never));
});

// What may be missing is a function called in braces ({notice(…)}), whose
// null is left out; a component (<Notice …>) always renders something.
test("no component of the Android widgets renders nothing", () => {
  const found: string[] = [];
  for (const file of ["src/widgets/android.tsx", "src/widgets/android-suite.tsx"]) {
    const source = ts.createSourceFile(file, readFileSync(join(root, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const nothing = (node: ts.Expression | undefined): boolean => {
      if (!node || node.kind === ts.SyntaxKind.NullKeyword || node.kind === ts.SyntaxKind.FalseKeyword || node.getText() === "undefined") return true;
      if (ts.isParenthesizedExpression(node)) return nothing(node.expression);
      if (ts.isConditionalExpression(node)) return nothing(node.whenTrue) || nothing(node.whenFalse);
      return ts.isBinaryExpression(node);
    };
    for (const declaration of source.statements) {
      if (!ts.isFunctionDeclaration(declaration) || !/^[A-Z]/.test(declaration.name?.text ?? "")) continue;
      const visit = (node: ts.Node): void => {
        if (ts.isFunctionLike(node)) return;
        if (ts.isReturnStatement(node) && nothing(node.expression)) found.push(`${file}: ${declaration.name?.text}`);
        ts.forEachChild(node, visit);
      };
      if (declaration.body) visit(declaration.body);
    }
  }
  assert.deepEqual(found, []);
});

test("a widget that cannot be drawn is reported", () => {
  const suite = readFileSync(join(root, "src/native/suite.ts"), "utf8");
  assert.match(suite, /\.catch\(\(error: unknown\) => console\.warn\(`Flowplan: \$\{w\.name\} not drawn`, error\)\)/);
});
