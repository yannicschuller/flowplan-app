// Native pieces of the Flowplan app that no Expo module covers (Swift in
// ios/, Kotlin in android/).
import { Platform } from "react-native";
import { requireOptionalNativeModule, type EventSubscription } from "expo";

export type TimerOptions = {
  title: string;
  text: string;
  label: string;
  start: number;
  url: string;
  channelId: string;
  channelName: string;
  channelDescription: string;
  // "Stop" (flowplan#1165, src/timer-stop.ts): the button's text; empty or
  // left out: no button (while the instance is asked).
  stopLabel?: string;
  // A Wear OS watch shows it too (flowplan#1471, src/native/wear.ts): an
  // ordinary silent notification instead of an ongoing one, which Wear OS
  // does not bridge.
  bridge?: boolean;
};

// The "Timer" tile in Quick Settings (Android, TimerTileService.kt): whether
// a timer runs, the line under the tile's name, and what it says while a tap
// is answered (src/timer-stop.ts timerTile).
export type TimerTileOptions = { active: boolean; subtitle: string; starting: string; stopping: string };

// What Swift did with "Stop" in the timer's Live Activity (iOS,
// FlowplanTimerStop.swift): ok – stopped, its Live Activity ended – or not
// (the Live Activity stays, a notification says so).
export type TimerStopEvent = { ok: boolean };

// Apple Pencil double-tap or squeeze, with the action set in the iPad's
// settings (lib/stylus.ts in Flowplan).
export type PencilAction = {
  gesture: "tap" | "squeeze";
  preferred: "switchEraser" | "switchPrevious" | "showColorPalette" | "showInkAttributes" | "showContextualPalette" | "ignore";
};

// The configurable widgets' session (iOS: the widget extension reads it
// from the App Group's keychain). token null: signed out.
// headers: the profile's custom HTTP headers for its instance (flowplan#860).
// hours24: the clock its times of day show with (the person's time format,
// flowplan#1276); missing: the system's.
export type WidgetSession = { server: string; token: string | null; profile: string; lang: string; headers?: Record<string, string>; hours24?: boolean };
// What handing the session over did: "written" (new or changed), "recovered"
// (the same token had been marked as refused: cleared), "cleared" (signed
// out), "unchanged", or "failed" (the keychain refused – Console.app,
// subsystem app.flowplan.mobile). The module reloads the widgets for the
// first three.
export type WidgetSessionResult = "written" | "recovered" | "cleared" | "unchanged" | "failed";
// Every profile for the widgets' "Profile" setting, each with its own
// session (widgets/suite.ts → widgetProfilesFor). Only on the phone: the
// extension sends each instance its own token only.
export type WidgetProfileEntry = { id: string; name: string; color: string; colorDark: string; server: string; token: string | null; lang: string; active: boolean; headers?: Record<string, string>; hours24?: boolean };

// The last action of a widget's button that went wrong (iOS: kept by the
// widget extension in the App Group). status 0: not reached.
export type WidgetActionError = { action: string; status: number; message: string; at: number };

// An ongoing notification (Android): Android's counterpart of a Live
// Activity – focus, meeting, import/export, voice memo, incident.
export type OngoingOptions = {
  id: string;
  channelId: string;
  channelName: string;
  channelDescription: string;
  title: string;
  text: string;
  label: string;
  url: string;
  // A running clock: up from `start`, or down to `end` (ms).
  start?: number;
  end?: number;
  // 0–100, or -1 for indeterminate; left out without a bar.
  progress?: number;
  // Buttons that open the app with a link – or, with `click`, run in the
  // background through the widget task (src/native/widget-task.ts), also
  // from a watch; the link is the fallback without a widget provider.
  actions?: { label: string; url: string; click?: string }[];
  // A Wear OS watch shows it too (TimerOptions.bridge).
  bridge?: boolean;
};

