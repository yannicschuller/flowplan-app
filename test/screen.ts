// One of the app's screens without a phone: the component itself runs with a
// small set of React's hooks, its native modules are stubbed, and what it
// returns is not rendered further. A test reads its texts, presses its
// buttons by their title, and changes its props as App.tsx does.
import { createRequire, registerHooks } from "node:module";

type Cell = { value?: unknown; deps?: unknown[]; effect?: (() => unknown) | null; cleanup?: unknown };
let cells: Cell[] = [];
let at = 0;
let dirty = false;
const same = (a?: unknown[], b?: unknown[]) => !!a && !!b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
const cell = (make: () => Cell) => (cells[at] ??= make()) && cells[at++];
const useMemo = (make: () => unknown, deps?: unknown[]) => {
  const own = cell(() => ({}));
  if (!same(own.deps, deps)) Object.assign(own, { value: make(), deps });
  return own.value;
};
const useEffect = (effect: () => unknown, deps?: unknown[]) => {
  const own = cell(() => ({}));
  if (!same(own.deps, deps)) Object.assign(own, { deps, effect });
};
const react = {
  useState(initial: unknown) {
    const own = cell(() => ({ value: typeof initial === "function" ? initial() : initial }));
    const set = (next: unknown) => {
      const value = typeof next === "function" ? next(own.value) : next;
      if (Object.is(value, own.value)) return;
      own.value = value;
      dirty = true;
    };
    return [own.value, set];
  },
  useRef: (initial: unknown) => cell(() => ({ value: { current: initial } })).value,
  useMemo,
  useCallback: (callback: unknown, deps?: unknown[]) => useMemo(() => callback, deps),
  useEffect,
  useSyncExternalStore(subscribe: (changed: () => void) => unknown, snapshot: () => unknown) {
    useEffect(() => subscribe(() => void (dirty = true)), [subscribe]);
    return snapshot();
  },
  forwardRef: (component: unknown) => component,
  createContext: (value: unknown) => ({ value, Provider: "Provider" }),
  useContext: (context: { value: unknown }) => context.value,
};
const element = (type: unknown, props: unknown) => ({ type, props });

