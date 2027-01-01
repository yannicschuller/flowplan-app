import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { bridgeScript, parsePageMessage, safeAreasScript } from "../src/bridge-script";
import { readFileSync } from "node:fs";
import { keyboardCover, keyboardSpace, parseInsets, safeAreaMode, sheetPadding, type Insets, type SafeAreaMode } from "../src/safe-areas";

const server = "https://flowplan.example.com";
const none: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
const phone: Insets = { top: 37, right: 0, bottom: 24, left: 0 };
const mode = (input: Partial<Parameters<typeof safeAreaMode>[0]>) =>
  safeAreaMode({ platform: "android", cover: true, measured: null, native: phone, keyboard: false, previous: "app", ...input });

test("iOS: the page keeps clear of the system bars whenever it draws edge to edge", () => {
  assert.equal(mode({ platform: "ios" }), "page");
  assert.equal(mode({ platform: "ios", measured: none }), "page");
  assert.equal(mode({ platform: "ios", cover: false }), "app");
});

test("Android: the app keeps its bars unless the web view reports them (#61)", () => {
  // Older web views report no safe areas: the app's bars, the page's insets zero.
  assert.equal(mode({ measured: none }), "app");
  // Chromium 136 and later report the system bars: the page gets them, the app draws none.
  assert.equal(mode({ measured: phone }), "page");
  assert.equal(mode({ measured: { top: 36.5, right: 0, bottom: 23, left: 0 } }), "page");
  // Only the notch, not the navigation bar: the app keeps its bars.
  assert.equal(mode({ measured: { top: 37, right: 0, bottom: 0, left: 0 } }), "app");
  // Much less than the bars take: the app.
  assert.equal(mode({ measured: { top: 10, right: 0, bottom: 10, left: 0 } }), "app");
  // Landscape with the navigation bar at the side.
  const landscape = { top: 24, right: 48, bottom: 0, left: 0 };
  assert.equal(mode({ native: landscape, measured: landscape }), "page");
  assert.equal(mode({ native: landscape, measured: { top: 24, right: 0, bottom: 0, left: 0 } }), "app");
  // A page that does not draw edge to edge (an older instance, a sign-in page elsewhere).
  assert.equal(mode({ cover: false, measured: phone }), "app");
  // No system bars at all (full screen): nothing to hand over.
  assert.equal(mode({ native: none, measured: none }), "app");
  // Other platforms never.
  assert.equal(mode({ platform: "web", measured: phone }), "app");
});

test("Android: the decision holds while the keyboard is open, the page loads or the window turns", () => {
  for (const previous of ["app", "page"] as SafeAreaMode[]) {
    // The keyboard changes what the web view reports; the app makes room for it either way.
    assert.equal(mode({ previous, keyboard: true, measured: none }), previous);
    assert.equal(mode({ previous, keyboard: true, measured: phone }), previous);
    // Not measured yet.
    assert.equal(mode({ previous, measured: null }), previous);
  }
  // Turning: the web view reports the new insets a little late – the page
  // keeps them while every bar is still reported…
  const landscape = { top: 24, right: 48, bottom: 0, left: 0 };
  assert.equal(mode({ previous: "page", native: landscape, measured: { top: 24, right: 20, bottom: 0, left: 0 } }), "page");
  // …and gives them back to the app when one is missing.
  assert.equal(mode({ previous: "page", native: landscape, measured: { top: 24, right: 0, bottom: 24, left: 0 } }), "app");
  assert.equal(mode({ previous: "page", measured: none }), "app");
});

test("the measured insets are checked", () => {
  assert.deepEqual(parseInsets({ top: 1, right: 2, bottom: 3, left: 4 }), { top: 1, right: 2, bottom: 3, left: 4 });
  assert.equal(parseInsets(null), null);
  assert.equal(parseInsets("x"), null);
  assert.equal(parseInsets({ top: 1, right: 2, bottom: 3 }), null);
  assert.equal(parseInsets({ top: -1, right: 0, bottom: 0, left: 0 }), null);
  assert.equal(parseInsets({ top: Number.NaN, right: 0, bottom: 0, left: 0 }), null);
  assert.equal(parseInsets({ top: "1", right: 0, bottom: 0, left: 0 }), null);
});

