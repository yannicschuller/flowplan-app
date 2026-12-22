// "Back" in the window on the instance (src/back.ts, backScript): the page
// decides when it can, the history only for older instances and foreign
// pages, and the start page leaves back to the system.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import config from "../app.config";
import { afterAnswer, backAction, edgeExclusion, edgeSwipeBack, forwardExclusion, pageEdgeOf, parseBackProgress, parseEdgeSwipeMode, previewsBack, type BackState } from "../src/back";
import { backProgressScript, backScript, bridgeScript, parsePageMessage } from "../src/bridge-script";

const state = (extra: Partial<BackState> = {}): BackState => ({ offline: false, onServer: true, pageCanGoBack: null, historyCanGoBack: false, ...extra });

test("the page decides when it reports; the history only without it", () => {
  assert.equal(backAction(state({ pageCanGoBack: true })), "page");
  // The start page with nothing open: back is the system's, even when the
  // history has entries (sign-in redirects, replaced filters).
  assert.equal(backAction(state({ pageCanGoBack: false, historyCanGoBack: true })), "system");
  // An instance from before window.FlowplanNavigation, or its sign-in page.
  assert.equal(backAction(state({ historyCanGoBack: true })), "history");
  assert.equal(backAction(state()), "system");
  // The identity provider's page during a sign-in: its history.
  assert.equal(backAction(state({ onServer: false, pageCanGoBack: true, historyCanGoBack: true })), "history");
  assert.equal(backAction(state({ offline: true, pageCanGoBack: true, historyCanGoBack: true })), "system");
});

test("what follows the page's answer", () => {
  assert.equal(afterAnswer(true, true), "done");
  assert.equal(afterAnswer(null, true), "history");
  assert.equal(afterAnswer(null, false), "system");
  assert.equal(afterAnswer(false, true), "system");
});

const run = (script: string, window: Record<string, unknown>) => {
  const posted: unknown[] = [];
  window.ReactNativeWebView = { postMessage: (data: string) => posted.push(parsePageMessage(data)) };
  new Function("window", script)(window);
  return posted;
};

test("backScript asks the page and reports its answer", () => {
  let backs = 0;
  assert.deepEqual(run(backScript(), { FlowplanNavigation: { back: () => (++backs, true) } }), [{ type: "back", handled: true }]);
  assert.equal(backs, 1);
  assert.deepEqual(run(backScript(), { FlowplanNavigation: { back: () => false } }), [{ type: "back", handled: false }]);
  assert.deepEqual(run(backScript(), { FlowplanNavigation: { back: () => { throw new Error("x"); } } }), [{ type: "back", handled: false }]);
  // Older instances: no answer, the app uses the history.
  assert.deepEqual(run(backScript(), {}), [{ type: "back", handled: null }]);
});

test("the page reports whether back does something through FlowplanApp.backState", () => {
  const script = bridgeScript({ server: "https://flowplan.example.com", platform: "ios", version: "1.0.0" });
  const posted: unknown[] = [];
  const window: Record<string, unknown> = { ReactNativeWebView: { postMessage: (data: string) => posted.push(JSON.parse(data)) } };
  window.top = window;
  window.origin = "https://flowplan.example.com";
  // Only the part up to FlowplanApp matters here; the rest needs a document.
  const head = script.slice(0, script.indexOf("// Vibrations")) + "})();";
  new Function("window", "location", "navigator", head)(window, { origin: "https://flowplan.example.com" }, {});
  (window.FlowplanApp as { backState: (value: unknown) => void }).backState(true);
  (window.FlowplanApp as { backState: (value: unknown) => void }).backState("yes");
  assert.deepEqual(posted, [{ type: "backState", canGoBack: true }, { type: "backState", canGoBack: false }]);
});

// #285: the page may want the swipe from the left edge for its sidebar.
const bridgeHead = (platform: "ios" | "android") => {
  const script = bridgeScript({ server: "https://flowplan.example.com", platform, version: "1.0.0" });
  const posted: unknown[] = [];
  const window: Record<string, unknown> = { ReactNativeWebView: { postMessage: (data: string) => posted.push(parsePageMessage(data)) } };
  window.top = window;
  window.origin = "https://flowplan.example.com";
  const head = script.slice(0, script.indexOf("// Vibrations")) + "})();";
  new Function("window", "location", "navigator", head)(window, { origin: "https://flowplan.example.com" }, {});
  return { app: window.FlowplanApp as { edgeSwipe?: (mode: unknown, options?: unknown) => void; forwardState?: (value: unknown) => void; edgeHold?: (value: unknown) => void }, posted };
};