const alerts: { title: string; buttons: { text: string; onPress?: () => unknown }[] }[] = [];
class Value {
  constructor(public value: number) {}
  setValue(value: number) {
    this.value = value;
  }
  stopAnimation = () => {};
  interpolate = () => this.value;
}
const names = "ActivityIndicator Image KeyboardAvoidingView Modal Pressable ScrollView Switch Text TextInput View";
// Its state is read anew each time: a stub that is replaced after the first
// screen was loaded reaches no screen.
export const phone = {
  os: "ios" as "ios" | "android",
  scheme: "light" as "light" | "dark",
  height: 844,
  keyboard: 0,
  quiet: false,
  settingsOpened: 0,
  deleted: [] as string[],
  said: [] as string[],
  // The on-screen keyboard opens (its height) or closes (0).
  showKeyboard(height: number) {
    phone.keyboard = height;
    // iOS says where its frame goes before it moves.
    const names = [height ? "keyboardDidShow" : "keyboardDidHide", ...(phone.os === "ios" ? ["keyboardWillChangeFrame"] : [])];
    for (const [name, heard] of keyboards) if (names.includes(name)) heard({ endCoordinates: frame(height) });
  },
};
// Android 13 to 15 with the predictive back: the gesture and the button are the
// app's only while it has said so, otherwise the system leaves the app.
const back = { taken: false, heard: new Set<(event: unknown) => void>() };
// Whether it came to the app.
export function goBack() {
  if (!back.taken) return false;
  for (const heard of [...back.heard]) heard({ phase: "commit", progress: 1, edge: "left" });
  return true;
}
// The native side is asked: what the app did not know is told like above,
// unless React Native knew already (`quiet`).
const keyboardAsked = async (known: number) => {
  if (phone.keyboard > 0 !== known > 0 && !phone.quiet) phone.showKeyboard(phone.keyboard);
  return phone.keyboard;
};
const frame = (height: number) => ({ height, width: 390, screenX: 0, screenY: phone.height - height });
const keyboards = new Set<[string, (event: unknown) => void]>();
// By module: what a screen imports. A test adds those of its screen.
export const stubs: Record<string, Record<string, unknown>> = {
  react: { ...react, default: react },
  "react/jsx-runtime": { jsx: element, jsxs: element, Fragment: "Fragment" },
  "react-native": {
    ...Object.fromEntries(names.split(" ").map((name) => [name, name])),
    Animated: { Value, View: "Animated.View", timing: () => ({ start: () => {}, stop: () => {} }) },
    Easing: { out: () => {}, cubic: () => {} },
    BackHandler: { addEventListener: () => ({ remove: () => {} }), exitApp: () => {} },
    Alert: { alert: (title: string, _text?: string, buttons: (typeof alerts)[number]["buttons"] = []) => void alerts.push({ title, buttons }) },
    AccessibilityInfo: { announceForAccessibilityWithOptions: (text: string) => void phone.said.push(text) },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
    Keyboard: {
      addListener(name: string, heard: (event: unknown) => void) {
        const own: [string, (event: unknown) => void] = [name, heard];
        keyboards.add(own);
        // Open already as a screen starts to listen, if it has a height.
        if (name === "keyboardDidShow" && phone.keyboard) heard({ endCoordinates: { height: phone.keyboard } });
        return { remove: () => void keyboards.delete(own) };
      },
      metrics: () => (phone.keyboard ? frame(phone.keyboard) : undefined),
    },
    Dimensions: { get: () => ({ width: 390, height: phone.height }) },
    Linking: { openSettings: async () => void phone.settingsOpened++ },
    Platform: {
      get OS() {
        return phone.os;
      },
    },
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1, absoluteFill: {} },
    NativeModules: {},
    findNodeHandle: () => null,
    useColorScheme: () => phone.scheme,
    useWindowDimensions: () => ({ width: 390, height: phone.height }),
  },
  "expo-status-bar": { StatusBar: "StatusBar" },
  "react-native-safe-area-context": {},
  "react-native-svg": { default: "Svg", Circle: "Circle", Line: "Line", Path: "Path", Rect: "Rect" },
  "expo-localization": { getLocales: () => [{ languageTag: "en-GB", languageCode: "en" }], getCalendars: () => [] },
  "expo-file-system": {
    File: class {
      constructor(private uri: string) {}
      base64 = async () => "AAAA";
      delete = () => void phone.deleted.push(this.uri);
    },
  },
  "/native/motion": { useMotion: () => "normal", currentMotion: () => "normal" },
  "/modules/flowplan-android/src": {
    addBackProgressListener: (heard: (event: unknown) => void) => {
      back.heard.add(heard);
      return { remove: () => void back.heard.delete(heard) };
    },
    setLeftEdgeExclusion: () => {},
    setPredictiveBack: (taken: boolean) => void (back.taken = taken),
    setRightEdgeExclusion: () => {},
  },
  "/modules/flowplan-native/src": { donateShortcut: () => {}, keyboardHeight: keyboardAsked },
};
const stubOf = (specifier: string) => Object.keys(stubs).find((name) => (name.startsWith("/") ? specifier.endsWith(name) : specifier === name));
registerHooks({
  resolve: (specifier, context, next) => {
    const name = stubOf(specifier);
    return name ? { url: `stub:${name}`, format: "module", shortCircuit: true } : next(specifier, context);
  },
  load: (url, context, next) => {
    if (!url.startsWith("stub:")) return next(url, context);
    const name = url.slice(5);
    const source = Object.keys(stubs[name])
      .map((key) => (key === "default" ? `export default stubs.default;` : `export const ${key} = stubs.${key};`))
      .join("\n");
    return { format: "module", source: `const stubs = globalThis.screenStubs[${JSON.stringify(name)}];\n${source}`, shortCircuit: true };
  },
});
(globalThis as { screenStubs?: unknown }).screenStubs = stubs;
const require = createRequire(import.meta.url);
// A module of the app, read anew: some decide by the system as they load.
export function load(path: string, os: "ios" | "android" = "ios") {
  phone.os = os;
  delete require.cache[require.resolve(path)];
  return require(path) as Record<string, unknown>;
}