// The bridge in a minimal page: the attribute on <html>, sessionStorage and
// the probe's padding (what the web view reports as env(safe-area-inset-*)).
function runBridge(platform: "ios" | "android", options: { stored?: string; env?: Insets; readyState?: string; noRoot?: boolean } = {}) {
  const posted: Record<string, unknown>[] = [];
  const listeners = new Map<string, ((event: { detail: unknown }) => void)[]>();
  const attributes = new Map<string, string>();
  const storage = new Map<string, string>(options.stored ? [["flowplan-app-safe-areas", options.stored]] : []);
  const frames: (() => void)[] = [];
  const env = options.env || none;
  const appended: unknown[] = [];
  // The clock, the timers and the page's own scrolling, moved by a test.
  const clock = { now: 1000, timers: new Map<number, { at: number; run: () => void }>(), hits: 0 };
  const scrolling = { scrollTop: 0, scrollHeight: 5000, colour: "rgb(255, 255, 255)" };
  const root = {
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    removeAttribute: (name: string) => attributes.delete(name),
    hasAttribute: (name: string) => attributes.has(name),
    appendChild: (node: unknown) => appended.push(node),
  };
  const page: Record<string, unknown> = {
    location: { origin: server },
    ReactNativeWebView: { postMessage: (data: string) => posted.push(JSON.parse(data)) },
    addEventListener: (type: string, listener: (event: { detail: unknown }) => void) => listeners.set(type, [...(listeners.get(type) || []), listener]),
    dispatchEvent: (event: { type: string; detail: unknown }) => (listeners.get(event.type) || []).forEach((listener) => listener(event)),
    CustomEvent: class {
      constructor(
        public type: string,
        init: { detail: unknown },
        public detail = init.detail,
      ) {}
    },
    navigator: {},
    sessionStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    document: {
      readyState: options.readyState || "complete",
      documentElement: options.noRoot ? null : root,
      head: { append() {} },
      body: null,
      createElement: () => ({ style: {}, setAttribute() {}, remove() {} }),
      querySelector: () => ({ content: "width=device-width, initial-scale=1, viewport-fit=cover" }),
      elementFromPoint: () => {
        clock.hits++;
        return { nodeType: 1, colour: scrolling.colour };
      },
      get scrollingElement() {
        return options.noRoot ? undefined : scrolling;
      },
    },
    Date: { now: () => clock.now },
    setTimeout: (run: () => void, ms: number) => {
      const id = clock.timers.size + clock.now * 100;
      clock.timers.set(id, { at: clock.now + ms, run });
      return id;
    },
    clearTimeout: (id: number) => clock.timers.delete(id),
    getComputedStyle: (element: { style?: { cssText?: string }; colour?: string }) =>
      element?.style?.cssText?.includes("env(safe-area-inset-top")
        ? { paddingTop: `${env.top}px`, paddingRight: `${env.right}px`, paddingBottom: `${env.bottom}px`, paddingLeft: `${env.left}px` }
        : { backgroundColor: element?.colour ?? "rgb(255, 255, 255)" },
    matchMedia: () => ({ addEventListener() {} }),
    requestAnimationFrame: (callback: () => void) => frames.push(callback),
    MutationObserver: class {
      observe() {}
    },
    innerWidth: 400,
    innerHeight: 800,
  };
  page.window = page;
  page.top = page;
  page.origin = server;
  vm.runInNewContext(bridgeScript({ server, platform, version: "1.0.0" }), page);
  const report = () => {
    while (frames.length) frames.shift()!();
    return posted.filter((message) => message.type === "edges").at(-1);
  };
  const attach = () => ((page.document as Record<string, unknown>).documentElement = root);
  // One frame of the page, `ms` later: what happened in it, then the report.
  const frame = (ms: number, event?: { type: string; target?: unknown }) => {
    clock.now += ms;
    for (const [id, timer] of clock.timers) if (timer.at <= clock.now && clock.timers.delete(id)) timer.run();
    if (event) (listeners.get(event.type) || []).forEach((listener) => listener(event as never));
    return report();
  };
  return { attributes, storage, report, appended, attach, clock, scrolling, frame, document: page.document, run: (code: string) => vm.runInNewContext(code, page) };
}

test("Android bridge: reports the web view's safe areas and follows the app's decision", () => {
  const bridge = runBridge("android", { env: phone });
  // The app's bars until the app says otherwise: the page's insets stay zero.
  assert.equal(bridge.attributes.has("data-app-safe-areas"), false);
  const edges = bridge.report()!;
  assert.deepEqual(edges.insets, phone);
  assert.equal(edges.safeAreas, "app");
  assert.equal(edges.cover, true);
  assert.equal(safeAreaMode({ platform: "android", cover: true, measured: parseInsets(edges.insets), native: phone, keyboard: false, previous: "app" }), "page");
  // The probe hangs at <html> (the body's children are watched).
  assert.equal(bridge.appended.length, 1);
  const message = parsePageMessage(JSON.stringify(edges));
  assert.equal(message?.type, "edges");
  // The app hands the safe areas to the page…
  bridge.run(safeAreasScript("page"));
  assert.equal(bridge.attributes.get("data-app-safe-areas"), "page");
  assert.equal(bridge.storage.get("flowplan-app-safe-areas"), "page");
  // …and takes them back.
  bridge.run(safeAreasScript("app"));
  assert.equal(bridge.attributes.has("data-app-safe-areas"), false);
  assert.equal(bridge.storage.get("flowplan-app-safe-areas"), "app");
  // The next page of this web view starts the way the app shows it.
  const next = runBridge("android", { env: phone, stored: "page" });
  assert.equal(next.attributes.get("data-app-safe-areas"), "page");
  assert.equal(next.report()!.safeAreas, "page");
  // Before the page's content the document may have no <html> yet: the
  // attribute follows with the next report (the app says nothing new then).
  const early = runBridge("android", { env: phone, stored: "page", noRoot: true });
  assert.equal(early.attributes.has("data-app-safe-areas"), false);
  early.attach();
  assert.equal(early.report()!.safeAreas, "page");
  assert.equal(early.attributes.get("data-app-safe-areas"), "page");
  // While the page loads its viewport is not known yet: nothing measured.
  const loading = runBridge("android", { env: phone, readyState: "loading" });
  assert.equal(loading.report()!.insets, null);
});