type NativeModule = {
  getManagedServer(): string | null;
  installSource?(): string;
  setWidgetSession?(session: WidgetSession | null): WidgetSessionResult | null | void;
  setWidgetProfiles?(profiles: WidgetProfileEntry[]): "written" | "unchanged" | "failed" | null | void;
  widgetPushToken?(): Promise<string | null>;
  widgetAccents?(): Record<string, string> | null;
  reloadWidgets?(): void;
  widgetActionError?(): WidgetActionError | null;
  consumePendingLink?(): string | null;
  donateShortcut?(name: string): void;
  showOngoing?(options: OngoingOptions): void;
  hideOngoing?(id: string): void;
  showTimer(options: TimerOptions): void;
  hideTimer(): void;
  setTimerTile?(options: TimerTileOptions): void;
  setTimerStopTexts?(texts: { title: string; body: string }): void;
  startPencil(): void;
  setEdgeSwipe?(enabled: boolean): void;
  setEdgeSwipeMotion?(motion: string): void;
  setEdgeSwipeHold?(held: boolean): void;
  offlineRead?(path: string): Promise<string | null>;
  offlineWrite?(path: string, base64: string): Promise<void>;
  offlineReadText?(path: string): Promise<string | null>;
  offlineWriteText?(path: string, text: string): Promise<void>;
  offlineRemove?(path: string): Promise<void>;
  offlineList?(path: string): Promise<string[]>;
  offlineAvailable?(): Promise<number>;
  inspectCertificate?(origin: string): Promise<InspectedCertificate | null>;
  setCertificatePins?(pins: { host: string; sha256: string }[]): void;
  armWebViews?(): Promise<number>;
  nameDownloads?(): Promise<void>;
  keyboardHeight?(known: number): Promise<number>;
  forgetWebSession?(origin: string): Promise<boolean>;
  canInstallUpdates?(): boolean;
  openInstallSettings?(): Promise<boolean>;
  inspectUpdate?(uri: string): Promise<UpdateApk | null>;
  installUpdate?(uri: string): Promise<InstallOutcome>;
  addListener(event: "onPencil", listener: (action: PencilAction) => void): EventSubscription;
  addListener(event: "onEdgeSwipe", listener: () => void): EventSubscription;
  addListener(event: "onAppLink", listener: (event: { url: string }) => void): EventSubscription;
  addListener(event: "onTimerStop", listener: (event: TimerStopEvent) => void): EventSubscription;
};

const native = requireOptionalNativeModule<NativeModule>("FlowplanNative");

// The address a managed installation suggests (MDM / EMM, key "server").
export function getManagedServer(): string | null {
  try {
    return native?.getManagedServer() ?? null;
  } catch {
    return null;
  }
}

// iOS: where this build came from – "appStore", "sandbox" (TestFlight or a
// development build) or "none"; null on Android and on an older build.
export function installSource(): "appStore" | "sandbox" | "none" | null {
  if (Platform.OS !== "ios") return null;
  try {
    const source = native?.installSource?.();
    return source === "appStore" || source === "sandbox" || source === "none" ? source : null;
  } catch {
    return null;
  }
}

// Android: the running timer as an ongoing notification with a running clock.
export function showTimer(options: TimerOptions) {
  if (Platform.OS === "android") native?.showTimer(options);
}
export function hideTimer() {
  if (Platform.OS === "android") native?.hideTimer();
}
// Android: the "Timer" tile in Quick Settings (older builds have none).
export function setTimerTile(options: TimerTileOptions) {
  if (Platform.OS !== "android") return;
  try {
    native?.setTimerTile?.(options);
  } catch {}
}

// iOS: the texts of the notification Swift sends when "Stop" in the timer's
// Live Activity did not work (the app's language; kept for when it is not
// running).
export function setTimerStopTexts(texts: { title: string; body: string }) {
  if (Platform.OS !== "ios") return;
  try {
    native?.setTimerStopTexts?.(texts);
  } catch {}
}
// iOS: Swift stopped the timer from its Live Activity (or could not).
export function addTimerStopListener(listener: (event: TimerStopEvent) => void) {
  if (Platform.OS !== "ios" || !native) return { remove() {} };
  try {
    return native.addListener("onTimerStop", listener);
  } catch {
    return { remove() {} };
  }
}

// iPad: Apple Pencil double-tap and squeeze.
export function addPencilListener(listener: (action: PencilAction) => void) {
  if (Platform.OS !== "ios" || !native) return { remove() {} };
  const subscription = native.addListener("onPencil", listener);
  native.startPencil();
  return subscription;
}

// iOS: the swipe from the left edge for "back" (Shell.tsx asks the page).
// On while the window on the instance is in front and back does something.
export function setEdgeSwipe(enabled: boolean) {
  if (Platform.OS !== "ios") return;
  try {
    native?.setEdgeSwipe?.(enabled);
  } catch {}
}
// How the swipe's chevron moves (src/motion.ts): "normal" scales and slides,
// "reduced" only fades, "off" neither. Older builds without it keep "normal".
export function setEdgeSwipeMotion(motion: "normal" | "reduced" | "off") {
  if (Platform.OS !== "ios") return;
  try {
    native?.setEdgeSwipeMotion?.(motion);
  } catch {}
}
// While the page says a finger holds a block handle at the left edge
// (flowplan#1315), the swipe leaves that finger to the page. Older builds
// without it keep the swipe as before.
export function setEdgeSwipeHold(held: boolean) {
  if (Platform.OS !== "ios") return;
  try {
    native?.setEdgeSwipeHold?.(held);
  } catch {}
}
export function addEdgeSwipeListener(listener: () => void) {
  if (Platform.OS !== "ios" || !native) return { remove() {} };
  return native.addListener("onEdgeSwipe", listener);
}

