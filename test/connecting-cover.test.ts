// "Connecting to …" over the window (screens/Connecting.tsx) as the window
// itself (screens/Shell.tsx) shows it, with a clock the test turns: a page
// that takes long offers "Try again" and "Switch profile" (src/connecting.ts).
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LOAD_LIMIT_MS, WAY_OUT_MS } from "../src/connecting";
import { load, phone, show, stubs } from "./screen";

type Props = Record<string, unknown>;
type Screen = ReturnType<typeof show>;
const none = () => null;
const removed = () => ({ remove: none });
// Whether the instance answers its health check; a request hangs otherwise.
let answers = true;
const fades: { value: { at: number }; to: number; duration: number }[] = [];

(globalThis as { __DEV__?: boolean }).__DEV__ = false;
Object.assign(stubs.react, { useImperativeHandle: none });
Object.assign(stubs["react-native"], {
  Animated: {
    View: "Animated.View",
    Value: class {
      constructor(public at: number) {}
      setValue = (at: number) => void (this.at = at);
      stopAnimation = none;
    },
    timing: (value: { at: number }, { toValue, duration }: { toValue: number; duration: number }) => ({ start: () => void fades.push({ value, to: toValue, duration }), stop: none }),
  },
  BackHandler: { addEventListener: removed },
});
Object.assign(stubs["/modules/flowplan-native/src"], { addEdgeSwipeListener: removed, setEdgeSwipe: none, setEdgeSwipeHold: none });
Object.assign(stubs, {
  expo: { requireOptionalNativeModule: none },
  "expo-application": { nativeApplicationVersion: "1.0.0" },
  "expo-crypto": { getRandomBytes: (length: number) => new Uint8Array(length), randomUUID: () => "id" },
  "expo-linear-gradient": { LinearGradient: "LinearGradient" },
  "expo-navigation-bar": { NavigationBar: "NavigationBar" },
  "expo-network": { getNetworkStateAsync: async () => ({ isConnected: true }), addNetworkStateListener: removed },
  "expo-web-browser": {},
  "react-native-safe-area-context": { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
  "react-native-webview": { WebView: "WebView" },
  "/mark": { Mark: "Mark" },
  "/store": { store: { appDevice: () => "key", customHeaders: () => [], profiles: () => ({ profiles: [], active: null }) } },
  "/custom-headers": { instanceFetch: () => (answers ? Promise.resolve(new Response("{}")) : new Promise(none)) },
  "/window-features": { useWindowFeatures: () => ({ main: true, windows: false, page: none, openWindow: () => false, backFocus: () => false }) },
  "/offline/native": { offlineCopy: none },
  "/modules/flowplan-android/src": { addBackProgressListener: removed, setLeftEdgeExclusion: none, setPredictiveBack: none, setRightEdgeExclusion: none },
  "/native/actions": { printPage: none },
  "/native/background": { scheduleBackgroundRefresh: none },
  "/native/biometric-unlock": { biometricStore: {} },
  "/native/calls": { calls: { subscribe: () => none }, callsAvailable: () => false, setPageProxy: none },
  "/native/device-locale": { applyDeviceClock: none },
  "/native/downloads": { useDownloads: () => ({ subscribe: () => none, snapshot: () => null }) },
  "/native/mail-watch": { answerMailWatch: none, mailWatchAvailable: () => false },
  "/native/speech": { nativeSpeech: none, speechLinked: false },
});

const SERVER = "https://work.example";
const typed = (screen: Screen, name: string) => screen.elements().find((each) => each.type === name || (each.type as { name?: string }).name === name);
const cover = (screen: Screen) => {
  const found = typed(screen, "Connecting");
  assert.ok(found, "the cover");
  return found.props;
};

// The window as it opens, on a clock of its own.
async function open(context: TestContext, os: "ios" | "android" = "ios") {
  context.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 });
  const switched: string[] = [];
  const { Shell } = load("../src/screens/Shell.tsx", os);
  const screen = show(Shell, { server: SERVER, profile: "a", profileName: "Work", active: true, onProfileSwitcher: (from: string) => void switched.push(from), onLiveChange: none, onPageLoaded: none } as Props);
  await screen.settle();
  const wait = async (ms: number) => {
    context.mock.timers.tick(ms);
    await screen.settle();
  };
  const loaded = async () => {
    (typed(screen, "WebView")!.props.onLoad as (event: unknown) => void)({ nativeEvent: { url: `${SERVER}/`, loading: false } });
    await screen.settle();
  };
  return { screen, switched, wait, loaded };
}

