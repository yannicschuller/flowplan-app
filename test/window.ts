// The window on the instance (src/screens/Shell.tsx) without a phone: the
// component runs as in screen.ts, the web view is its props – a test makes
// the events the system sends and reads which address it was given, whether
// it is a new one (its key) and what ran in it.
import { load, show, stubs } from "./screen";

const nothing = () => {};
const listener = () => ({ remove: nothing });
const no = () => false;

// The system's own bars.
export const insets = { top: 0, right: 0, bottom: 0, left: 0 };

type State = "active" | "inactive" | "background";
const appListeners = new Set<(state: State) => void>();
const appState = {
  currentState: "active" as State,
  addEventListener: (_: string, heard: (state: State) => void) => {
    appListeners.add(heard);
    return { remove: () => void appListeners.delete(heard) };
  },
};
export const device = {
  // The app's state, as the system reports it.
  go(state: State) {
    appState.currentState = state;
    for (const each of [...appListeners]) each(state);
  },
  // Whether the instance answers its health check; the stored copy (iPhone).
  answers: true as boolean | null,
  copy: null as string | null,
  call: "idle",
  callsChanged: new Set<() => void>(),
  // The sign-in page the app opened in the system's browser.
  signIn: "",
};

Object.assign(stubs.react, {
  useImperativeHandle: (ref: { current: unknown } | null, make: () => unknown) => {
    if (ref) ref.current = make();
  },
  // The window's handle, for navigate().
  forwardRef: (component: (props: unknown, ref: unknown) => unknown) => (props: { handle?: unknown }) => component(props, props.handle ?? null),
});
stubs.react.default = stubs.react;
// With the key: another one is another web view.
const element = (type: unknown, props: object, key?: unknown) => ({ type, props: key === undefined ? props : { ...props, key } });
Object.assign(stubs["react/jsx-runtime"], { jsx: element, jsxs: element });
(globalThis as { __DEV__?: boolean }).__DEV__ = false;
class Value {
  constructor(public value: number) {}
  setValue(value: number) {
    this.value = value;
  }
  stopAnimation = nothing;
  interpolate = () => this.value;
}
Object.assign(stubs["react-native"], {
  AppState: appState,
  BackHandler: { addEventListener: listener, exitApp: nothing },
  Animated: { Value, View: "Animated.View", timing: () => ({ start: nothing, stop: nothing }) },
  Easing: { out: nothing, cubic: nothing },
});
// The files the app keeps, by address, and what went to the share sheet.
export const disk = { files: new Map<string, Buffer>(), free: 1e12, broken: false, shared: [] as { uri: string; mimeType?: string; content: Buffer }[], shareWorks: true, sheet: null as Promise<void> | null };
class Entry {
  uri: string;
  constructor(base: string | Entry, ...names: string[]) {
    this.uri = [typeof base === "string" ? base : base.uri, ...names].join("/");
  }
  get name() {
    return this.uri.split("/").at(-1)!;
  }
}
class Directory extends Entry {
  create = nothing;
  get exists() {
    return [...disk.files.keys()].some((uri) => uri.startsWith(`${this.uri}/`));
  }
  list = () => [...new Set([...disk.files.keys()].filter((uri) => uri.startsWith(`${this.uri}/`)).map((uri) => uri.slice(this.uri.length + 1).split("/")[0]))].map((name) => new Directory(this, name));
  delete() {
    for (const uri of [...disk.files.keys()]) if (uri.startsWith(`${this.uri}/`)) disk.files.delete(uri);
  }
}
class File extends Entry {
  get parentDirectory() {
    return new Directory(this.uri.slice(0, this.uri.lastIndexOf("/")));
  }
  create() {
    if (disk.files.has(this.uri)) throw new Error("exists");
    disk.files.set(this.uri, Buffer.alloc(0));
  }
  async write(content: string, options: { encoding: "base64"; append: true }) {
    if (disk.broken) throw new Error("write failed");
    disk.files.set(this.uri, Buffer.concat([disk.files.get(this.uri)!, Buffer.from(content, options.encoding)]));
  }
}