// iOS: the session of the configurable widgets; their settings stay when it
// is cleared (signed out), their answers go.
export function setWidgetSession(session: WidgetSession | null): WidgetSessionResult | null {
  if (Platform.OS !== "ios") return null;
  try {
    return native?.setWidgetSession?.(session) || null;
  } catch {
    return "failed";
  }
}
// iOS: every profile's session for widgets set to a profile (written to the
// App Group's keychain, the list of names and colours to its defaults);
// "written" when something changed.
export function setWidgetProfiles(profiles: WidgetProfileEntry[]): "written" | "unchanged" | "failed" | null {
  if (Platform.OS !== "ios") return null;
  try {
    return native?.setWidgetProfiles?.(profiles) || null;
  } catch {
    return "failed";
  }
}

// iOS: the instances' accents as the widgets' answers last said (profile id
// → "#rrggbb").
export function widgetAccents(): Record<string, string> {
  if (Platform.OS !== "ios") return {};
  try {
    return native?.widgetAccents?.() ?? {};
  } catch {
    return {};
  }
}

// iOS 26: WidgetKit's push token for the app's widgets (hex), null before
// iOS 26, before WidgetKit made one, or without a widget on a screen.
export async function widgetPushToken(): Promise<string | null> {
  if (Platform.OS !== "ios") return null;
  try {
    const token = await native?.widgetPushToken?.();
    return typeof token === "string" && token ? token : null;
  } catch {
    return null;
  }
}

export function reloadWidgets() {
  if (Platform.OS !== "ios") return;
  try {
    native?.reloadWidgets?.();
  } catch {}
}

export function widgetActionError(): WidgetActionError | null {
  if (Platform.OS !== "ios") return null;
  try {
    return native?.widgetActionError?.() ?? null;
  } catch {
    return null;
  }
}

// iOS: links from App Shortcuts and Siri that opened the app.
export function consumePendingLink(): string | null {
  if (Platform.OS !== "ios") return null;
  try {
    return native?.consumePendingLink?.() ?? null;
  } catch {
    return null;
  }
}
export function addAppLinkListener(listener: (url: string) => void) {
  if (Platform.OS !== "ios" || !native) return { remove() {} };
  return native.addListener("onAppLink", ({ url }) => listener(url));
}

// iOS: tells Siri what the person does, for suggestions.
export function donateShortcut(name: "note" | "voice" | "timer" | "focus" | "today") {
  if (Platform.OS !== "ios") return;
  try {
    native?.donateShortcut?.(name);
  } catch {}
}

// Android: ongoing notifications for focus, meetings, imports, voice memos
// and incidents.
export function showOngoing(options: OngoingOptions) {
  if (Platform.OS !== "android") return;
  try {
    native?.showOngoing?.(options);
  } catch {}
}
export function hideOngoing(id: string) {
  if (Platform.OS !== "android") return;
  try {
    native?.hideOngoing?.(id);
  } catch {}
}

// iOS: the files of the offline copies (src/offline/store.ts) in the app's
// container, protected until the first unlock and kept out of backups
// (FlowplanOfflineFiles.swift). null where the app has none (Android: the
// web view's service worker keeps the copy there, as in a browser; an
// older build without the functions).
export type OfflineFileSystem = {
  read(path: string): Promise<string | null>;
  write(path: string, base64: string): Promise<void>;
  readText(path: string): Promise<string | null>;
  writeText(path: string, text: string): Promise<void>;
  remove(path: string): Promise<void>;
  list(path: string): Promise<string[]>;
  available(): Promise<number>;
};
export function offlineFileSystem(): OfflineFileSystem | null {
  const m = native;
  if (Platform.OS !== "ios" || !m?.offlineRead || !m.offlineWrite || !m.offlineReadText || !m.offlineWriteText || !m.offlineRemove || !m.offlineList || !m.offlineAvailable) return null;
  return {
    read: (path) => m.offlineRead!(path),
    write: (path, base64) => m.offlineWrite!(path, base64),
    readText: (path) => m.offlineReadText!(path),
    writeText: (path, text) => m.offlineWriteText!(path, text),
    remove: (path) => m.offlineRemove!(path),
    list: (path) => m.offlineList!(path),
    available: () => m.offlineAvailable!(),
  };
}