test("a page that takes long: after some 6 seconds the cover offers a new try and another profile, and both work", async (context) => {
  const { screen, switched, wait, loaded } = await open(context);
  await wait(WAY_OUT_MS - 1);
  assert.deepEqual([cover(screen).visible, cover(screen).wayOut], [true, false]);
  await wait(1);
  assert.deepEqual([cover(screen).visible, cover(screen).wayOut], [true, true]);
  (cover(screen).onSwitchProfile as () => void)();
  assert.deepEqual(switched, ["app"], "the app's profile switcher, as from the offline screen");
  // A new try: another web view, and the cover starts over.
  const before = typed(screen, "WebView")!.props;
  (cover(screen).onRetry as () => void)();
  await screen.settle();
  assert.notEqual(typed(screen, "WebView")!.props.source, before.source);
  assert.deepEqual([cover(screen).visible, cover(screen).wayOut], [true, false]);
  await wait(WAY_OUT_MS - 1);
  assert.equal(cover(screen).wayOut, false);
  await wait(1);
  assert.equal(cover(screen).wayOut, true);
  await loaded();
  // They go with the cover, not before it.
  assert.deepEqual([cover(screen).visible, cover(screen).wayOut], [false, true]);
});

test("offering them does not end the wait: a page that never comes still leads to the offline screen", async (context) => {
  const { screen, wait } = await open(context);
  await wait(WAY_OUT_MS);
  assert.equal(cover(screen).wayOut, true);
  await wait(LOAD_LIMIT_MS - WAY_OUT_MS - 1);
  assert.equal(cover(screen).visible, true);
  await wait(1);
  assert.ok(typed(screen, "Offline"));
});

test("a page that arrives in time never shows them, also not while the cover fades out", async (context) => {
  const { screen, wait, loaded } = await open(context);
  await wait(WAY_OUT_MS - 1);
  await loaded();
  await wait(1000);
  assert.deepEqual([cover(screen).visible, cover(screen).wayOut], [false, false]);
});

for (const os of ["ios", "android"] as const)
  test(`${os}: an instance that does not answer leads to the offline screen, and the two do not flash up before it`, async (context) => {
    answers = false;
    context.after(() => void (answers = true));
    const { screen, wait } = await open(context, os);
    for (let waited = 0; typed(screen, "Connecting") && waited < 20_000; waited += 100) {
      assert.equal(cover(screen).wayOut, false, `after ${waited} ms`);
      await wait(100);
    }
    assert.ok(typed(screen, "Offline"));
  });

// ---- The cover itself ----

function draw(props: Props = {}) {
  const { Connecting } = load("../src/screens/Connecting.tsx");
  phone.said = [];
  const pressed: string[] = [];
  const screen = show(Connecting, { server: SERVER, visible: true, active: true, wayOut: true, onRetry: () => void pressed.push("retry"), onSwitchProfile: () => void pressed.push("switch"), ...props } as Props);
  const found = typed(screen, "WayOut");
  return { screen, pressed, ways: found ? show(found.type, found.props as Props) : null };
}
const buttons = (ways: Screen) => ways.elements().filter((each) => each.props.title);

test("the cover: the offline screen's words, faded in below the text", async () => {
  assert.equal(draw({ wayOut: false }).ways, null);
  fades.length = 0;
  const { ways, pressed } = draw();
  assert.deepEqual(buttons(ways!).map((each) => each.props.title), ["Try again", "Switch profile"]);
  const shown = (ways!.find("Animated.View").style as { opacity?: unknown }[])[1].opacity;
  assert.deepEqual(fades.map(({ value, to, duration }) => [value === shown, value.at, to, duration > 0]), [[true, 0, 1, true]]);
  await ways!.press("Try again");
  await ways!.press("Switch profile");
  assert.deepEqual(pressed, ["retry", "switch"]);
});