Object.assign(stubs, {
  "expo-file-system": {
    Directory,
    File,
    Paths: {
      cache: "cache:",
      get availableDiskSpace() {
        return disk.free;
      },
    },
  },
  "expo-sharing": {
    shareAsync: async (uri: string, { mimeType }: { mimeType?: string }) => {
      if (!disk.shareWorks) throw new Error("no view controller");
      disk.shared.push({ uri, mimeType, content: disk.files.get(uri)! });
      // How long the person has it open.
      await disk.sheet;
    },
  },
  "expo-network": { getNetworkStateAsync: async () => ({ isConnected: true }), addNetworkStateListener: listener },
  "react-native-webview": { WebView: "WebView" },
  "expo-linear-gradient": { LinearGradient: "LinearGradient" },
  "expo-navigation-bar": { NavigationBar: "NavigationBar" },
  "expo-application": { nativeApplicationVersion: "1.0.0" },
  "expo-crypto": { getRandomBytes: (n: number) => new Uint8Array(n).fill(7) },
  "expo-web-browser": {
    openBrowserAsync: async (url: string) => void (device.signIn = url),
    openAuthSessionAsync: async (url: string) => ((device.signIn = url), { type: "dismiss" }),
  },
  "react-native-safe-area-context": { useSafeAreaInsets: () => insets },
  "/modules/flowplan-native/src": { addEdgeSwipeListener: listener, setEdgeSwipe: nothing, setEdgeSwipeHold: nothing, armWebViews: nothing, keyboardStillOpen: no },
  "/modules/flowplan-android/src": { addBackProgressListener: listener, setLeftEdgeExclusion: nothing, setPredictiveBack: nothing, setRightEdgeExclusion: nothing },
  "/modules/flowplan-capture/src": { scannerAvailable: no, scannerModule: no },
  "/modules/flowplan-ink/src": { inkRecognitionAvailable: no, recognizeInk: nothing },
  "/modules/flowplan-ai/src": { deviceAiAvailability: nothing, deviceAiCancel: nothing, deviceAiGenerate: nothing, deviceAiLinked: no, deviceAiStream: nothing, DeviceAiError: Error },
  "/store": { store: { appDevice: () => "key", customHeaders: () => [], deviceToken: () => null } },
  "/native/device-locale": { applyDeviceClock: nothing },
  "/native/speech": { nativeSpeech: {}, speechLinked: false },
  "/native/biometric-unlock": { biometricStore: nothing },
  "/native/mail-watch": { answerMailWatch: nothing, mailWatchAvailable: no },
  "/native/background": { scheduleBackgroundRefresh: nothing },
  "/native/actions": { printPage: nothing },
  "/native/calls": {
    callsAvailable: no,
    setPageProxy: nothing,
    calls: {
      snapshot: () => ({ state: { phase: device.call } }),
      subscribe: (heard: () => void) => {
        device.callsChanged.add(heard);
        return () => void device.callsChanged.delete(heard);
      },
    },
  },
  "/window-features": { useWindowFeatures: () => ({ main: true, windows: false, windowsAvailable: false, backFocus: () => true, page: nothing, openWindow: no, shortcuts: nothing }) },
  "/certs/shell": { certificateLoadError: no },
  "/offline/native": { offlineCopy: () => ({}) },
  "/offline/copy": { copyDocument: async () => device.copy },
  "/custom-headers": {
    instanceFetch: async () => {
      if (device.answers === null) return new Promise(nothing);
      if (!device.answers) throw new TypeError("Network request failed");
      return Response.json({ status: "ok", service: "flowplan", version: "1.0.0" });
    },
  },
  "/logo-motion": { coverAnimation: () => "flow", markAnimation: () => null, SPLASH_MARK_SIZE: 100 },
  "/mark": { Mark: "Mark" },
});

export const SERVER = "https://plan.example";
type WebProps = { key?: unknown; source: { uri?: string; html?: string; baseUrl?: string } } & Record<string, (event?: unknown) => unknown>;

export function openWindow(os: "ios" | "android", props: Record<string, unknown> = {}) {
  appState.currentState = "active";
  appListeners.clear();
  const ran: string[] = [];
  const reloads: string[] = [];
  const handle = { current: null as null | { navigate: (path: string) => void; signInLink: (link: string) => void } };
  const { Shell } = load("../src/screens/Shell", os) as { Shell: unknown };
  const calls = { switcher: 0 };
  const window = show(Shell, {
    handle,
    server: SERVER,
    profile: "p1",
    onMessage: nothing,
    onAppLink: nothing,
    onProfileLink: no,
    onProfileSwitcher: () => void calls.switcher++,
    onPageLoaded: nothing,
    active: true,
    ...props,
  });
  const web = () => window.elements().find((each) => each.type === "WebView")?.props as WebProps | undefined;
  // React hands the ref the web view that is there.
  const attach = () => {
    const props = web() as unknown as { ref?: { current: unknown } } | undefined;
    if (props?.ref) props.ref.current = { injectJavaScript: (script: string) => void ran.push(script), reload: () => void reloads.push("reload"), stopLoading: nothing, goBack: nothing };
  };
  attach();
  const at = (url: string) => ({ nativeEvent: { url, title: "", canGoBack: false, loading: false } });
  return Object.assign(window, {
    web,
    ran,
    reloads,
    calls,
    navigate: (path: string) => handle.current!.navigate(path),
    // The browser hands the code back.
    signedIn: (code: string) => handle.current!.signInLink(`flowplan://sign-in?${new URLSearchParams({ server: SERVER, challenge: new URL(device.signIn).searchParams.get("challenge")!, code })}`),
    // The page is there, at this address.
    async arrives(url: string) {
      attach();
      web()!.onLoadStart(at(url));
      web()!.onNavigationStateChange(at(url).nativeEvent);
      web()!.onLoad(at(url));
      web()!.onLoadEnd(at(url));
      await window.settle();
    },
    // A tap on a link; whether the web view may load it itself.
    async taps(url: string) {
      attach();
      const loads = web()!.onShouldStartLoadWithRequest({ url, isTopFrame: true, mainDocumentURL: url, navigationType: "click" });
      await window.settle();
      return loads;
    },
    // The page went on to another place of itself (its hash).
    async moves(url: string) {
      web()!.onNavigationStateChange(at(url).nativeEvent);
      await window.settle();
    },
    // The page runs and tells the app something.
    async says(message: object) {
      const token = /const switcherToken = "([^"]+)"/.exec(String(web()!.injectedJavaScriptBeforeContentLoaded))![1];
      web()!.onMessage({ nativeEvent: { data: JSON.stringify({ ...message, token }), url: `${SERVER}/` } });
      await window.settle();
    },
    async processEnds() {
      attach();
      (os === "ios" ? web()!.onContentProcessDidTerminate : web()!.onRenderProcessGone)();
      await window.settle();
    },
  });
}
