// The window on the instance: a system web view (WKWebView, Android System
// WebView) between status bar and home indicator / navigation bar. Those
// areas take the colours the page has at its top and bottom edge, so header
// and footer run into the system bars like in a native app. Pages that scroll
// as a whole (sign-in) keep their colours while scrolling, and content fades
// out at the edges instead of being cut.
//
// Without a connection the window shows the profile's offline copy (iOS,
// src/offline/): the instance's page as it was last stored, at the
// instance's address, its files from the copy. Back online it gives way to
// the live page once nobody is typing – at once when the instance runs
// another build than the copy's (src/offline/stale.ts). Only without a copy
// does the app's own offline screen show – with "Switch profile", also when
// the address answers with an error page and no Flowplan behind it (#69).
// Until a page is there, "Connecting to …" covers the window; an instance
// that does not answer within seconds leads to the copy or the offline
// screen instead of an empty window (src/connecting.ts, #203).
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { Alert, AppState, BackHandler, Keyboard, Linking, Platform, StyleSheet, useWindowDimensions, View } from "react-native";
import * as Network from "expo-network";
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from "react-native-webview";
import { LinearGradient } from "expo-linear-gradient";
import { StatusBar } from "expo-status-bar";
import { NavigationBar } from "expo-navigation-bar";
import * as Application from "expo-application";
import * as Crypto from "expo-crypto";
import { sha256Base64 } from "../sha256";
import { store } from "../store";
import * as WebBrowser from "expo-web-browser";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { addEdgeSwipeListener, nameDownloads, setEdgeSwipe, setEdgeSwipeHold, type PencilAction } from "../../modules/flowplan-native/src";
import { addBackProgressListener, setLeftEdgeExclusion, setPredictiveBack, setRightEdgeExclusion } from "../../modules/flowplan-android/src";
import { scannerAvailable, scannerModule } from "../../modules/flowplan-capture/src";
import { scanEntryShown, scanMode } from "../capture";
import { inkRecognitionAvailable, recognizeInk } from "../../modules/flowplan-ink/src";
import { deviceAiAvailability, deviceAiCancel, deviceAiGenerate, deviceAiLinked, deviceAiStream, DeviceAiError } from "../../modules/flowplan-ai/src";
import { afterAnswer, backAction, edgeExclusion, edgeSwipeBack, forwardExclusion, pageEdgeOf, parseBackProgress, previewsBack, type EdgeSwipeMode } from "../back";
import {
  backProgressScript,
  backScript,
  bridgeScript,
  clockScript,
  downloadScript,
  parsePageMessage,
  pencilScript,
  registerScript,
  safeAreasScript,
  signOutScript,
  unregisterScript,
  windowsScript,
  type PageMessage,
} from "../bridge-script";
import { deviceHours24, t } from "../i18n";
import { applyDeviceClock } from "../native/device-locale";
import { inkFailure, inkId, inkRequest, inkScript, InkRuns, type InkDetail } from "../ink-bridge";
import { aiCall, aiFailure, aiScript, type AiDetail } from "../ai-bridge";
import { SpeechHost, speechScript, type SpeechDetail } from "../speech-bridge";
import { nativeSpeech, speechLinked } from "../native/speech";
import { biometricAllowed, biometricCall, biometricFailure, BiometricGate, biometricScript, runBiometricCall, type BiometricDetail } from "../biometric-unlock";
import { biometricStore } from "../native/biometric-unlock";
import { decide, isMainFrame, loadStarted, mayStay, missedSignIn, navigationState, pageRendered } from "../navigation";
import { checkServer, fetchRequest, instanceAnswers, originOf, shortServer } from "../server";
import { ofLeftInstance, type LoadedPage } from "../pending-path";
import { acceptSignIn, base64Url, beginSignIn, PendingSignIns, redeemScript, signInAnswerScript, SignInStarts, signInVia } from "../sign-in";
import { openPasskeySheet, passkeyAnswerScript, passkeySheetUrl, passkeyState, PendingPasskey, type PasskeyStatus } from "../passkey";
import { keyboardSpace, parseInsets, safeAreaMode, type SafeAreaMode } from "../safe-areas";
import { textScaleOf, textScaleScript } from "../text-scale";
import { BACKGROUND, useKeyboardRelease, usePalette } from "../ui";
import { mailWatchScript, parseMailWatchCall } from "../mail-watch";
import { answerMailWatch, mailWatchAvailable } from "../native/mail-watch";
import { scheduleBackgroundRefresh } from "../native/background";
import { useWindowFeatures } from "../window-features";
import { switcherRequest } from "../profile-picker";
import { fromBridge } from "../bridge-token";
import { PageProxy } from "../calls/page-proxy";
import { calls, callsAvailable, setPageProxy } from "../native/calls";
import { printPage } from "../native/actions";
import { useDownloads } from "../native/downloads";
import { Offline, type OfflineReason } from "./Offline";
import { errorPageStep, httpErrorOnInstance, probePage, RELOAD_AGAIN_MS } from "../error-page";
import { Connecting } from "./Connecting";
import { DownloadProgress } from "./DownloadProgress";
import { connectStep, nextTick, offersWayOut, PROBE_TIMEOUT_MS, retryDelay, startConnect, wayOutAt, type ConnectEvent } from "../connecting";
import { networkConnected, onNetworkChange } from "../network-changes";
import { certificateLoadError } from "../certs/shell";
import { copyDocument } from "../offline/copy";
import { refreshScript, reachedScript, returnScript } from "../offline/loader";
import { offlineAnswer, parseOfflineMessage } from "../offline/messages";
import { offlineCopy } from "../offline/native";
import { setOfflineRefreshHook } from "../offline/refresh-hook";
import { offlineEnableScript, offlineStatusScript } from "../offline-offer";
import { animatesStatusBar, switchTransition } from "../motion";
import { currentMotion, useMotion } from "../native/motion";
import { instanceFetch } from "../custom-headers";
import { answerBuild, copyOnReach, forgetCopyPage, pageBuild, parseStaleMessage, staleAction, type StaleMessage } from "../offline/stale";
import { openPageOf, ProcessEnds, type AfterEnd } from "../web-process";

export type ShellHandle = {
  // Opens a path of the instance ("/#inbox"); in the open page when possible.
  navigate: (path: string) => void;
  reload: () => void;
  // Handles flowplan://sign-in links that arrive from outside.
  signInLink: (link: string) => void;
  // Handles flowplan://passkey, the callback of "Passkey hinzufügen" (passkey.ts).
  passkeyLink: (link: string) => void;
  // Registers this installation for the page's session (device token, push).
  register: (body: Record<string, unknown>) => void;
  unregister: (installationId: string) => void;
  // Hands an Apple Pencil double-tap or squeeze to the page (whiteboard,
  // image markup: lib/stylus.ts in Flowplan).
  pencil: (action: PencilAction) => void;
  // Signs the web view out of the instance; resolves when done (at most 3 s).
  signOut: () => Promise<void>;
  // Runs the app's answers in the instance's page, in order (a voice note:
  // src/voice-bridge.ts).
  deliver: (scripts: string[]) => void;
  // Offline use (src/offline-offer.ts): the live page switches it on, or
  // reports where it stands; nothing on the stored copy or another page.
  offline: (op: "enable" | "status") => void;
  // The page's focused field lets go (the app lock).
  blur: () => void;
};

type Props = {
  server: string;
  // The path the web view loads first (a further window's page,
  // screens/PageWindow.tsx); the instance's start without one.
  start?: string | null;
  // The path that waits for a profile (App.tsx, src/pending-path.ts): its
  // instance is loaded there at once, also after a switch.
  entry?: (profile: string) => string | null;
  // The active profile: its offline copy (iOS); its name for the switch
  // to it (#428).
  profile: string;
  profileName?: string;
  onMessage: (message: PageMessage) => void;
  onAppLink: (link: string) => void;
  // A link that leaves the instance: true when it is a page of another
  // profile, which opens there (open-links.ts linkedProfile).
  onProfileLink: (url: string) => boolean;
  // The app's profile switcher (profile-picker.ts): the page's
  // openProfileSwitcher from its top frame (also from the message of a page
  // that could not load, lib/stale-copy.ts in Flowplan), ⇧⌘P on a hardware
  // keyboard and "Switch profile" on the offline screen (#539).
  onProfileSwitcher: (from: "page" | "app" | "keyboard") => void;
  onPageLoaded: (page: LoadedPage) => void;
  // Whether the instance's live page is there (not connecting, not the
  // stored copy, not the offline or error screen): Apple's rating prompt
  // waits for it (src/ios-review.ts).
  onLiveChange?: (live: boolean) => void;
  // The window is in front (no app settings, lock or setup over it): only
  // then does the edge swipe go back in the page.
  active: boolean;
  // Changes when the profile's custom headers change (flowplan#860): the
  // window loads its instance again, with the new ones.
  headersVersion?: number;
};