test("the page says what the swipe from the left edge does (FlowplanApp.edgeSwipe), on iOS and Android", () => {
  for (const platform of ["ios", "android"] as const) {
    const { app, posted } = bridgeHead(platform);
    assert.equal(typeof app.edgeSwipe, "function", platform);
    app.edgeSwipe?.("drawer");
    app.edgeSwipe?.("back");
    // Anything else is "back": the app's swipe or the system's gesture as before.
    app.edgeSwipe?.("sideways");
    assert.deepEqual(posted, [
      { type: "edgeSwipe", mode: "drawer", android: false },
      { type: "edgeSwipe", mode: "back", android: false },
      { type: "edgeSwipe", mode: "back", android: false },
    ], platform);
  }
});

test("Android: 'drawer' from the page keeps a strip of the left edge from the system's back gesture", () => {
  // The page's message, as the shell reads it, to what goes to the module.
  const exclusionAfter = (mode: unknown, extra: { active?: boolean; offline?: boolean } = {}, options: unknown = { android: true }) => {
    const { app, posted } = bridgeHead("android");
    app.edgeSwipe?.(mode, options);
    const message = posted[0] as { type: string; mode: unknown; android?: unknown };
    assert.equal(message.type, "edgeSwipe");
    return edgeExclusion({ active: true, offline: false, ...extra, pageEdge: pageEdgeOf("android", message) });
  };
  assert.equal(exclusionAfter("drawer"), true);
  assert.equal(exclusionAfter("back"), false);
  assert.equal(exclusionAfter("sideways"), false);
  // Not in a window behind, not on the offline page.
  assert.equal(exclusionAfter("drawer", { active: false }), false);
  assert.equal(exclusionAfter("drawer", { offline: true }), false);
  // An earlier :beta reports "drawer" without offering the choice on
  // Android: the edge stays the system's back there.
  assert.equal(exclusionAfter("drawer", {}, null), false);
  assert.equal(exclusionAfter("drawer", {}, { android: "yes" }), false);
  // iOS takes the report as before.
  assert.equal(pageEdgeOf("ios", { mode: "drawer" }), "drawer");
  // Nothing reported (an instance from before the choice, a new document): the system's back.
  assert.equal(edgeExclusion({ active: true, offline: false, pageEdge: null }), false);

  // The shell hands it to the module, which sets the rects on the window and follows its layout.
  const shell = readFileSync(join(__dirname, "../src/screens/Shell.tsx"), "utf8");
  assert.match(shell, /setLeftEdgeExclusion\(edgeExclusion\(\{ active, offline: !!offline, pageEdge \}\)\);\s*\n\s*\}, \[features\.main, active, offline, pageEdge\]\);/);
  assert.match(shell, /message\.type === "edgeSwipe"\) setPageEdge\(pageEdgeOf\(Platform\.OS, message\)\)/);
  assert.match(shell, /setLeftEdgeExclusion\(false\)/);
  const index = readFileSync(join(__dirname, "../modules/flowplan-android/src/index.ts"), "utf8");
  assert.match(index, /native\?\.setLeftEdgeExclusion\?\.\(enabled\)/);
  const kotlin = readFileSync(join(__dirname, "../modules/flowplan-android/android/src/main/java/app/flowplan/androidshell/FlowplanAndroidModule.kt"), "utf8");
  assert.match(kotlin, /Function\("setLeftEdgeExclusion"\) \{ enabled: Boolean ->/);
  assert.match(kotlin, /systemGestureExclusionRects = rects/);
  assert.match(kotlin, /addOnLayoutChangeListener\(edgeLayout\)/);
  // Android honours at most 200 dp per edge; the right edge only for forward (flowplan#647).
  assert.match(kotlin, /private const val EDGE_HEIGHT_DP = 200\b/);
  assert.match(kotlin, /Rect\(0, top, /);
});