test("the cover: under the app lock and behind a sheet nothing can be pressed", async () => {
  const { ways, pressed } = draw({ active: false });
  assert.deepEqual(buttons(ways!).map((each) => each.props.disabled), [true, true]);
  await assert.rejects(ways!.press("Try again"));
  await assert.rejects(ways!.press("Switch profile"));
  assert.deepEqual(pressed, []);
  assert.deepEqual(phone.said, [], "and nothing is said");
  // What the windows say of it (App.tsx, a further window).
  const source = (file: string) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
  assert.match(source("App.tsx"), /active=\{!setup && !settings && !switcher && !locked && !covered\}/);
  assert.match(source("screens/PageWindow.tsx"), /active=\{!locked && !covered && !switcher\}/);
});

test("the cover: a screen reader says the text once, then that there are buttons, and reaches them", () => {
  draw({ wayOut: false });
  assert.deepEqual(phone.said, ["Connecting to work.example …"]);
  const { screen } = draw();
  assert.deepEqual(phone.said, ["Connecting to work.example …", "Try again, Switch profile"]);
  // Under the finger Android looks for them within the bounds of each parent:
  // they are the cover's own, not what hangs out of the mark's column.
  const own = [screen.elements()[0].props.children].flat() as ({ type: unknown } | null)[];
  assert.equal((own.at(-1)!.type as { name?: string }).name, "WayOut");
  const spoken = screen.elements().filter((each) => each.props.accessible);
  assert.deepEqual(spoken.map((each) => [each.props.accessibilityRole, each.props.accessibilityLabel]), [["progressbar", "Connecting to work.example …"]]);
  assert.equal(spoken[0].props.children, undefined, "iOS makes one element of an accessible view: the buttons are not in it");
  const words = screen.elements().find((each) => each.props.importantForAccessibility === "no-hide-descendants")!;
  assert.ok(JSON.stringify(words.props.children).includes("Connecting to work.example"));
  // Later it stands in the column and fills it: a long address breaks there.
  const later = draw({ started: true }).screen.elements().find((each) => each.props.importantForAccessibility === "no-hide-descendants")!;
  assert.equal((later.props.style as { alignSelf?: string }).alignSelf, "stretch");
});

test("the cover: where there is no room below the text (a phone in landscape) the whole moves up, else it stays; the buttons start where the text ends", async () => {
  const tops: unknown[] = [];
  const moved = async (room: number, props: Props = {}) => {
    const { screen } = draw(props);
    const layout = (each: Props, height: number) => (each.onLayout as (event: unknown) => void)({ nativeEvent: { layout: { height } } });
    layout(screen.find("Animated.View"), room);
    const column = () => screen.elements().find((each) => (each.props.style as { transform?: unknown }[] | undefined)?.[1]?.transform)!;
    layout(screen.elements().filter((each) => each.type === "View" && each.props.onLayout).at(-1)!.props, 50);
    if (props.wayOut !== false) (typed(screen, "WayOut")!.props.onHeight as (height: number) => void)(82);
    await screen.settle();
    tops.push(typed(screen, "WayOut")?.props.top);
    return (column().props.style as { transform: { translateY: number }[] }[])[1].transform[0].translateY;
  };
  // At start-up the mark (112) sits in the middle, the text hangs below it.
  assert.equal(await moved(800), 0);
  assert.equal(await moved(800, { shift: 7 }), 7);
  assert.equal(await moved(330), -(165 + 56 + 50 + 82 - 330));
  assert.equal(await moved(330, { wayOut: false }), 0);
  // Later the smaller mark (64) and the text are the middle.
  assert.equal(await moved(330, { started: true }), 0);
  assert.equal(await moved(250, { started: true }), -((250 + 64 + 50) / 2 + 82 - 250));
  // They never reach past the cover.
  assert.deepEqual(tops, [400 + 56 + 50, 400 + 7 + 56 + 50, 330 - 82, undefined, (330 + 64 + 50) / 2, 250 - 82]);
});