const version = Application.nativeApplicationVersion || "1.0.0";
// Checked once: Vision's text recognition (iOS) and ML Kit's ink recognition
// (Android) do not come and go.
const inkRecognition = inkRecognitionAvailable();
const deviceAi = deviceAiLinked();
const mailWatch = mailWatchAvailable();
const FADE = 14;

function luminance(color: string) {
  const parts = color.match(/[\d.]+/g)?.map(Number) || [];
  if (parts.length < 3) return 1;
  return (0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2]) / 255;
}
const transparent = (color: string) => color.replace(/^rgba?\(([^,]+),([^,]+),([^,)]+).*$/, "rgba($1,$2,$3,0)");


// Whether the instance answers (its health check, without cookies), and
// the build it runs (null on older instances).
async function reachable(server: string): Promise<{ ok: boolean; build: string | null }> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 6000);
  try {
    const response = await instanceFetch(`${server}/api/health`, { cache: "no-store", credentials: "omit", signal: abort.signal });
    return { ok: response.ok, build: answerBuild(response.headers) };
  } catch {
    return { ok: false, build: null };
  } finally {
    clearTimeout(timer);
  }
}

// A call rings or runs: its requests may go through the window's page.
const callsNeedPage = () => !["idle", "ended"].includes(calls.snapshot().state.phase);

// Android: the main document always asks the instance (or its service
// worker) – never a stale page from the web view's HTTP cache, even behind a
// proxy that drops the instance's "no-store" (#61 in Flowplan). The app's
// files (/_next/static, immutable) stay cacheable.
const FRESH_DOCUMENT = { "Cache-Control": "no-cache" };