// What lies at the edges takes 14 hit tests and the styles of every parent.
for (const platform of ["ios", "android"] as const)
  test(`${platform} bridge: scrolling looks at the edges now and then, and once at rest`, () => {
    const bridge = runBridge(platform, { env: phone });
    const looks = () => bridge.clock.hits / 14;
    bridge.report();
    assert.equal(looks(), 1);
    // A pane inside the page, two seconds at 60 frames.
    const pane = { type: "scroll", target: {} };
    for (let i = 0; i < 125; i++) bridge.frame(16, pane);
    assert.ok(looks() <= 1 + 2000 / 150, `${looks()} looks in 125 frames`);
    assert.ok(looks() >= 10);
    const probes = bridge.appended.length;
    // At rest: once more, with the colour that lies there now.
    bridge.scrolling.colour = "rgb(10, 20, 30)";
    const before = looks();
    assert.equal(bridge.frame(150)!.top, "rgb(10, 20, 30)");
    bridge.frame(500);
    assert.equal(looks(), before + 1);
    assert.equal(bridge.appended.length, platform === "android" ? probes + 1 : 0);
  });

test("the bridge says with the frame that the page reached or left an end", () => {
  const bridge = runBridge("android", { env: phone });
  const scrolls = { type: "scroll", target: bridge.document };
  assert.equal(bridge.report()!.atTop, true);
  bridge.scrolling.scrollTop = 40;
  assert.equal(bridge.frame(16, scrolls)!.atTop, false);
  const looks = bridge.clock.hits;
  bridge.scrolling.colour = "rgb(1, 2, 3)";
  bridge.scrolling.scrollTop = 80;
  assert.notEqual(bridge.frame(16, scrolls)!.top, "rgb(1, 2, 3)");
  assert.equal(bridge.clock.hits, looks);
  // Back at the top the app takes the colour from this report: a fresh one.
  bridge.scrolling.scrollTop = 0;
  const top = bridge.frame(16, scrolls)!;
  assert.deepEqual([top.atTop, top.top], [true, "rgb(1, 2, 3)"]);
  // Everything else is looked at as it happens; the insets not with every key.
  const probes = bridge.appended.length;
  bridge.scrolling.colour = "rgb(4, 5, 6)";
  assert.equal(bridge.frame(16, { type: "keyup" })!.top, "rgb(4, 5, 6)");
  assert.equal(bridge.appended.length, probes);
  bridge.frame(16, { type: "resize" });
  assert.equal(bridge.appended.length, probes + 1);
});

test("iOS bridge: unchanged – no measuring, no attribute", () => {
  const bridge = runBridge("ios", { env: phone, stored: "page" });
  const edges = bridge.report()!;
  assert.equal("insets" in edges, false);
  assert.equal("safeAreas" in edges, false);
  assert.equal(bridge.attributes.size, 0);
  assert.doesNotMatch(bridgeScript({ server, platform: "ios", version: "1" }), /safe-areas/);
  assert.match(bridgeScript({ server, platform: "android", version: "1" }), /data-app-safe-areas/);
  assert.equal(safeAreasScript("page"), 'window.dispatchEvent(new CustomEvent("flowplan:safe-areas", { detail: "page" })); true;');
  assert.match(safeAreasScript("x" as "app"), /detail: "app"/);
});

// #1567, #1568 and #1572 in Flowplan.
test("the keyboard's room reaches down to the window's edge", () => {
  assert.equal(keyboardSpace(0, 24), 0);
  // Reported above the navigation bar (gesture bar, three buttons).
  assert.equal(keyboardSpace(300, 24), 324);
  assert.equal(keyboardSpace(300, 48), 348);
  assert.equal(keyboardSpace(300, 0), 300);
  // A floating keyboard: no edge covered.
  assert.equal(keyboardSpace(-24, 24), 0);
});