type Element = { type: unknown; props: Record<string, unknown> };
const walk = (node: unknown, visit: (each: Element) => void) => {
  if (Array.isArray(node)) return node.forEach((each) => walk(each, visit));
  if (!node || typeof node !== "object" || !("props" in node)) return;
  visit(node as Element);
  walk((node as Element).props.children, visit);
};

export function show<P extends object>(component: unknown, first: P) {
  const own: Cell[] = [];
  let props = first;
  let tree: unknown = null;
  const render = () => {
    cells = own;
    for (let run = 0; run < 100; run++) {
      dirty = false;
      at = 0;
      tree = (component as (props: P) => unknown)(props);
      if (dirty) continue;
      for (const each of own) {
        if (!each.effect) continue;
        const effect = each.effect;
        each.effect = null;
        if (typeof each.cleanup === "function") each.cleanup();
        each.cleanup = effect();
      }
      if (!dirty) return;
    }
    throw new Error("renders without an end");
  };
  render();
  const all = () => {
    const found: Element[] = [];
    walk(tree, (each) => found.push(each));
    return found;
  };
  // The header is drawn without hooks: only its elements.
  const inHeader = () => {
    const own = all().find((each) => (each.type as { name?: string }).name === "SheetHeader");
    const found: Element[] = [];
    if (own) walk((own.type as (props: unknown) => unknown)(own.props), (each) => found.push(each));
    return found;
  };
  const screen = {
    // The promises that are through, and what they changed.
    async settle() {
      for (let i = 0; i < 10; i++) {
        await new Promise((resolve) => setImmediate(resolve));
        if (dirty) render();
      }
    },
    async give(next: Partial<P>) {
      props = { ...props, ...next };
      render();
      await screen.settle();
    },
    // Off the screen: its effects end.
    leave: () => own.forEach((each) => typeof each.cleanup === "function" && each.cleanup()),
    elements: all,
    find: (type: string) => all().find((each) => each.type === type)!.props,
    // The way out in the sheet's header (SheetHeader.tsx) is found by its word.
    button: (title: string) =>
      (all().find((each) => each.props.title === title) ?? inHeader().find((each) => each.type === "Pressable" && each.props.accessibilityLabel === title))?.props as { onPress: () => void; disabled?: boolean; busy?: boolean } | undefined,
    header: inHeader,
    async press(title: string) {
      const button = screen.button(title);
      if (!button || button.disabled) throw new Error(`no button "${title}"`);
      button.onPress();
      await screen.settle();
    },
    async type(label: string, text: string) {
      (all().find((each) => each.props.accessibilityLabel === label)!.props.onChangeText as (text: string) => void)(text);
      await screen.settle();
    },
    // Everything written on it, one string per text.
    texts: () => all().filter((each) => each.type === "Text").map((each) => [each.props.children].flat(3).filter((part) => typeof part === "string").join("")),
    // Whether a time runs on it (the screens' Elapsed).
    running: () => all().some((each) => typeof each.props.since === "number"),
    // The question the screen asked last, answered with a button of it.
    asked: () => alerts.at(-1)?.title ?? null,
    async answer(text: string) {
      const question = alerts.pop();
      const button = question?.buttons.find((each) => each.text === text);
      if (!button) throw new Error(`no answer "${text}"`);
      void button.onPress?.();
      await screen.settle();
    },
  };
  return screen;
}