export const Shell = forwardRef<ShellHandle, Props>(function Shell({ server, start, entry, profile, profileName = "", onMessage, onAppLink, onProfileLink, onProfileSwitcher, onPageLoaded, onLiveChange, active, headersVersion = 0 }, ref) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  const motion = useMotion();
  // WebView<object>: its typings make the props `never` without a type argument.
  const web = useRef<WebView<object>>(null);
  const [source, setSource] = useState<{ uri: string } | { html: string; baseUrl: string }>(() => {
    const path = entry?.(profile) ?? start;
    return { uri: path ? new URL(path, server).href : server };
  });
  // The profile's offline copy (iOS; null elsewhere and in older builds).
  const copy = useMemo(() => (Platform.OS === "ios" ? offlineCopy(profile) : null), [profile]);
  // This device's key for the profile's instance (app-device.ts): the
  // password sign-in sends it, so it lasts as long as the app's.
  const deviceKey = useMemo(() => store.appDevice(profile), [profile]);
  // The stored page is showing (not the live one).
  const [showingCopy, setShowingCopy] = useState(false);
  const showingCopyRef = useRef(false);
  showingCopyRef.current = showingCopy;
  // The build the stored page belongs to (src/offline/stale.ts).
  const copyBuild = useRef<string | null>(null);
  // A new key loads the page again even when the address stays the same.
  const [attempt, setAttempt] = useState(0);
  const [offline, setOffline] = useState<OfflineReason | false>(false);
  // The status of the proxy's error page the offline screen names (#373),
  // and when the window last loaded again because of one.
  const [errorStatus, setErrorStatus] = useState(0);
  const reloadedForError = useRef(0);
  // "Connecting to …" over the window until a page is there (#203); a new
  // run starts with every fresh load (a new key, a crashed web view).
  const [connecting, setConnecting] = useState(true);
  // Once a page (or the copy, or the offline screen) was there, the cover's
  // mark no longer takes over from the splash (flowplan#851).
  const [started, setStarted] = useState(false);
  // The page takes long: the cover offers "Try again" and "Switch profile".
  // Kept when the page arrives, so they fade out with the cover.
  const [wayOut, setWayOut] = useState(false);
  const live = !connecting && !offline && !showingCopy;
  useEffect(() => onLiveChange?.(live), [live, onLiveChange]);
  const connectEvent = useRef<((event: ConnectEvent) => void) | null>(null);
  // Another profile (#428, motion.ts switchTransition): the cover names it
  // and fades in over the leaving page before the next instance loads.
  const [switching, setSwitching] = useState<{ name: string; fadeIn: number } | null>(null);
  // The window still shows the page of the profile being left: the cover
  // stays over it, also when the next instance is slow, until a page of the
  // next one (or its stored copy, or the offline screen) is there.
  const [leaving, setLeaving] = useState(false);
  const leavingRef = useRef(leaving);
  leavingRef.current = leaving;
  const loadedProfile = useRef<string | null>(null);
  const profileRef = useRef({ id: profile, name: profileName });
  profileRef.current = { id: profile, name: profileName };
  const settle = () => connectEvent.current?.({ type: "settled" });
  const [keyboard, setKeyboard] = useState(0);
  const keyboardRef = useRef(0);
  keyboardRef.current = keyboard;
  const insetsRef = useRef(insets);
  insetsRef.current = insets;
  // Who keeps the page clear of the system bars (src/safe-areas.ts).
  const safeAreas = useRef<SafeAreaMode>("app");
  // Empty until the first page has loaded: paths wait for it.
  const pageUrl = useRef("");
  const signedOut = useRef<(() => void) | null>(null);
  const canGoBack = useRef(false);
  // What the page reported about "back" (back.ts); null until it does.
  const pageCanGoBack = useRef<boolean | null>(null);
  const [backable, setBackable] = useState(false);
  // What the page wants the swipe from the left edge to do (back.ts); null
  // until it says.
  const [pageEdge, setPageEdge] = useState<EdgeSwipeMode | null>(null);
  // Whether the page's swipe from the right edge goes forward now (flowplan#647).
  const [pageForward, setPageForward] = useState(false);
  const navigation = useRef(navigationState());
  // The foreign page the web view was sent back from (Android, see below).
  const bounced = useRef("");
  const pending = useRef(new PendingSignIns());
  const signInStarts = useRef(new SignInStarts());
  const pendingPasskey = useRef(new PendingPasskey());
  // Android: the Custom Tab covered the app since the sheet opened.
  const passkeyAway = useRef(false);
  // The page that linked a hand-off the app stopped only at its load.
  const beforeHandOff = useRef("");
  const redeemWhenLoaded = useRef<string | null>(null);
  // Colours of the bars (see the comment at the top).
  const [bars, setBars] = useState({ top: palette.background, bottom: palette.background, fadeTop: false, fadeBottom: false, cover: false });
  const bottomSettled = useRef(false);

  const onServer = () => originOf(pageUrl.current) === server;
  // The profile's instance now (answers that arrive after a switch are old).
  const serverRef = useRef(server);
  serverRef.current = server;
  // A switch: the instance of the window, the one before it until the new
  // page is there, and whether the new one still waits for the cover
  // (src/pending-path.ts).
  const windowServer = useRef(server);
  const leftServer = useRef<string | null>(null);
  const fading = useRef(false);
  const left = (url: string) => ofLeftInstance(url, server, [leftServer.current, windowServer.current], fading.current);
  const entryRef = useRef(entry);
  entryRef.current = entry;
  // Asked for while the new instance still waits: it loads there.
  const askedMeanwhile = useRef<string | null>(null);
  // The web view's process ended (src/web-process.ts): how often, whether it
  // did in the background and still waits, the page it took until a page is
  // there again, and the one that was too much for the device.
  const [ends] = useState(() => new ProcessEnds(AppState.currentState !== "background"));
  const endedAway = useRef<{ url: string | null } | null>(null);
  const lostPage = useRef<string | null>(null);
  const [tooHeavy, setTooHeavy] = useState<string | null>(null);
  const firstAddress = useCallback(() => {
    const path = askedMeanwhile.current ?? entryRef.current?.(profileRef.current.id);
    askedMeanwhile.current = null;
    return path ? new URL(path, server).href : server;
  }, [server]);
  // A message of the instance's page – the live one, or the stored one the
  // app loaded itself (whose address some WebKit versions may report as
  // about:blank).
  const fromInstance = (url: string) => originOf(url) === server || (showingCopyRef.current && /^about:blank/.test(url || ""));

  // Without a connection: the stored copy if there is one that works, the
  // offline screen otherwise.
  const building = useRef(false);
  const showCopy = useCallback(async (newView = false) => {
    if (building.current) return;
    building.current = true;
    try {
      const html = copy ? await copyDocument(copy).catch(() => null) : null;
      if (!html) {
        setOffline("noCopy");
        return;
      }
      const hash = pageUrl.current.includes("#") ? pageUrl.current.slice(pageUrl.current.indexOf("#")) : "";
      copyBuild.current = pageBuild(html);
      setOffline(false);
      setShowingCopy(true);
      setSource({ html, baseUrl: `${server}/${hash}` });
      // The web view lost its page: the same text again would load nothing.
      if (newView) setAttempt((value) => value + 1);
    } finally {
      building.current = false;
    }
  }, [copy, server]);
  // Back to the live page (the same page of it).
  const goLive = useCallback(() => {
    const hash = pageUrl.current.includes("#") ? pageUrl.current.slice(pageUrl.current.indexOf("#")) : "";
    setShowingCopy(false);
    setOffline(false);
    setSource({ uri: `${server}/${hash}` });
    setAttempt((value) => value + 1);
  }, [server]);

  const run = useCallback((script: string) => web.current?.injectJavaScript(script), []);
  // The window's size (it changes when iPhone Duo opens or closes, in Split
  // View and Stage Manager): whether it can open windows depends on it.
  const [size, setSize] = useState({ width: 0, height: 0 });
  // iPad and iPhone Duo: key commands, Handoff and further windows
  // (window-features.ts). A page UIKit opened no window for opens here.
  const features = useWindowFeatures({
    run,
    server,
    active,
    size,
    refused: (url) => void route(url, true, true),
    switcher: { title: t("switchProfile"), open: () => onProfileSwitcher("keyboard") },
  });
  // Only the top frame's bridge knows it (bridge-script.ts): made once per window.
  const [switcherToken] = useState(() => base64Url(Crypto.getRandomBytes(24)));
  // Files of the page on their way to the share sheet (src/downloads.ts).
  const downloads = useDownloads(run, (url, id) => downloadScript(url, switcherToken, id), active, `${profile}|${server}`);
  // Calls (flowplan#955): the token of calls.join and the page proxy, made
  // once per window; the page proxy makes the call layer's requests through
  // this page where the app cannot read its session (src/calls/network.ts).
  const [callToken] = useState(() => (callsAvailable() ? base64Url(Crypto.getRandomBytes(24)) : ""));
  // "Mit Face ID entsperren" (biometric-unlock.ts): the token of
  // window.FlowplanApp.biometricUnlock, made once per window, and the one
  // request that may wait for the system's prompt.
  const [biometricToken] = useState(() => base64Url(Crypto.getRandomBytes(24)));
  const biometricGate = useRef(new BiometricGate());
  // Speech recognition on the device (speech-bridge.ts): answers and events
  // only to the instance's page; a reload, another page, the window going or
  // the app in the background end every recognition.
  const speechAnswer = useRef<(detail: SpeechDetail) => void>(() => {});
  speechAnswer.current = (detail) => {
    if (onServer()) run(speechScript(detail));
  };
  const speechHost = useRef<SpeechHost | null>(null);
  useEffect(() => {
    if (!speechLinked) return;
    const host = new SpeechHost(nativeSpeech, (detail) => speechAnswer.current(detail));
    speechHost.current = host;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") host.interrupt();
      else if (state === "active") host.changed();
    });
    return () => {
      subscription.remove();
      host.dispose();
      if (speechHost.current === host) speechHost.current = null;
    };
  }, []);
  const proxy = useMemo(
    () =>
      callToken
        ? new PageProxy(callToken, (script) => {
            if (!web.current) return false;
            web.current.injectJavaScript(script);
            return true;
          })
        : null,
    [callToken],
  );
  useEffect(() => {
    setPageProxy(proxy);
    return () => {
      proxy?.reset();
      setPageProxy(null);
    };
  }, [proxy]);
  // The device's clock for the page's "Time format: Automatic" (flowplan#986):
  // in the bridge from the start, and again back in the foreground, where
  // the 24-hour setting may have changed meanwhile.
  const [hours24, setHours24] = useState(deviceHours24);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      applyDeviceClock();
      const now = deviceHours24();
      setHours24(now);
      run(clockScript(now));
    });
    return () => subscription.remove();
  }, [run]);
  // The system's text size for the page (text-scale.ts, flowplan#1570).
  const textScale = textScaleOf(useWindowDimensions().fontScale);
  const textScaleRef = useRef(textScale);
  textScaleRef.current = textScale;
  useEffect(() => run(textScaleScript(textScale)), [textScale, run]);
  const windowsAvailable = useRef(features.windowsAvailable);
  windowsAvailable.current = features.windowsAvailable;
  useEffect(() => {
    if (features.windows) run(windowsScript(features.windowsAvailable));
  }, [features.windows, features.windowsAvailable, run]);

  const navigate = useCallback(
    (path: string) => {
      const target = new URL(path, server).href;
      // The web view's process ended in the background: opened once the app
      // is back.
      if (endedAway.current) {
        endedAway.current.url = target;
        return;
      }
      // The stored copy has the app's page only: another place in it.
      if (showingCopyRef.current) {
        const url = new URL(target);
        if (url.pathname === "/" && url.hash) run(`location.hash = ${JSON.stringify(url.hash)}; true;`);
        return;
      }
      setOffline(false);
      if (fading.current) askedMeanwhile.current = path;
      // The page is on its way back after its process ended: this one
      // instead. A script would reach neither of them.
      else if (lostPage.current) {
        lostPage.current = target;
        pageUrl.current = "";
        canGoBack.current = false;
        setSource({ uri: target });
        setAttempt((value) => value + 1);
      } else if (onServer()) run(`location.assign(${JSON.stringify(target)}); true;`);
      else setSource({ uri: target });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [server, run],
  );

  const redeem = useCallback(
    (code: string, verifier: string) => {
      const script = redeemScript(code, verifier, t("signInFailed"), t("signInAgain"));
      if (onServer() && !endedAway.current && !lostPage.current) return run(script);
      redeemWhenLoaded.current = script;
      // The page's process ended, perhaps while the person signed in in the
      // browser: the page comes back first, the code is good for one try.
      if (endedAway.current) endedAway.current.url = server;
      else if (!lostPage.current) setSource({ uri: server });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [server, run],
  );

  const signInLink = useCallback(
    (link: string) => {
      const result = acceptSignIn(link, server, pending.current);
      if (!result) return;
      if ("error" in result) Alert.alert(t("signInImpossible"), t("signInForeign"));
      else redeem(result.code, result.verifier);
    },
    [server, redeem],
  );

  // "Passkey hinzufügen" (passkey.ts): the system's sign-in sheet makes the
  // passkey; the page hears how it went and reloads its list.
  const passkeyAnswer = useCallback(
    (status: PasskeyStatus) => {
      if (onServer()) run(passkeyAnswerScript(status));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [run],
  );
  const passkeyLink = useCallback(
    (link: string) => {
      const status = pendingPasskey.current.accept(link);
      if (!status) return;
      passkeyAway.current = false;
      passkeyAnswer(status);
    },
    [passkeyAnswer],
  );
  const addPasskey = useCallback(
    async (link: unknown) => {
      // An earlier sheet nobody came back from (Android) gives way.
      if (pendingPasskey.current.end()) passkeyAnswer("cancelled");
      const state = passkeyState(Crypto.getRandomBytes(24));
      const url = passkeySheetUrl(link, server, state);
      if (!url) {
        console.warn("addPasskey: not a passkey link of this instance");
        return passkeyAnswer("failed");
      }
      pendingPasskey.current.start(state);
      passkeyAway.current = false;
      const outcome = await openPasskeySheet(url, {
        platform: Platform.OS,
        // Not ephemeral: the passkey is stored in the iCloud Keychain.
        authSession: (address, redirect) => WebBrowser.openAuthSessionAsync(address, redirect, { preferEphemeralSession: false }),
        // Without waiting for the tab to close: the callback comes as an app link.
        customTab: (address) => WebBrowser.openBrowserAsync(address, { showTitle: true, createTask: false }).then(() => undefined),
        browser: (address) => Linking.openURL(address),
      }).catch((e: unknown) => ({ opened: false as const, error: e instanceof Error ? e.message : String(e) }));
      if (!outcome.opened) {
        console.warn("addPasskey: the sheet did not open:", outcome.error);
        pendingPasskey.current.clear();
        passkeyAnswer("failed");
        Alert.alert(t("passkeyImpossible"), t("passkeyNoSheet"));
        return;
      }
      if (outcome.link) passkeyLink(outcome.link);
      // iOS: closed without the callback.
      if (outcome.closed && pendingPasskey.current.end()) passkeyAnswer("cancelled");
    },
    [server, passkeyAnswer, passkeyLink],
  );
  // Android: back in the app without the callback (the tab was closed) –
  // the callback, if any, arrives within moments of coming back.
  useEffect(() => {
    if (Platform.OS !== "android") return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const subscription = AppState.addEventListener("change", (state) => {
      if (!pendingPasskey.current.waiting()) return;
      if (state !== "active") {
        passkeyAway.current = true;
        return;
      }
      if (!passkeyAway.current) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (passkeyAway.current && pendingPasskey.current.end()) {
          passkeyAway.current = false;
          passkeyAnswer("cancelled");
        }
      }, 2500);
    });
    return () => {
      subscription.remove();
      if (timer) clearTimeout(timer);
    };
  }, [passkeyAnswer]);

  // Passkeys and SSO: the system's sign-in sheet (ASWebAuthenticationSession,
  // Custom Tab), which hands flowplan://sign-in back. Every failure is shown
  // and told to the page, which reports it to the instance's log (#109).
  const startSignIn = useCallback(
    async (via: string | null, how: "bridge" | "navigation" | "load") => {
      if (!signInStarts.current.begin()) return;
      const outcome = await beginSignIn(server, via, {
        verifier: () => base64Url(Crypto.getRandomBytes(32)),
        sha256Base64,
        pending: pending.current,
        open: {
          platform: Platform.OS,
          authSession: (url, redirect) => WebBrowser.openAuthSessionAsync(url, redirect, { preferEphemeralSession: false }),
          // Without waiting for the tab to close: the result comes as an app link.
          customTab: (url) => WebBrowser.openBrowserAsync(url, { showTitle: true, createTask: false }).then(() => undefined),
          browser: (url) => Linking.openURL(url),
        },
      }).catch((e: unknown) => ({ opened: false as const, stage: "open" as const, error: e instanceof Error ? e.message : String(e) }));
      if (outcome.opened) {
        if (onServer()) run(signInAnswerScript({ status: "opened" }));
        if (outcome.link) signInLink(outcome.link);
        return;
      }
      console.warn(`sign-in (${how}) failed at ${outcome.stage}:`, outcome.error);
      if (onServer()) run(signInAnswerScript({ status: "failed", stage: `${how}/${outcome.stage}`, error: outcome.error }));
      Alert.alert(t("signInImpossible"), outcome.stage === "open" ? t("signInNoBrowser") : `${t("signInFailed")}: ${outcome.error}`);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [server, signInLink, run],
  );

  useImperativeHandle(
    ref,
    () => ({
      navigate,
      reload: () => {
        setOffline(false);
        if (showingCopyRef.current) goLive();
        else if (onServer()) web.current?.reload();
        else {
          setSource({ uri: server });
          setAttempt((value) => value + 1);
        }
      },
      signInLink,
      passkeyLink,
      register: (body) => {
        if (onServer()) run(registerScript(body, switcherToken));
      },
      unregister: (installationId) => {
        if (onServer()) run(unregisterScript(installationId));
      },
      pencil: (action) => {
        if (onServer()) run(pencilScript(action));
      },
      deliver: (scripts) => {
        if (onServer()) for (const script of scripts) run(script);
      },
      offline: (op) => {
        if (onServer() && !showingCopyRef.current) run(op === "enable" ? offlineEnableScript : offlineStatusScript);
      },
      blur: () => run("document.activeElement?.blur?.(); true;"),
      signOut: () =>
        new Promise<void>((resolve) => {
          if (!onServer()) return resolve();
          const done = () => {
            signedOut.current = null;
            resolve();
          };
          signedOut.current = done;
          setTimeout(done, 3000);
          run(signOutScript(switcherToken));
        }),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [navigate, signInLink, passkeyLink, server, run, goLive],
  );

  // A new instance (another profile): start there, forget pending sign-ins,
  // the identity provider of the previous one and a sign-in waiting to be
  // redeemed – nothing of one profile's sign-in reaches the next.
  useEffect(() => {
    pending.current.clear();
    navigation.current = { ...navigationState(), proxy: store.customHeaders(profile).length > 0 };
    redeemWhenLoaded.current = null;
    pendingPasskey.current.clear();
    pageUrl.current = "";
    askedMeanwhile.current = null;
    // On Android the web view itself is gone with its process: the next
    // profile needs a new one too, once the app is in front (backInFront).
    endedAway.current = Platform.OS === "android" && endedAway.current ? { url: null } : null;
    lostPage.current = null;
    setTooHeavy(null);
    ends.clear();
    bounced.current = "";
    if (windowServer.current !== server) leftServer.current = windowServer.current;
    windowServer.current = server;
    const { id, name } = profileRef.current;
    const transition = switchTransition(loadedProfile.current, id, currentMotion());
    loadedProfile.current = id;
    setSwitching(transition.switching ? { name: name || shortServer(server), fadeIn: transition.fadeIn } : null);
    setLeaving(transition.switching);
    setOffline(false);
    setShowingCopy(false);
    let stale = false;
    const load = () => {
      if (stale) return;
      fading.current = false;
      setSource({ uri: firstAddress() });
      // No network at all: straight to the copy, without waiting for the
      // web view to fail.
      void Network.getNetworkStateAsync()
        .then((state) => {
          if (!stale && !networkConnected(state)) void showCopy();
        })
        .catch(() => {});
    };
    // The leaving page stays under the cover until it covers the window.
    const timer = transition.fadeIn ? setTimeout(load, transition.fadeIn) : null;
    fading.current = !!timer;
    if (!timer) load();
    return () => {
      stale = true;
      if (timer) clearTimeout(timer);
    };
  }, [server, showCopy, firstAddress, ends]);
  // A fresh load of the same instance (a new key, a crashed web view) is no
  // switch: "Connecting" as before.
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    setSwitching(null);
  }, [attempt]);

  // A fresh load of the instance's page (src/connecting.ts): the health
  // check runs next to it; without an answer in time, the stored copy or the
  // offline screen – the web view may wait a minute or more for a network
  // that cannot reach the instance.
  const showCopyRef = useRef(showCopy);
  showCopyRef.current = showCopy;
  useEffect(() => {
    let state = startConnect(Date.now());
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    setConnecting(true);
    setWayOut(false);
    const apply = (event: ConnectEvent) => {
      if (stopped) return;
      state = connectStep(state, event, Platform.OS);
      if (timer) clearTimeout(timer);
      if (state.phase === "connecting") {
        const now = Date.now();
        const offers = offersWayOut(state, now);
        if (offers) setWayOut(true);
        const at = offers ? nextTick(state) : (wayOutAt(state) ?? nextTick(state));
        if (at !== null) timer = setTimeout(() => apply({ type: "tick", at: Date.now() }), Math.max(0, at - now));
        return;
      }
      stopped = true;
      connectEvent.current = null;
      setConnecting(false);
      setStarted(true);
      if (state.phase === "fallback") void showCopyRef.current();
    };
    connectEvent.current = apply;
    apply({ type: "tick", at: Date.now() });
    void instanceAnswers(server, PROBE_TIMEOUT_MS).then((answered) => apply({ type: "probe", answered, at: Date.now() }));
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (connectEvent.current === apply) connectEvent.current = null;
    };
  }, [server, attempt]);
  // The offline screen replaces the old page.
  useEffect(() => {
    if (offline) setLeaving(false);
  }, [offline]);
  // The next page has loaded while the web view still calls itself loading
  // (iOS): that ends in a moment, and never keeps the cover for good.
  const lateArrival = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(lateArrival.current), [server]);
  // The stored copy or the offline screen took over: nothing to wait for.
  useEffect(() => {
    if (offline || showingCopy) settle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offline, showingCopy]);

  // The stored copy is showing: once the network is back and the instance
  // answers, the page hears it (it sends what was changed offline) and the
  // live page follows (returnScript waits until nobody types). A copy of
  // another build than the instance runs gives way at once: what was changed
  // offline is kept by the page (IndexedDB, the queue of record changes) and
  // sent by the live one. Checked right away, at every change of the
  // network, in the foreground and – until the instance answers – again and
  // again like the offline screen (#353: the first request after the network
  // comes back often fails, and without another network event the stored
  // page never heard that it was online, so its waiting flashcard ratings
  // stayed until the live page came).
  useEffect(() => {
    if (!showingCopy) return;
    let checking = false;
    let again = false;
    let stopped = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void check(), retryDelay(attempt++));
    };
    const check = async (): Promise<void> => {
      if (stopped) return;
      // Asked while a check runs: once more after it (a network event is
      // not lost).
      if (checking) return void (again = true);
      checking = true;
      if (timer) clearTimeout(timer);
      let answer: Awaited<ReturnType<typeof reachable>> = { ok: false, build: null };
      try {
        answer = await reachable(server);
      } finally {
        checking = false;
      }
      if (stopped) return;
      if (answer.ok) {
        run(reachedScript);
        if (copyOnReach(copyBuild.current, answer.build) === "now") goLive();
        else run(returnScript(switcherToken));
        return;
      }
      if (again) {
        again = false;
        return check();
      }
      schedule();
    };
    void check();
    const removeNetwork = onNetworkChange((state) => {
      if (!networkConnected(state)) return;
      attempt = 0;
      void check();
    });
    const foreground = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      attempt = 0;
      void check();
    });
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      removeNetwork();
      foreground.remove();
    };
  }, [showingCopy, server, run, goLive]);

  // Back in the foreground: the page brings its copy up to date (it asks
  // the instance only for what changed); the background task asks too.
  useEffect(() => {
    if (!copy || !features.main) return;
    const ask = () => {
      if (onServer() && !showingCopyRef.current) run(refreshScript);
    };
    const subscription = AppState.addEventListener("change", (state) => state === "active" && ask());
    setOfflineRefreshHook(ask);
    return () => {
      subscription.remove();
      setOfflineRefreshHook(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [copy, features.main, run]);

  // "Back" (back.ts): the page decides on instances that know how, the web
  // view's history on older ones; otherwise back is the system's.
  const backState = () => ({ offline: !!offline, onServer: onServer(), pageCanGoBack: pageCanGoBack.current, historyCanGoBack: canGoBack.current });
  const updateBackable = () => setBackable(backAction(backState()) !== "system");
  const goBack = () => {
    const action = backAction(backState());
    if (action === "page") run(backScript(switcherToken));
    else if (action === "history") web.current?.goBack();
    return action !== "system";
  };
  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;
  // Android: back to the system (the launcher). The predictive back
  // callback steps aside first, or the system's back would come to it again.
  const leaveApp = () => {
    if (features.main) setPredictiveBack(false);
    BackHandler.exitApp();
  };
  const handleBackAnswer = (handled: boolean | null) => {
    const next = afterAnswer(handled, canGoBack.current);
    if (next === "history") web.current?.goBack();
    // The page had nothing left to close (it changed meanwhile): Android
    // leaves the app as its back would have.
    else if (next === "system" && Platform.OS === "android") leaveApp();
  };
  // The predictive back gesture (Android 14+): its progress goes to the page,
  // which shows what back will close (the top sheet sinks, the page slides);
  // "commit" is the back itself, also for the back button.
  const backProgressRef = useRef((_: unknown) => {});
  backProgressRef.current = (raw: unknown) => {
    const event = active ? parseBackProgress(raw) : null;
    if (!event) return;
    if (previewsBack(backState())) run(backProgressScript(event));
    if (event.phase === "commit" && !goBack()) leaveApp();
  };

  // Android's back button and gesture – in the window with the focus when
  // there are several (flowplan#1469, window-features.ts backFocus); the
  // others leave it to the next listener.
  const backFocusRef = useRef(features.backFocus);
  backFocusRef.current = features.backFocus;
  useEffect(() => {
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => backFocusRef.current() && goBackRef.current());
    return () => subscription.remove();
  }, []);
  // With a step back in the page, the gesture (and its preview) is the app's;
  // without one, the system's. It is the main window's (the main activity's
  // back callback); further windows have the plain back above.
  useEffect(() => {
    if (Platform.OS !== "android" || !features.main) return;
    const subscription = addBackProgressListener((event) => backProgressRef.current(event));
    return () => {
      subscription.remove();
      setPredictiveBack(false);
    };
  }, [features.main]);
  // What lies over the window has the gesture itself (Setup).
  useEffect(() => {
    if (Platform.OS !== "android" || !features.main || !active) return;
    setPredictiveBack(backable && !offline);
    return () => void setPredictiveBack(false);
  }, [features.main, active, backable, offline]);

  // iOS: the swipe from the left edge (modules/flowplan-native) instead of
  // the web view's own, which walks its history – in the main window (it is
  // on the window that has it, windows.ts). Off while the page opens its
  // sidebar from the edge instead (#285, edgeSwipeBack in back.ts).
  useEffect(() => {
    if (!features.main) return;
    const subscription = addEdgeSwipeListener(() => void goBackRef.current());
    return () => {
      subscription.remove();
      setEdgeSwipe(false);
    };
  }, [features.main]);
  useEffect(() => {
    if (features.main) setEdgeSwipe(edgeSwipeBack({ active, backable, offline: !!offline, pageEdge }));
  }, [features.main, active, backable, offline, pageEdge]);

  // Android: the system's back gesture leaves a strip of the left edge to
  // the page while it opens its sidebar from there (#285, edgeExclusion in
  // back.ts); otherwise the edge is the system's back as before.
  // The main window's, like the predictive back.
  useEffect(() => {
    if (Platform.OS !== "android" || !features.main) return;
    setLeftEdgeExclusion(edgeExclusion({ active, offline: !!offline, pageEdge }));
  }, [features.main, active, offline, pageEdge]);
  useEffect(() => (Platform.OS === "android" && features.main ? () => void setLeftEdgeExclusion(false) : undefined), [features.main]);
  // Android: likewise a strip of the right edge while the page's swipe from
  // there goes forward (flowplan#647, forwardExclusion in back.ts). iOS has
  // no gesture of its own there: the page's swipe gets the edge as it is.
  useEffect(() => {
    if (Platform.OS !== "android" || !features.main) return;
    setRightEdgeExclusion(forwardExclusion({ active, offline: !!offline, pageForward }));
  }, [features.main, active, offline, pageForward]);
  useEffect(() => (Platform.OS === "android" && features.main ? () => void setRightEdgeExclusion(false) : undefined), [features.main]);

  // Android draws edge to edge: the page makes room for the keyboard itself.
  useEffect(() => {
    if (Platform.OS !== "android") return;
    // Several windows: the keyboard is the focused one's (flowplan#1469).
    const show = Keyboard.addListener("keyboardDidShow", (event) => backFocusRef.current() && setKeyboard(Math.max(0, event.endCoordinates.height)));
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboard(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  useKeyboardRelease(keyboard > 0, () => setKeyboard(0));

  const handleEdges = (message: Extract<PageMessage, { type: "edges" }>) => {
    // iOS hands the safe areas to pages that draw edge to edge, Android only
    // when its web view reports them (src/safe-areas.ts); older instances
    // get the bars in their colours.
    const mode = safeAreaMode({
      platform: Platform.OS,
      cover: message.cover === true,
      measured: parseInsets(message.insets),
      native: insetsRef.current,
      keyboard: keyboardRef.current > 0,
      previous: safeAreas.current,
    });
    safeAreas.current = mode;
    // The page follows (its bridge reports what it has; Android only).
    if (Platform.OS === "android" && message.safeAreas !== mode) run(safeAreasScript(mode));
    const cover = mode === "page";
    setBars((previous) => {
      let top = message.top || message.background || palette.background;
      let bottom = message.bottom || message.background || palette.background;
      if (message.scrolls) {
        // Content passing the edges does not recolour the bars.
        if (!message.atTop) top = previous.top;
        if (!message.atBottom) bottom = bottomSettled.current ? previous.bottom : message.background || bottom;
        else bottomSettled.current = true;
      }
      return { top, bottom, cover, fadeTop: !cover && message.scrolls && !message.atTop, fadeBottom: !cover && message.scrolls && !message.atBottom };
    });
  };

  // Handwriting of the page's ink (ink-bridge.ts): one recognition per id,
  // the answer as "flowplan:ink-recognized" – only to the instance's page.
  const inkRuns = useRef(new InkRuns());
  const handleInk = (message: Extract<PageMessage, { type: "recognizeInk" }>) => {
    const id = inkId(message);
    if (id === null) return;
    const answer = (detail: InkDetail) => {
      if (onServer()) run(inkScript(detail));
    };
    if (!inkRecognition) return answer(inkFailure(id, "unavailable"));
    const request = inkRequest(message);
    const ticket = request ? inkRuns.current.start(id) : null;
    if (!request || ticket === null) return answer(inkFailure(id, "failed"));
    void recognizeInk(request)
      .then(
        (result): InkDetail => ({ id, text: result.text, lines: result.lines }),
        (error: unknown): InkDetail => inkFailure(id, error instanceof Error && error.message === "unavailable" ? "unavailable" : "failed"),
      )
      .then((detail) => {
        if (inkRuns.current.finish(id, ticket)) answer(detail);
      });
  };

  // On-device AI (ai-bridge.ts): the module runs one request at a time and
  // refuses others as "busy"; answers and the streamed text go only to the
  // instance's page.
  const handleAi = (message: Extract<PageMessage, { type: "ai" }>) => {
    const call = aiCall(message);
    if (!call) return;
    const answer = (detail: AiDetail) => {
      if (onServer()) run(aiScript(detail));
    };
    const failed = (error: unknown) => answer(aiFailure(call.id, error instanceof DeviceAiError ? error.code : "error"));
    switch (call.op) {
      case "availability":
        return void deviceAiAvailability().then((result) => answer({ id: call.id, kind: "done", result }));
      case "cancel":
        return deviceAiCancel(call.id);
      case "failed":
        return answer(aiFailure(call.id, call.code));
      case "generate":
        return void deviceAiGenerate(call.request).then((result) => answer({ id: call.id, kind: "done", result }), failed);
      case "stream":
        return void deviceAiStream(call.request, (text) => answer({ id: call.id, kind: "chunk", text })).then((result) => answer({ id: call.id, kind: "done", result }), failed);
    }
  };

  // Face ID, Touch ID or the fingerprint for the page's locks
  // (biometric-unlock.ts): only the live page of the instance with the top
  // frame's token, one prompt at a time; the answer only while that page
  // is still showing.
  const handleBiometric = (message: Extract<PageMessage, { type: "biometric" }>, url: string) => {
    if (!biometricAllowed({ server, messageUrl: url, pageUrl: pageUrl.current, showingCopy: showingCopyRef.current, token: message.token, expected: biometricToken })) return;
    const call = biometricCall(message);
    if (!call) return;
    const forServer = server;
    const answer = (detail: BiometricDetail) => {
      if (serverRef.current === forServer && biometricAllowed({ server: forServer, messageUrl: pageUrl.current, pageUrl: pageUrl.current, showingCopy: showingCopyRef.current, token: biometricToken, expected: biometricToken }))
        run(biometricScript(detail));
    };
    if (call.op === "refused") return answer(biometricFailure(call.id, "refused"));
    const store = biometricStore(profile, t("unlockPrompt"));
    if (call.op === "status") return void runBiometricCall(call, store).then(answer);
    if (!biometricGate.current.start(call.id)) return answer(biometricFailure(call.id, "busy"));
    void runBiometricCall(call, store).then((detail) => {
      biometricGate.current.finish(call.id);
      answer(detail);
    });
  };

  const handleMessage = (event: WebViewMessageEvent) => {
    // Only the instance's pages talk to the app.
    if (!fromInstance(event.nativeEvent.url)) return;
    const message = parsePageMessage(event.nativeEvent.data);
    // Only the top frame's bridge and the app's own scripts: a frame inside
    // the page reports the same address, but not the window's token.
    if (!message || !fromBridge(message, switcherToken)) return;
    // The page runs: it is there.
    settle();
    lostPage.current = null;
    if (message.type === "offline") {
      const call = parseOfflineMessage(message);
      if (call && copy) void offlineAnswer(copy, call).then((script) => run(script));
      return;
    }
    if (message.type === "offlineReturn") {
      if (showingCopyRef.current) goLive();
      return;
    }
    if (message.type === "staleCopy") {
      const stale = parseStaleMessage(message);
      if (stale) void handleStale(stale);
      return;
    }
    if (message.type === "callProxy" || message.type === "callStream") {
      proxy?.deliver(message);
      return;
    }
    if (message.type === "biometric") {
      handleBiometric(message, event.nativeEvent.url);
      return;
    }
    if (message.type === "callJoin") {
      if (callToken && message.token === callToken) calls.joinFromPage({ kind: message.kind, id: message.id, token: message.callToken });
      return;
    }
    // The mail client's background check: only from the live page of this
    // profile's instance (never the stored copy), checked again in
    // mail-watch.ts.
    if (message.type === "mailWatch") {
      if (showingCopyRef.current || !onServer()) return;
      const call = parseMailWatchCall(message);
      const answer = (detail: Record<string, unknown>) => {
        if (serverRef.current === server && onServer()) run(mailWatchScript(detail));
      };
      if (call) void answerMailWatch(call, profile, () => void scheduleBackgroundRefresh(!!store.deviceToken())).then(answer);
      // What does not check out is refused at once, not after a minute.
      else if (typeof message.id === "string") answer({ id: message.id.slice(0, 40), ok: false, error: "invalid" });
      return;
    }
    if (message.type === "download" || message.type === "downloadFailed") {
      void downloads.message(message);
      return;
    }
    if (message.type === "saveFile") {
      downloads.save(message.name, message.base64, message.mime);
      return;
    }
    if (message.type === "edges") handleEdges(message);
    else if (message.type === "signedOut") signedOut.current?.();
    else if (message.type === "backState") {
      pageCanGoBack.current = message.canGoBack;
      updateBackable();
    } else if (message.type === "edgeSwipe") setPageEdge(pageEdgeOf(Platform.OS, message)); else if (message.type === "edgeHold") {
      // A block handle held at the left edge (flowplan#1315): the back swipe
      // leaves that finger to the page until it lets go (main window only,
      // where the swipe is).
      if (features.main) setEdgeSwipeHold(message.held === true);
    } else if (message.type === "forwardState") setPageForward(message.canGoForward === true); else if (message.type === "back") handleBackAnswer(message.handled);
    else if (message.type === "shortcuts") features.shortcuts(message.list);
    else if (message.type === "recognizeInk") handleInk(message);
    else if (message.type === "ai") handleAi(message);
    else if (message.type === "speech") speechHost.current?.handle(message);
    else if (message.type === "signIn") void startSignIn(signInVia(message), "bridge");
    else if (message.type === "addPasskey") void addPasskey(message.url);
    // "Print / PDF" (#424): the system's print dialog, in every window.
    else if (message.type === "print") void printPage(message);
    else if (message.type === "openProfileSwitcher") {
      if (switcherRequest(message, switcherToken)) onProfileSwitcher("page");
    } else if (message.type === "openWindow") {
      if (!features.openWindow(message.url)) route(message.url, true, true);
    } else onMessage(message);
  };

  // The page's files did not load (lib/stale-copy.ts in Flowplan): a copy of
  // an older build. The live page reloads itself; the stored one is replaced
  // by the live page, or by the offline screen without a connection.
  const handleStale = async (message: StaleMessage) => {
    const showing = showingCopyRef.current;
    const reached = showing ? (await reachable(server)).ok : true;
    const action = staleAction(message, showing, reached);
    // iOS: memory and fetch cache only – its disk files would include the
    // page's IndexedDB and localStorage (what was changed offline).
    if (action.clearWebCache) web.current?.clearCache?.(Platform.OS === "android");
    if (action.forgetCopyPage && copy) await forgetCopyPage(copy).catch(() => {});
    if (action.next === "live") goLive();
    else if (action.next === "offline") setOffline("copyFailed");
  };

  // Another site: the profile of that instance, else the system (its browser).
  const leaveTo = (url: string) => {
    if (!onProfileLink(url)) void Linking.openURL(url).catch(() => {});
  };

  // Where a navigation goes (navigation.ts); true lets the web view load it.
  const route = (url: string, mainFrame: boolean, newWindow = false) => {
    if (left(url)) return false;
    const decision = decide(url, { server, mainFrame, newWindow, state: navigation.current });
    switch (decision.kind) {
      case "allow":
        return true;
      case "signIn":
        void startSignIn(decision.via, "navigation");
        return false;
      case "appLink":
        if (decision.url.startsWith("flowplan://sign-in")) signInLink(decision.url);
        else onAppLink(decision.url);
        return false;
      case "external":
        leaveTo(decision.url);
        return false;
      // A file or another answer of the instance's API: never the window's
      // document; the page fetches it and hands it to the share sheet.
      case "download":
        downloads.start(decision.url);
        return false;
      case "open":
        setSource({ uri: decision.url });
        return false;
      default:
        return false;
    }
  };

  // Android's web view does not ask onShouldStartLoadWithRequest about form
  // POSTs (an identity provider's form_post, a form on a foreign page), so a
  // foreign page can arrive here without route() having seen it. Then it is
  // stopped, the window goes back to the instance and it opens where links do.
  const bounceForeign = (url: string) => {
    if (left(url)) return false;
    if (bounced.current === url || mayStay(url, server, navigation.current)) return false;
    bounced.current = url;
    web.current?.stopLoading();
    if (canGoBack.current) web.current?.goBack();
    else setSource({ uri: server });
    leaveTo(url);
    return true;
  };

  const onNavigationStateChange = (state: WebViewNavigation) => {
    if (left(state.url)) return;
    canGoBack.current = state.canGoBack;
    features.page(state.url, state.title);
    if (state.url !== pageUrl.current) {
      pageUrl.current = state.url;
      bottomSettled.current = false;
    }
    bounceForeign(state.url);
    updateBackable();
  };

  // What the page had is gone with it: the call layer's requests through it,
  // every recognition of its sound, what it said about "back".
  const pageGone = () => {
    downloads.pageGone();
    proxy?.reset();
    speechHost.current?.reset();
    pageCanGoBack.current = null;
    setPageEdge(null);
    setPageForward(false);
  };
  // The page's process ended (src/web-process.ts): the page loads again,
  // "Connecting" until it is there. In the background that waits until the
  // app is back – the system took the memory for something else, and the time
  // the page has to load would run out meanwhile – unless a call may need
  // the page for its requests (src/calls/page-proxy.ts).
  const loadAfterEnd = (after: AfterEnd) => {
    const asked = endedAway.current?.url ?? null;
    endedAway.current = null;
    if (after === "stop") {
      // No web view any more: what is asked for now loads in a new one.
      pageUrl.current = "";
      setTooHeavy(null);
      setShowingCopy(false);
      setOffline("tooHeavy");
      return;
    }
    if (asked) pageUrl.current = asked;
    if (after === "start") {
      // Or the page it was about to show when it ended again.
      setTooHeavy(openPageOf(pageUrl.current, server) ?? lostPage.current);
      pageUrl.current = "";
    }
    lostPage.current = openPageOf(pageUrl.current, server);
    if (showingCopyRef.current) return void showCopy(true);
    // A new web view: Android's cannot be used any more, whatever it is told.
    // WKWebView could, but it forgets its address with the process, and
    // reload() then loads the address the window started with (`source`),
    // not the page that was open.
    pageUrl.current = "";
    canGoBack.current = false;
    setSource({ uri: after === "start" ? server : (lostPage.current ?? firstAddress()) });
    setAttempt((value) => value + 1);
  };
  const processEnded = () => {
    pageGone();
    const after = ends.ended(Date.now());
    if (AppState.currentState === "background" && !(callsNeedPage() && ends.mayLoadAway(Date.now()))) endedAway.current ??= { url: null };
    else loadAfterEnd(after);
  };
  const backInFront = useRef(() => {});
  backInFront.current = () => {
    if (endedAway.current) loadAfterEnd("again");
  };
  const callChanged = useRef(() => {});
  callChanged.current = () => {
    if (endedAway.current && callsNeedPage() && ends.mayLoadAway(Date.now())) loadAfterEnd("again");
  };
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      ends.front(state !== "background", Date.now());
      if (state === "active") backInFront.current();
    });
    const removeCalls = calls.subscribe(() => callChanged.current());
    return () => {
      subscription.remove();
      removeCalls();
    };
  }, [ends]);
  // Said once, when nothing lies over the window.
  useEffect(() => {
    if (!tooHeavy || !active) return;
    setTooHeavy(null);
    Alert.alert(t("pageTooHeavy"), undefined, [
      {
        text: t("openAgain"),
        onPress: () => {
          if (serverRef.current !== server) return;
          ends.clear();
          navigate(tooHeavy);
        },
      },
      { text: t("close"), style: "cancel" },
    ]);
  }, [tooHeavy, active, server, ends, navigate]);

  const fallback = palette.background;
  // The window gets no custom headers (flowplan#860): a web view could send
  // them with its first request only, and Cloudflare Access and Pangolin
  // want them on every request (Cloudflare sets no cookie for a service
  // token). Behind such a proxy the window signs in at the proxy instead –
  // its sign-in may load in the window (navigation.ts, `proxy`) – and the
  // proxy's session cookie carries the page; the headers serve the app's
  // own requests (connection check, widgets, push, capture, share).
  const webSource = useMemo(() => ("uri" in source && Platform.OS === "android" ? { ...source, headers: FRESH_DOCUMENT } : source), [source]);
  // Whether the profile is behind such a proxy, for the navigation rules;
  // a load of the instance is under way until a page has rendered.
  useEffect(() => {
    navigation.current.proxy = store.customHeaders(profile).length > 0;
  }, [profile, headersVersion]);
  useEffect(() => {
    if ("uri" in source && originOf(source.uri) === server) navigation.current.instanceLoading = true;
  }, [source, attempt, server]);
  // New headers: the instance again, from its start page.
  const headersSeen = useRef(headersVersion);
  useEffect(() => {
    if (headersSeen.current === headersVersion) return;
    headersSeen.current = headersVersion;
    setOffline(false);
    setSource({ uri: server });
    setAttempt((value) => value + 1);
  }, [headersVersion, server]);
  // Below the web view: the keyboard, else the app's own bar.
  const bottomSpace = keyboard ? keyboardSpace(keyboard, insets.bottom) : bars.cover ? 0 : insets.bottom;
  const statusStyle = luminance(bars.top) < 0.5 ? "light" : "dark";
  const navigationStyle = luminance(bars.bottom) < 0.5 ? "light" : "dark";

  const retry = useCallback(() => {
    setOffline(false);
    setShowingCopy(false);
    if (offline === "tooHeavy") ends.clear();
    const next = firstAddress();
    setSource({ uri: next === server ? (lostPage.current ?? next) : next });
    setAttempt((value) => value + 1);
  }, [firstAddress, server, ends, offline]);
  if (offline) return <Offline server={server} reason={offline} status={errorStatus} onRetry={retry} onSwitchServer={() => onProfileSwitcher("app")} />;

  return (
    <View
      style={{ flex: 1, backgroundColor: bars.top }}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setSize((current) => (current.width === width && current.height === height ? current : { width, height }));
      }}
    >
      <StatusBar style={statusStyle} animated={animatesStatusBar(motion)} />
      {Platform.OS === "android" ? <NavigationBar style={navigationStyle} /> : null}
      <View style={{ height: bars.cover ? 0 : insets.top, backgroundColor: bars.top }} />
      <View style={{ flex: 1, paddingLeft: bars.cover ? 0 : insets.left, paddingRight: bars.cover ? 0 : insets.right, backgroundColor: fallback, overflow: "hidden" }}>
        <WebView<object>
          key={attempt}
          ref={web}
          source={webSource}
          style={{ flex: 1, backgroundColor: fallback }}
          containerStyle={{ backgroundColor: fallback }}
          // Never the library's own "Error loading page / NSURLErrorDomain"
          // view: onError below shows the stored copy or the offline screen,
          // and until then the background stays plain (#640).
          renderError={() => <View style={{ flex: 1, backgroundColor: fallback }} />}
          // The instance shows the app's sign-in (passkeys and SSO through the
          // system) when it sees this.
          applicationNameForUserAgent={`FlowplanMobile/${version}`}
          injectedJavaScriptBeforeContentLoaded={bridgeScript({
            server,
            platform: Platform.OS === "ios" ? "ios" : "android",
            version,
            // "Scan document" in the page: also on Android without Google
            // Play services, where it explains and offers a file instead.
            scanner: scanEntryShown(scanMode(Platform.OS, scannerModule(), scannerAvailable())),
            windows: features.windows,
            inkRecognition,
            ai: deviceAi,
            speech: speechLinked,
            offline: !!copy,
            deviceKey,
            switcherToken,
            callToken: callToken || undefined,
            hours24,
            mailWatch,
            textScale,
            biometricToken,
          })}
          injectedJavaScriptForMainFrameOnly
          injectedJavaScriptBeforeContentLoadedForMainFrameOnly
          onMessage={handleMessage}
          onShouldStartLoadWithRequest={(request) => route(request.url, isMainFrame(request))}
          // Links with target=_blank; on the iPad (and iPhone Duo) those to the instance in a
          // window of their own.
          onOpenWindow={(event) => {
            const url = event.nativeEvent.targetUrl;
            if (!features.openWindow(url)) void route(url, true, true);
          }}
          setSupportMultipleWindows
          onNavigationStateChange={onNavigationStateChange}
          onLoadStart={(event) => {
            nameDownloads();
            const url = event.nativeEvent.url;
            if (left(url)) return;
            // Another document (not just another #route): it reports anew
            // whether back does something; until then the history counts.
            if (url.split("#")[0] !== pageUrl.current.split("#")[0]) pageGone();
            // The hand-off loads although route() should have caught it
            // (#109): stopped, and the sign-in starts here.
            const missed = missedSignIn(url, server);
            if (missed) {
              console.warn("sign-in hand-off was not caught before loading", url);
              if (!missedSignIn(pageUrl.current, server)) beforeHandOff.current = pageUrl.current;
              web.current?.stopLoading();
              void startSignIn(missed.via, "load");
              return;
            }
            loadStarted(navigation.current, url, server);
            bounceForeign(url);
          }}
          // A page is there (also a foreign one, an error page): no longer
          // "Connecting". Failed loads end in onError, which decides.
          onLoad={(event) => {
            const { url } = event.nativeEvent;
            if (left(url)) return;
            const arrived = () => {
              clearTimeout(lateArrival.current);
              setLeaving(false);
              if (showingCopyRef.current || !/^about:blank/.test(url || "")) settle();
            };
            // The old page's last event may carry the next one's address.
            const loading = Platform.OS === "ios" && event.nativeEvent.loading;
            if (!leavingRef.current || !loading) arrived();
            else {
              clearTimeout(lateArrival.current);
              lateArrival.current = setTimeout(arrived, 1500);
            }
          }}
          onLoadEnd={(event) => {
            const url = event.nativeEvent.url;
            if (left(url)) return;
            // A hand-off stopped too late (onLoadStart): back to the page
            // that linked it, not the instance's "Invalid link".
            if (missedSignIn(url, server)) {
              const back = originOf(beforeHandOff.current) === server ? beforeHandOff.current : server;
              run(`location.replace(${JSON.stringify(back)}); true;`);
              return;
            }
            pageUrl.current = url;
            pageRendered(navigation.current);
            if (!fromInstance(url)) return;
            // iOS names the next address while the old page still runs.
            const loading = Platform.OS === "ios" && event.nativeEvent.loading;
            if (!loading) leftServer.current = null;
            if (features.windows) run(windowsScript(windowsAvailable.current));
            run(textScaleScript(textScaleRef.current));
            // A further window on Android starts without a focused view: the
            // keyboard reaches its page only once the web view has the focus.
            if (Platform.OS === "android" && !features.main && features.backFocus()) web.current?.requestFocus();
            if (redeemWhenLoaded.current) {
              run(redeemWhenLoaded.current);
              redeemWhenLoaded.current = null;
            }
            onPageLoaded({ profile, url, loading });
          }}
          // Without a connection: the offline page. Cancelled loads (a newer
          // navigation, a link the app handled) are no failures.
          onError={(event) => {
            const { code, url } = event.nativeEvent;
            // The page being left: its failure says nothing about the next.
            if (url && left(url)) return event.preventDefault();
            // iOS: cancelled (-999), interrupted by the app's own decision (102);
            // Android: a scheme the web view does not load (-10).
            if (code === -999 || code === 102 || code === -10) return;
            if (!url || originOf(url) === server) {
              // Handled here: keep the library from switching to its error view (#640).
              event.preventDefault();
              const failed = () => {
                settle();
                // The stored copy itself failed: the offline screen.
                if (showingCopyRef.current) setOffline("copyFailed");
                else void showCopy();
              };
              // A certificate this device does not trust (src/certs/shell.ts).
              if (!certificateLoadError(event.nativeEvent, server, { reload: () => web.current?.reload(), retry, failed })) failed();
            }
          }}
          // An error page instead of the instance (a proxy's 502 while it is
          // down, a domain that serves something else now): when no Flowplan
          // answers there, the offline screen (or the stored copy) – it has
          // "Try again" and "Switch profile"; the error page has neither.
          // The proxy's own page ("404 page not found" after signing out,
          // #373) is told from Flowplan's by asking the address again
          // (error-page.ts).
          onHttpError={(event) => {
            const { url, statusCode } = event.nativeEvent;
            if (showingCopyRef.current || !httpErrorOnInstance(url, statusCode, server)) return;
            void errorPageStep(
              { url, status: statusCode },
              {
                probe: (address) => probePage(address),
                health: () => checkServer(server, fetchRequest).then(() => true, () => false),
                reloadedRecently: () => Date.now() - reloadedForError.current < RELOAD_AGAIN_MS,
              },
            ).then((step) => {
              if (serverRef.current !== server || showingCopyRef.current || originOf(pageUrl.current || url) !== server) return;
              if (step === "reload") {
                reloadedForError.current = Date.now();
                setSource({ uri: url });
                setAttempt((value) => value + 1);
              } else if (step === "copy") void showCopy();
              else if (step === "errorPage") {
                settle();
                // This address does not work: "Try again" opens the start.
                lostPage.current = null;
                setErrorStatus(statusCode);
                setOffline("errorPage");
              }
            });
          }}
          onContentProcessDidTerminate={processEnded}
          onRenderProcessGone={processEnded}
          // Exports and files: the page fetches them with its cookies and
          // hands them to the share sheet (iOS web views cannot download).
          onFileDownload={(event) => {
            const url = event.nativeEvent.downloadUrl;
            if (originOf(url) === server) downloads.start(url);
            else void Linking.openURL(url).catch(() => {});
          }}
          sharedCookiesEnabled
          thirdPartyCookiesEnabled={false}
          domStorageEnabled
          javaScriptEnabled
          // Back is the app's (back.ts), not a walk through the history.
          allowsBackForwardNavigationGestures={false}
          // The page scrolls inside its own panes; the document itself must
          // not bounce, or a swipe on the tab bar slides the whole layout.
          bounces={false}
          allowsInlineMediaPlayback
          allowsLinkPreview={false}
          mediaPlaybackRequiresUserAction
          mediaCapturePermissionGrantType="grantIfSameHostElsePrompt"
          // No "previous / next / done" bar above the keyboard: native apps have none.
          hideKeyboardAccessoryView
          keyboardDisplayRequiresUserAction={false}
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustContentInsets={false}
          pullToRefreshEnabled={false}
          // The page scales its own text (text-scale.ts).
          textZoom={100}
          // The default, said out loud: HTTP caching as the instance asks for
          // it (its pages "no-store", its files immutable) – never
          // LOAD_CACHE_ELSE_NETWORK, which would open a page of an old build.
          cacheMode="LOAD_DEFAULT"
          webviewDebuggingEnabled={__DEV__}
          // Everything passes the native filter: route() and bounceForeign()
          // decide. (A list of origins here would make the web view hand the
          // identity provider's pages to the system browser mid sign-in.)
          originWhitelist={["*"]}
        />
        {bars.fadeTop ? (
          <LinearGradient pointerEvents="none" colors={[bars.top, transparent(bars.top)]} style={[shellStyles.fade, { top: 0 }]} />
        ) : null}
        {bars.fadeBottom ? (
          <LinearGradient pointerEvents="none" colors={[transparent(bars.bottom), bars.bottom]} style={[shellStyles.fade, { bottom: 0 }]} />
        ) : null}
        <Connecting
          server={server}
          visible={(connecting && !showingCopy) || leaving}
          switchingTo={switching?.name ?? null}
          fadeIn={switching?.fadeIn ?? 0}
          started={started}
          active={active}
          // The splash's mark sits in the middle of the screen; the cover
          // lies between the bars above and below it.
          shift={(bottomSpace - (bars.cover ? 0 : insets.top)) / 2}
          wayOut={wayOut}
          onRetry={retry}
          onSwitchProfile={() => onProfileSwitcher("app")}
        />
      </View>
      <View style={{ height: bottomSpace, backgroundColor: keyboard ? fallback : bars.bottom }} />
      <DownloadProgress downloads={downloads} bottom={keyboard ? bottomSpace : 0} padding={{ left: insets.left, right: insets.right, bottom: keyboard ? 0 : insets.bottom }} />
    </View>
  );
});

const shellStyles = StyleSheet.create({
  fade: { position: "absolute", left: 0, right: 0, height: FADE },
});

export { BACKGROUND };