test("what an iPhone's keyboard covers, by its frame", () => {
  const portrait = { width: 402, height: 874 };
  assert.equal(keyboardCover({ screenY: 538, width: 402 }, portrait), 336);
  assert.equal(keyboardCover({ screenY: 196, width: 874 }, { width: 874, height: 402 }), 206);
  // Closed: below the screen, or at the top with "Prefer Cross-Fade Transitions".
  assert.equal(keyboardCover({ screenY: 874, width: 402 }, portrait), 0);
  assert.equal(keyboardCover({ screenY: 0, width: 0 }, portrait), 0);
  // An iPad's that floats covers no edge.
  assert.equal(keyboardCover({ screenY: 700, width: 320 }, { width: 1024, height: 1366 }), 0);
});

test("the window, the setup screen and the sheets make room for the keyboard and let go of it", () => {
  const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const shell = read("src/screens/Shell.tsx");
  assert.match(shell, /const bottomSpace = keyboard \? keyboardSpace\(keyboard, insets\.bottom\)/);
  assert.match(shell, /useKeyboardRelease\(keyboard > 0, \(\) => setKeyboard\(0\)\)/);
  assert.match(read("src/ui.tsx"), /useKeyboardRelease\(height > 0, \(\) => setHeight\(0\)\)/);
  const setup = read("src/screens/Setup.tsx");
  assert.match(setup, /keyboardSpace\(useAndroidKeyboard\(\), insets\.bottom\)/);
  assert.match(setup, /<KeyboardAvoidingView style=\{\{ flex: 1, paddingBottom: keyboard \}\}/);
  assert.match(read("modules/flowplan-native/android/src/main/java/app/flowplan/nativeshell/FlowplanNativeModule.kt"), /if \(open != \(known != 0\.0\)\) root\.viewTreeObserver\.dispatchOnGlobalLayout\(\)/);
});

// #1041 in Flowplan: Android shows the app's sheets full screen, edge to edge.
test("sheets: Android keeps clear of the status bar, the cutout and the keyboard; iOS as before", () => {
  // The capture screen's title and "Done" sit below the status bar.
  assert.deepEqual(sheetPadding({ platform: "android", insets: phone, keyboard: 0 }), { top: 37, right: 0, bottom: 24, left: 0 });
  // The keyboard is reported above the navigation bar, the window ends below it.
  assert.deepEqual(sheetPadding({ platform: "android", insets: phone, keyboard: 300 }), { top: 37, right: 0, bottom: 324, left: 0 });
  // Landscape with the cutout at the side.
  const landscape = { top: 24, right: 0, bottom: 0, left: 48 };
  assert.deepEqual(sheetPadding({ platform: "android", insets: landscape, keyboard: 0 }), landscape);
  // iOS: a page sheet below the status bar – no top, no keyboard padding.
  assert.deepEqual(sheetPadding({ platform: "ios", insets: { top: 59, right: 0, bottom: 34, left: 0 }, keyboard: 300 }), { top: 0, right: 0, bottom: 34, left: 0 });
  // Edges given (settings draws its own top bar): only those.
  assert.deepEqual(sheetPadding({ platform: "android", edges: ["left", "right"], insets: phone, keyboard: 300 }), none);
});

test("sheets: the full-screen sheets and the widget settings take the Android insets", () => {
  const read = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
  const ui = read("ui.tsx");
  assert.match(ui, /sheetPadding\(\{ platform: Platform\.OS, edges, insets, keyboard \}\)/);
  assert.match(ui, /paddingTop: pad\.top/);
  // Opened outside the page, with the platform's edges.
  for (const screen of ["Capture", "ShareCapture", "VoiceNote", "Scan"]) {
    assert.match(read(`screens/${screen}.tsx`), /<SheetBody style=\{\{ backgroundColor: p\.background \}\}>/, screen);
  }
  // Settings draws its own top bar on Android.
  assert.match(read("screens/Settings.tsx"), /Platform\.OS === "android" \? insets\.top/);
  // The widget settings are an activity of their own.
  const config = read("screens/WidgetConfig.tsx");
  assert.match(config, /<SafeAreaProvider>\s*<WidgetConfigContent/);
  assert.match(config, /paddingTop: pad\.top/);
});

test("the connect screen shows its error between the address and the name (flowplan#1613)", () => {
  const source = readFileSync("src/screens/Setup.tsx", "utf8");
  const at = (text: string) => {
    const index = source.indexOf(text);
    assert.ok(index > 0, text);
    return index;
  };
  assert.equal(source.split("{error ? ").length, 2);
  assert.ok(at('accessibilityLabel={t("label")}') < at("{error ? "));
  assert.ok(at("{error ? ") < at("{plainHttp ? ("));
  assert.ok(at("{plainHttp ? (") < at('accessibilityLabel={t("nameLabel")}'));
});