// The certificate an HTTPS instance presents (src/certs/review.ts): the chain
// as base64 DER, leaf first, and whether the system trusts it for that host
// (iOS: the trust evaluation of the TLS challenge; Android: the platform's
// trust manager with the app's network security config). Nothing is sent to
// the instance – the handshake is cancelled right after the certificate
// arrived. null: no TLS answer at all (not reachable) or an older build.
export type InspectedCertificate = { chain: string[]; trusted: boolean };
export async function inspectCertificate(origin: string): Promise<InspectedCertificate | null> {
  try {
    const result = await native?.inspectCertificate?.(origin);
    return result && Array.isArray(result.chain) && result.chain.length ? { chain: result.chain.map(String), trusted: result.trusted === true } : null;
  } catch {
    return null;
  }
}

// A profile removed while another one is active (#651): the web view's
// cookies of its instance go – the sign-in of that address on this device –
// and, on Android, what its pages stored (WebStorage, per origin). Only
// cookies of exactly its host: a domain cookie may be another instance's.
// false: not done (an older build, or the system refused).
export async function forgetWebSession(origin: string): Promise<boolean> {
  try {
    return (await native?.forgetWebSession?.(origin)) === true;
  } catch {
    return false;
  }
}

// Android: the certificates the person trusted, per host (src/certs/pins.ts).
// The app's own requests (OkHttp) and the web views accept exactly these
// there; the native side keeps them for background work without the app.
export function setCertificatePins(pins: { host: string; sha256: string }[]) {
  if (Platform.OS !== "android") return;
  try {
    native?.setCertificatePins?.(pins);
  } catch {}
}

// Android: the on-screen keyboard's height, 0 without one (flowplan#1572);
// where one is open and none was `known`, or the other way round, React Native
// looks again too and says so (keyboardDidHide, keyboardDidShow), unless it
// knew already. `known` where it cannot be told.
export async function keyboardHeight(known: number): Promise<number> {
  if (Platform.OS !== "android") return known;
  try {
    return (await native?.keyboardHeight?.(known)) ?? known;
  } catch {
    return known;
  }
}

// Android: lets the web views of the window accept the pinned certificates
// (PinnedWebViewClient.kt; react-native-webview cancels every certificate
// error). Answers how many web views it newly armed – 0 when they all were
// (then a certificate error is a real one).
export async function armWebViews(): Promise<number> {
  if (Platform.OS !== "android") return 0;
  try {
    return (await native?.armWebViews?.()) ?? 0;
  } catch {
    return 0;
  }
}

// Android: links with "download" save the file under the name the instance
// sends (NamedDownloads.kt; react-native-webview's listener made every ending
// ".bin", flowplan#2130). For each new web view; again does no harm.
export function nameDownloads(): void {
  if (Platform.OS === "android") void native?.nameDownloads?.().catch(() => {});
}

// Android outside the stores: installing an update in the app
// (src/android-update.ts, AppUpdates.kt). The APK lies in the cache's
// flowplan-updates folder; anywhere else the module refuses it.
export type UpdateApk = { packageName: string; versionCode: number; size: number; sha256: string };
export type InstallOutcome = "installed" | "cancelled" | "failed";
export type UpdateInstaller = {
  // Whether "Install unknown apps" is on for Flowplan.
  canInstall(): boolean;
  // Opens that switch in the settings; whether it is on after the person returns.
  openSettings(): Promise<boolean>;
  // The APK's package, versionCode, size and SHA-256 (null: not an APK Android can read).
  inspect(uri: string): Promise<UpdateApk | null>;
  // Android's installer for it; how it closed.
  install(uri: string): Promise<InstallOutcome>;
};
// null on iOS and on an older build without the functions (then the browser downloads it).
export function updateInstaller(): UpdateInstaller | null {
  const m = native;
  if (Platform.OS !== "android" || !m?.canInstallUpdates || !m.openInstallSettings || !m.inspectUpdate || !m.installUpdate) return null;
  return {
    canInstall: () => {
      try {
        return m.canInstallUpdates!();
      } catch {
        return false;
      }
    },
    openSettings: () => m.openInstallSettings!(),
    inspect: async (uri) => {
      const apk = await m.inspectUpdate!(uri);
      return apk && typeof apk.versionCode === "number" ? apk : null;
    },
    install: (uri) => m.installUpdate!(uri),
  };
}