test("the app's back swipe is off while the page wants the edge for its sidebar", () => {
  const on = { active: true, backable: true, offline: false };
  assert.equal(edgeSwipeBack({ ...on, pageEdge: "drawer" }), false);
  assert.equal(edgeSwipeBack({ ...on, pageEdge: "back" }), true);
  // An instance from before the choice (or not reported yet): as before.
  assert.equal(edgeSwipeBack({ ...on, pageEdge: null }), true);
  assert.equal(edgeSwipeBack({ ...on, backable: false, pageEdge: "back" }), false);
  assert.equal(edgeSwipeBack({ ...on, offline: true, pageEdge: null }), false);
  assert.equal(edgeSwipeBack({ ...on, active: false, pageEdge: "back" }), false);
  assert.equal(parseEdgeSwipeMode("drawer"), "drawer");
  assert.equal(parseEdgeSwipeMode("back"), "back");
  assert.equal(parseEdgeSwipeMode("left"), null);
  assert.equal(parseEdgeSwipeMode(undefined), null);
});

test("the predictive back gesture's events are checked before they reach the page", () => {
  assert.deepEqual(parseBackProgress({ phase: "start", progress: 0, edge: "left" }), { phase: "start", progress: 0, edge: "left" });
  assert.deepEqual(parseBackProgress({ phase: "progress", progress: 0.4567, edge: "right" }), { phase: "progress", progress: 0.457, edge: "right" });
  // Out of range and odd values are clamped or fall back.
  assert.deepEqual(parseBackProgress({ phase: "progress", progress: 3, edge: "top" }), { phase: "progress", progress: 1, edge: "left" });
  assert.deepEqual(parseBackProgress({ phase: "commit", progress: Number.NaN }), { phase: "commit", progress: 0, edge: "left" });
  assert.equal(parseBackProgress({ phase: "jump", progress: 0.5 }), null);
  assert.equal(parseBackProgress(null), null);
  assert.equal(parseBackProgress("start"), null);
});

test("only the page's own step back is previewed", () => {
  assert.equal(previewsBack(state({ pageCanGoBack: true })), true);
  // Older instances go back in the history: nothing to preview.
  assert.equal(previewsBack(state({ historyCanGoBack: true })), false);
  assert.equal(previewsBack(state({ pageCanGoBack: false })), false);
  assert.equal(previewsBack(state({ offline: true, pageCanGoBack: true })), false);
});

test("backProgressScript hands the gesture to FlowplanNavigation.backProgress", () => {
  const calls: unknown[][] = [];
  const window: Record<string, unknown> = { FlowplanNavigation: { backProgress: (...args: unknown[]) => calls.push(args) } };
  new Function("window", backProgressScript({ phase: "progress", progress: 0.5, edge: "right" }))(window);
  assert.deepEqual(calls, [["progress", 0.5, "right"]]);
  // A page that throws or has no backProgress (older instances) is left alone.
  new Function("window", backProgressScript({ phase: "start", progress: 0, edge: "left" }))({ FlowplanNavigation: { backProgress: () => { throw new Error("x"); } } });
  new Function("window", backProgressScript({ phase: "start", progress: 0, edge: "left" }))({});
  // Values are data, never code.
  const odd: unknown[][] = [];
  let ran = false;
  new Function("window", "mark", backProgressScript({ phase: '"); mark(); ("', progress: Number.NaN, edge: "</script>" }))(
    { FlowplanNavigation: { backProgress: (...args: unknown[]) => odd.push(args) } },
    () => (ran = true),
  );
  assert.equal(ran, false);
  assert.deepEqual(odd, [['"); mark(); ("', 0, "left"]]);
});

test("Android: predictive back is switched on and the module reports the gesture", () => {
  assert.equal((config as { android?: { predictiveBackGestureEnabled?: boolean } }).android?.predictiveBackGestureEnabled, true);
  const kotlin = readFileSync(join(__dirname, "../modules/flowplan-android/android/src/main/java/app/flowplan/androidshell/FlowplanAndroidModule.kt"), "utf8");
  for (const name of ["handleOnBackStarted", "handleOnBackProgressed", "handleOnBackCancelled", "handleOnBackPressed", '"onBackProgress"', 'Function("setPredictiveBack")']) assert.ok(kotlin.includes(name), name);
  for (const phase of ["start", "progress", "cancel", "commit"]) assert.ok(kotlin.includes(`sendBack("${phase}"`), phase);
  assert.match(readFileSync(join(__dirname, "../modules/flowplan-android/android/build.gradle"), "utf8"), /androidx\.activity:activity:1\.(9|1\d)/);
});

// flowplan#647: with "Zurück" on the left edge, the page's swipe from the
// right edge goes forward. The page says whether it does now
// (FlowplanApp.forwardState – its presence tells the page this app keeps
// the right edge on Android); on Android a strip of the right edge is then
// kept from the system's back gesture.
test("the page says whether the swipe from the right edge goes forward (FlowplanApp.forwardState)", () => {
  for (const platform of ["ios", "android"] as const) {
    const { app, posted } = bridgeHead(platform);
    assert.equal(typeof app.forwardState, "function", platform);
    app.forwardState?.(true);
    app.forwardState?.("yes");
    app.forwardState?.(false);
    assert.deepEqual(posted, [
      { type: "forwardState", canGoForward: true },
      { type: "forwardState", canGoForward: false },
      { type: "forwardState", canGoForward: false },
    ], platform);
  }
});

test("Android: a strip of the right edge is kept from the system's back only while the page goes forward there", () => {
  assert.equal(forwardExclusion({ active: true, offline: false, pageForward: true }), true);
  assert.equal(forwardExclusion({ active: true, offline: false, pageForward: false }), false);
  assert.equal(forwardExclusion({ active: false, offline: false, pageForward: true }), false);
  assert.equal(forwardExclusion({ active: true, offline: true, pageForward: true }), false);
  const shell = readFileSync(join(__dirname, "../src/screens/Shell.tsx"), "utf8");
  assert.match(shell, /message\.type === "forwardState"\) setPageForward\(message\.canGoForward === true\)/);
  assert.match(shell, /setRightEdgeExclusion\(forwardExclusion\(\{ active, offline: !!offline, pageForward \}\)\);\s*\n\s*\}, \[features\.main, active, offline, pageForward\]\);/);
  assert.match(shell, /setRightEdgeExclusion\(false\)/);
  // A new document reports anew.
  assert.match(shell, /setPageEdge\(null\);\s*\n\s*setPageForward\(false\);/);
  const index = readFileSync(join(__dirname, "../modules/flowplan-android/src/index.ts"), "utf8");
  assert.match(index, /native\?\.setRightEdgeExclusion\?\.\(enabled\)/);
  const kotlin = readFileSync(join(__dirname, "../modules/flowplan-android/android/src/main/java/app/flowplan/androidshell/FlowplanAndroidModule.kt"), "utf8");
  assert.match(kotlin, /Function\("setRightEdgeExclusion"\) \{ enabled: Boolean ->/);
  assert.match(kotlin, /if \(rightExcluded\) rects\.add\(Rect\(view\.width - \(RIGHT_EDGE_WIDTH_DP \* density\)\.toInt\(\), top, view\.width, top \+ height\)\)/);
  // The left strip stays as it was when only the right one changes.
  assert.match(kotlin, /if \(left != null\) edgeExcluded = left/);
  assert.match(kotlin, /if \(right != null\) rightExcluded = right/);
});

// flowplan#1315: a block handle at the very left edge of an iPhone, held to
// drag its block, lost the finger to the app's back swipe. The page says
// while it holds one (FlowplanApp.edgeHold, iOS only: Android's back gesture
// is the system's), the swipe does not begin meanwhile and lets go by
// itself should the release never come.
test("iOS: the page holds the finger at the left edge while it drags a block (FlowplanApp.edgeHold)", () => {
  const ios = bridgeHead("ios");
  assert.equal(typeof ios.app.edgeHold, "function");
  ios.app.edgeHold?.(true);
  ios.app.edgeHold?.("yes");
  ios.app.edgeHold?.(false);
  assert.deepEqual(ios.posted, [
    { type: "edgeHold", held: true },
    { type: "edgeHold", held: false },
    { type: "edgeHold", held: false },
  ]);
  assert.equal(bridgeHead("android").app.edgeHold, undefined);
  const shell = readFileSync(join(__dirname, "../src/screens/Shell.tsx"), "utf8");
  assert.match(shell, /message\.type === "edgeHold"[\s\S]{0,300}setEdgeSwipeHold\(message\.held === true\)/);
  const swift = readFileSync(join(__dirname, "../modules/flowplan-native/ios/FlowplanNativeModule.swift"), "utf8");
  assert.match(swift, /Function\("setEdgeSwipeHold"\)/);
  assert.match(swift, /func gestureRecognizerShouldBegin[^{]*\{\s*(\/\/[^\n]*\n\s*)*if held \{ return false \}/);
  assert.match(swift, /holdLimit: TimeInterval = \d+/);
});
