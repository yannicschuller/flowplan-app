// The app: first the instance (setup), then the window on it (shell) – with
// what makes it native around it: push notifications, widgets and the timer
// (sync.ts), quick actions, shared text, the app lock and its own settings.
// Several instances are kept as profiles (profiles.ts); push, widgets, badge
// and timer belong to the active one.
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, type AppStateStatus, Linking, Platform, StyleSheet, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import * as Application from "expo-application";
import * as Device from "expo-device";
import * as ScreenCapture from "expo-screen-capture";
import { addAppLinkListener, addPencilListener, consumePendingLink, forgetWebSession, getManagedServer } from "../modules/flowplan-native/src";
import { addShareListener, takeShare, type SharedContent } from "../modules/flowplan-android/src";
import { addOpenedLinkListener, consumeOpenedLink } from "../modules/flowplan-capture/src";
import type { PageMessage } from "./bridge-script";
import { deviceName } from "./device";
import { t } from "./i18n";
import { applyDeviceClock, applyDeviceLocale } from "./native/device-locale";
import { infoOfStatus, OFFLINE_SETTINGS_PATH, parseOfflineStatus, shouldOffer, type OfflineStatus } from "./offline-offer";
import { reportMotion, setMotionProfile } from "./native/motion";
import { assistantRequest } from "./android/assistant";
import { captureRequest, doLink, meetingLink, pathOfAppLink, profileOfLink, type CaptureRequest } from "./navigation";
import { pageScanRequest, scanRequest, scansAtOnce, type ScanRequest } from "./capture";
import { activeProfile, addProfile, findByServer, removeProfile, renameProfile, replaceProfile, setProfileColor, switchProfile, type ProfileColor, type ProfileState } from "./profiles";
import type { CustomHeader } from "./custom-headers";
import { mayOpenSwitcher, pageBehind, switcherChoice, switcherRemoval, SWITCHER_LINK, unsignedProfile, webSessionToForget } from "./profile-picker";
import { checkAndroidUpdate } from "./android-update";
import { checkStoreUpdate } from "./ios-update";
import { askForReview, reviewUse } from "./ios-review";
import { ACTIVE_BEFORE_ASKING } from "./ios/review";
import { store } from "./store";
import { isShareToken } from "./chat-share";
import { studyOf } from "./summary";
import { SheetCover, usePalette } from "./ui";
import { ErrorBoundary } from "./error-boundary";
import { ErrorScreen } from "./screens/ErrorScreen";
import { appLock, BehindLock, Cover, Lock, useLocked } from "./screens/Lock";
import { Settings } from "./screens/Settings";
import { Setup } from "./screens/Setup";
import { ProfileSwitcher } from "./screens/ProfileSwitcher";
import { UpdateProgress } from "./screens/UpdateProgress";
import { Shell, type ShellHandle } from "./screens/Shell";
import { Capture } from "./screens/Capture";
import { ShareCapture, type ShareRequest } from "./screens/ShareCapture";
import { shareDraft, shareTargetPath } from "./android/share";
import { shortcutLinkOpened, syncShortcuts } from "./android/shortcuts";
import { Scan } from "./screens/Scan";
import { VoiceNote } from "./screens/VoiceNote";
import { PageWindow } from "./screens/PageWindow";
import { haptic, onQuickAction, setQuickActions, startAction, type QuickAction } from "./native/actions";
import { scheduleBackgroundRefresh } from "./native/background";
import { checkMailInFront, checkMailOnLeaving, forgetMailWatches, onMailNotificationOpened } from "./native/mail-watch";
import { syncDeviceCalendars } from "./native/device-calendars";
import { askForPushOnce, onNotificationOpened, onNotificationReceived, setUpNotifications } from "./native/notifications";
import { useProfilesRead } from "./native/profiles-read";
import { cleanUpPushKeys, knownPushFields, leavePush, onDeviceTokenChanged, onPushAddressChanged, pushFields, RELAY, relayRefusedBy } from "./native/push";
import { calls, listenToRingTaps } from "./native/calls";
import { useSheets } from "./native/sheets";
import { CallBar, CallPip, CallScreen, useCallScreen } from "./screens/Call";
import { shouldAskFullScreen } from "./screens/CallSettings";
import { openFullScreenSettings } from "../modules/flowplan-calls/src";
import { relayMismatch, widgetPushField, type PushFields } from "./push-relay";
import { onLiveTokensChanged } from "./native/live-push";
import { apply, leaveInstance, listenToTimerStop, quietInstance, refresh, retryPushOff, updateWidgets } from "./native/sync";
import { clearSuiteAnswers, connection, forgetSuiteProfile, redrawSuite, refreshSuite, syncWidgetPreviews, syncWidgetSession } from "./native/suite";
import { applyPersonClock, syncPersonClocks } from "./native/clock";
import { leaveWidgetPush, syncWidgetPush } from "./native/widget-push";
import { capturesSettled, forgetCaptureQueue, sendWaitingCaptures, startCaptureQueue } from "./native/capture-queue";
import { wipeOfflineCopy, wipeOrphanCopies } from "./offline/native";
import { endAllActivities, listenToActivityButtons, nextPoll, refreshActivities, runAppAction } from "./native/activities";
import { widgetAction } from "./widgets/api";
import { addFocusFilterListener } from "../modules/flowplan-intents/src";
import { sendFocusRule, syncIntentProfiles, takeFocusStep } from "./native/intents";
import { syncWatch } from "./native/watch";
import { onNotificationButton, setUpNotificationButtons, syncButtonSession } from "./native/notification-actions";
import { approvalVerifier, forgetApprovalKey, onApprovalKeyChanged, prepareApprovalKey } from "./native/approvals";
import { forgetBiometricKeys } from "./native/biometric-unlock";
import { setLocalRemindersWanted } from "./native/local-reminders";
import { originOf } from "./server";
import { canRegister, errorText, gatherRegistration, type Answers } from "./registration";
import { voiceRequest, type VoiceRequest } from "./voice-bridge";
import { pathOn } from "./ipad";
import { afterLoad, pathFor, pendingFor, type LoadedPage, type PendingPath } from "./pending-path";
import { useHandoff } from "./window-features";
import { mainRequests, useAppWindow, useSharedState, WindowContext, type MainRequest, type WindowProps } from "./windows";
import { syncCertificatePins } from "./certs/review";
import { linkedProfile, openLinkTarget, type OpenLinkTarget } from "./open-links";
import { startLink } from "./start-link";
import Constants from "expo-constants";
import * as WebBrowser from "expo-web-browser";

applyDeviceLocale();
void SplashScreen.preventAutoHideAsync().catch(() => {});

// The hosts whose https links this build claims (app.config.ts, flowplan#972).
const LINK_HOSTS: readonly string[] = ((Constants.expoConfig?.extra as { appLinkHosts?: unknown } | undefined)?.appLinkHosts as string[] | undefined)?.filter(
  (host) => typeof host === "string",
) ?? [];

// The person's time format from the instances (flowplan#1276): when it
// changed, the widgets show the new clock at once.
function followPersonClocks(options: { force?: boolean } = {}) {
  void syncPersonClocks(options).then((changed) => {
    if (!changed) return;
    void redrawSuite();
    void updateWidgets();
  });
}

// iPad and Android tablets: every window is its own App; the first is the
// main window (windows.ts), the others show a page (screens/PageWindow.tsx).
export default function App(props: WindowProps) {
  const appWindow = useAppWindow(props.flowplanWindow);
  // Until the list of profiles is known, the splash screen stays.
  const start = useProfilesRead();
  return (
    <SafeAreaProvider>
      <WindowContext.Provider value={appWindow}>
        {/* The last resort (flowplan#1241): a render error anywhere below
            shows the error and "Try again" instead of closing the app. */}
        <ErrorBoundary name="app" fallback={(message, reset) => <RootError message={message} onRetry={reset} />}>
          {start === null ? null : appWindow.main ? (
            <Root key={start} initialUrl={appWindow.url} shortcut={props.flowplanWindow?.shortcut} />
          ) : (
            <PageWindow key={start} url={appWindow.url} />
          )}
        </ErrorBoundary>
      </WindowContext.Provider>
    </SafeAreaProvider>
  );
}

function RootError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const insets = useSafeAreaInsets();
  const p = usePalette();
  // The splash screen may still cover the window when the first render threw.
  useEffect(() => {
    void SplashScreen.hideAsync().catch(() => {});
  }, []);
  return (
    <View style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right, backgroundColor: p.background }}>
      <ErrorScreen message={message} action={t("retry")} onAction={onRetry} />
    </View>
  );
}

function Root({ initialUrl, shortcut }: { initialUrl: string | null; shortcut?: { id?: string; path?: string; link?: string } }) {
  // Shared with the other windows (windows.ts).
  const [profiles, setProfiles] = useSharedState<ProfileState>("profiles", () => store.profiles());
  const server = activeProfile(profiles)?.server ?? null;
  // Calls (flowplan#955): rings, the page's calls and the system's call UI
  // belong to the active profile's instance – known before the rings that
  // waited for JavaScript are taken.
  useEffect(() => calls.setOrigin(server), [server]);
  useEffect(() => {
    calls.start();
    const taps = listenToRingTaps();
    // Android 14+: once calls were used, ask once for full-screen rings.
    let asked = false;
    const unsubscribe = calls.subscribe(() => {
      if (asked || calls.snapshot().state.phase !== "active" || !shouldAskFullScreen()) return;
      asked = true;
      Alert.alert(t("callFullScreen"), t("callFullScreenText"), [
        { text: t("callFullScreenLater"), style: "cancel", onPress: () => store.setFullScreenHintAt(Date.now()) },
        { text: t("callFullScreenOpen"), onPress: () => openFullScreenSettings() },
      ]);
    });
    return () => {
      taps.remove();
      unsubscribe();
    };
  }, []);
  const [setup, setSetup] = useState(!store.server());
  // The instance a link asked for (flowplan#972, open-links.ts): the setup
  // starts with its address, and its page opens once it is added.
  const [prefill, setPrefill] = useState<string | null>(null);
  // Opened to add a profile, not to switch: its title says so.
  const [adding, setAdding] = useState(false);
  const addingProfile = () => {
    setAdding(true);
    setSetup(true);
  };
  const linkedPage = useRef<{ origin: string; path: string } | null>(null);
  useEffect(() => {
    if (setup) return;
    setPrefill(null);
    setAdding(false);
    linkedPage.current = null;
  }, [setup]);
  const [settings, setSettings] = useState(false);
  // The profile switcher (profile-picker.ts), when it was last closed, and
  // what waits for it to be gone (iOS presents no screen while a sheet leaves).
  const [switcher, setSwitcher] = useState(false);
  const switcherClosedAt = useRef(0);
  const afterSwitcher = useRef<(() => void) | null>(null);
  const locked = useLocked();
  const [lockOn, setLockOn] = useState(store.appLock());
  const [appState, setAppState] = useState<AppStateStatus>((AppState.currentState as AppStateStatus | null) || "active");
  const [signedIn, setSignedIn] = useState(!!store.deviceToken());
  // Counts the registrations: each brings a new device token and ends the old
  // one, which an open capture sheet may just have asked with (P-07).
  const [registrations, setRegistrations] = useState(0);
  const [pushAvailable, setPushAvailable] = useState(true);
  // The capture screen (widgets, controls, Siri, quick actions).
  const [capture, setCapture] = useState<CaptureRequest | null>(null);
  // Android: shared from another app, or quick capture (tile, shortcut).
  const [shareRequest, setShareRequest] = useState<ShareRequest | null>(null);
  // The document scanner (the page's "Scan document", flowplan://scan).
  const [scan, setScan] = useState<ScanRequest | null>(null);
  // A voice note the page asked for (VoiceNote.tsx).
  const [voice, setVoice] = useState<VoiceRequest | null>(null);
  // Which of them, the settings and the call is on the screen (sheets.ts).
  const sheets = useSheets({ call: useCallScreen(), settings, switcher, capture, share: shareRequest, scan: scansAtOnce(scan) ? null : scan, voice }, locked);
  // Where offline use stands on the active profile's device, as its page
  // last reported it (offline-offer.ts), and whether the notification
  // question is open (the offer waits for it).
  const [offlineStatus, setOfflineStatus] = useState<{ profile: string; status: OfflineStatus } | null>(null);
  const [pushAsking, setPushAsking] = useState(false);
  const shell = useRef<ShellHandle>(null);
  // Paths and shares that arrive before the instance's page is there.
  // A window that became the main window keeps its page.
  // The quick action that started the app (iOS): its page opens as the
  // first one, its link (capture) once the app is there.
  const started = useRef<QuickAction | null>(startAction(shortcut));
  const [startPath] = useState(() => pathOn(initialUrl, server));
  const pendingPath = useRef<PendingPath | null>(pendingFor(store.profiles().active, startPath ?? (server && started.current?.path)));
  // For the profile that is active now (after a switch: the new one).
  const openLater = (path: string | null) => {
    pendingPath.current = pendingFor(store.profiles().active, path);
  };
  const registered = useRef<string | null>(null);
  // The registration last sent to the page, and whether the push relay
  // waits for its answer (push.ts → pushFields: pending).
  const sent = useRef<string | null>(null);
  const relayPending = useRef(false);
  const sentRelay = useRef(false);
  // The registrations asked for, and the last one with every answer: a late
  // answer of an older one no longer counts (registration.ts).
  const registerRun = useRef(0);
  const answeredRun = useRef(0);

  // What shows behind the app's screens and above a sheet.
  const { background } = usePalette();
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(background).catch(() => {});
  }, [background]);
  useEffect(() => {
    void checkAndroidUpdate();
    void checkStoreUpdate();
    setUpNotifications();
    // The buttons on notifications, and (iOS) the session they act with.
    void setUpNotificationButtons();
    syncButtonSession();
    void SplashScreen.hideAsync().catch(() => {});
    void updateWidgets();
    // The configurable widgets get the session at once, also offline.
    syncWidgetSession();
    // The person's time format from every signed-in instance, and this
    // device's clock for them (flowplan#1276).
    followPersonClocks({ force: true });
    // Push relay keys of profiles left while the app was not running.
    cleanUpPushKeys();
    // Offline copies of profiles removed while a write was running.
    if (store.profilesRead()) void wipeOrphanCopies(store.profiles().profiles.map((p) => p.id));
    // Signed in before the app kept track of it (#69).
    const id = store.profiles().active;
    if (id && store.deviceToken()) store.setEverSignedIn(id, true);
    // Other profiles' instances that still have to hear "no pushes"; the
    // widgets' push registrations (iOS 26); the pictures in Android 15's
    // widget picker – after the start, nothing of it is urgent.
    const later = setTimeout(() => {
      void retryPushOff();
      void syncWidgetPush();
      void syncWidgetPreviews();
    }, 4000);
    return () => clearTimeout(later);
  }, []);

  const open = useCallback(
    (path: string) => {
      if (!server) return;
      if (!shell.current) return openLater(path);
      // The newest wins over one that still waits.
      pendingPath.current = null;
      shell.current.navigate(path);
    },
    [server],
  );

  // "Teilen" from other apps (Android): the capture screen; before signing
  // in, text and links go to the instance's share target (it signs in first).
  const share = useCallback(
    (shared: SharedContent) => {
      const draft = shareDraft(shared);
      if (!connection() && !draft.files.length) open(shareTargetPath(draft));
      else setShareRequest({ kind: "share", content: shared });
    },
    [open],
  );

  // A page of an instance from outside (flowplan#972): "In der App öffnen"
  // in a browser (flowplan://open?url=…) or a Universal Link / App Link –
  // in the profile of its instance; an instance without one only after
  // asking.
  const openLinked = useRef((_target: OpenLinkTarget) => {});
  openLinked.current = (target) => {
    if (target.kind === "profile") {
      if (target.profileId === store.profiles().active) return open(target.path);
      switchTo(target.profileId);
      openLater(target.path);
      return;
    }
    const host = new URL(target.origin).host;
    Alert.alert(t("linkUnknownTitle"), t("linkUnknown", { host }), [
      { text: t("cancel"), style: "cancel" },
      { text: t("linkInBrowser"), onPress: () => void WebBrowser.openBrowserAsync(target.url).catch(() => {}) },
      {
        text: t("linkAddInstance"),
        onPress: () => {
          linkedPage.current = { origin: target.origin, path: target.path };
          setPrefill(target.origin);
          setSettings(false);
          addingProfile();
        },
      },
    ]);
  };

  // switchTo (below) for the links into the app, always the current one.
  const switchToRef = useRef((_id: string) => {});
  const registerRef = useRef(async () => {});
  const appLink = useCallback(
    (link: string) => {
      if (link.startsWith("flowplan://sign-in")) return shell.current?.signInLink(link);
      // The callback of "Passkey hinzufügen" (Android: from the Custom Tab).
      if (link.startsWith("flowplan://passkey")) return shell.current?.passkeyLink(link);
      if (link.startsWith("flowplan://change-server")) return setSetup(true);
      // Android's shortcut "Switch profile" (android/shortcut-list.ts).
      if (link === SWITCHER_LINK) return openSwitcher.current("app");
      // What a link opens is not to end up under the settings; a step of the
      // app (focus, stop) opens nothing.
      if (!doLink(link)) setSettings(false);
      const linked = openLinkTarget(link, store.profiles(), LINK_HOSTS);
      if (linked) return openLinked.current(linked);
      shortcutLinkOpened(link);
      // A widget's link names its profile (flowplan#1147): that profile
      // first, so the page opens in the widget's instance. A profile that is
      // gone: the active one, as before.
      const profile = profileOfLink(link);
      const switched = !!profile && profile !== store.profiles().active && store.profiles().profiles.some((p) => p.id === profile);
      if (switched) switchToRef.current(profile);
      // Android's "Quick capture" tile: the capture sheet,
      // a note like the page's quick capture (flowplan#1042); sharing from
      // other apps stays on ShareCapture.
      if (link === "flowplan://quick-capture") return setCapture({ mode: "note" });
      // Capture (widgets, controls, Siri), steps of the app (focus, stop),
      // a meeting's note – each checked before anything happens.
      const request = captureRequest(link);
      if (request) return setCapture(request);
      // Google Assistant (flowplan#1469): the capture sheet with the spoken
      // text, or a page (the app's search) – android/assistant.ts.
      const assistant = assistantRequest(link);
      if (assistant?.kind === "capture") return setCapture(assistant.request);
      if (assistant?.kind === "open") {
        if (switched) openLater(assistant.path);
        else open(assistant.path);
        return;
      }
      const scanning = scanRequest(link);
      if (scanning) return setScan(scanning);
      const step = doLink(link);
      if (step) return void runAppAction(step.action, step.minutes);
      const meeting = meetingLink(link);
      if (meeting) {
        const target = connection();
        const failed = (why: string) => Alert.alert(t("meetingNotes"), why);
        if (!target) return failed(t("widgetSignIn"));
        void widgetAction<{ url?: string }>(target, "meeting.note", { ...meeting, zone: Intl.DateTimeFormat().resolvedOptions().timeZone }).then((result) => {
          if (!result.ok) return failed("error" in result ? result.error || t("widgetOffline") : t("widgetSignIn"));
          const path = pathOfAppLink(`flowplan://open?path=${encodeURIComponent(result.value.url ?? "")}`);
          if (path) open(path);
        });
        return;
      }
      const path = pathOfAppLink(link);
      // After a switch the page of the other instance is still loading: the
      // path waits for it (onPageLoaded).
      if (path && switched) openLater(path);
      else if (path) open(path);
    },
    [open],
  );

  // Links into the app (widgets, Live Activity, notifications, quick
  // actions). This runs again when the instance changes: what started the app
  // acts only once (start-link.ts).
  const [takeStartLink] = useState(() => startLink(() => Linking.getInitialURL()));
  useEffect(() => {
    void takeStartLink({
      ready: !!server,
      // Before the first setup only what asks for an instance itself.
      needsInstance: (link) => !link.startsWith("flowplan://change-server") && link !== SWITCHER_LINK && !openLinkTarget(link, store.profiles(), LINK_HOSTS),
      open: appLink,
    });
    const links = Linking.addEventListener("url", ({ url }) => appLink(url));
    const opened = onNotificationOpened(open);
    // New mail of a watched inbox (native/mail-watch.ts): the mail, in its
    // profile.
    const mailOpened = onMailNotificationOpened(appLink);
    const received = onNotificationReceived(() => void refresh());
    const buttons = onNotificationButton(open);
    // "Switch profile": the profile switcher (the profile screen before there is a profile).
    const quickAction = ({ id, path, link }: QuickAction) => (id === "server" ? openSwitcher.current("app") : link ? appLink(link) : path && open(path));
    const first = started.current;
    started.current = null;
    if (first && (first.id === "server" || first.link)) quickAction(first);
    const actions = onQuickAction(quickAction);
    const takeAndShow = () => void takeShare().then((shared) => shared && share(shared));
    takeAndShow();
    const shares = addShareListener(takeAndShow);
    // iPad: Apple Pencil double-tap and squeeze go to the page.
    const pencil = addPencilListener((action) => shell.current?.pencil(action));
    // App Shortcuts and Siri ("Voice memo", "Start focus") hand a link over.
    const pending = consumePendingLink();
    if (pending) appLink(pending);
    const intentLinks = addAppLinkListener(appLink);
    // A result tapped in Spotlight (iOS).
    const found = consumeOpenedLink();
    if (found) appLink(found);
    const spotlight = addOpenedLinkListener(appLink);
    // "End" and "Stop" in the Live Activities.
    const activityButtons = listenToActivityButtons();
    // "Stop" in the timer's Live Activity, which Swift answered (iOS).
    const timerStop = listenToTimerStop();
    return () => {
      timerStop.remove();
      spotlight.remove();
      intentLinks.remove();
      activityButtons.remove();
      pencil.remove();
      links.remove();
      opened.remove();
      mailOpened.remove();
      received.remove();
      buttons.remove();
      actions.remove();
      shares.remove();
    };
  }, [appLink, open, server, share, takeStartLink]);

  // Android: app shortcuts with the recently opened pages (android/shortcuts.ts).
  // "Lernen" with flashcards (summary.study); native/sync.ts updates it
  // when a summary changes that.
  useEffect(() => {
    const study = !!studyOf(store.summary());
    if (Platform.OS === "android") void syncShortcuts(signedIn, study);
    else setQuickActions(signedIn, study);
  }, [signedIn]);

  // Handoff: a page from the Mac or another device, on its profile.
  useHandoff(
    () => store.profiles(),
    (target) => {
      if (target.profileId === store.profiles().active) return open(target.path);
      switchTo(target.profileId);
      openLater(target.path);
    },
  );
  useEffect(() => void scheduleBackgroundRefresh(signedIn), [signedIn]);
  // The chosen device calendars to their instances (at most every 15
  // minutes; again on every return to the foreground below).
  useEffect(() => {
    if (signedIn) void syncDeviceCalendars();
  }, [signedIn]);

  // The app lock (app-lock.ts): asks at the start and after a minute away.
  useEffect(() => {
    const follow = (state: AppStateStatus) => {
      appLock.change(state);
      setAppState(state);
    };
    const subscription = AppState.addEventListener("change", follow);
    follow((AppState.currentState as AppStateStatus | null) || "active");
    return () => subscription.remove();
  }, []);

  // Back in the foreground: fresh widgets and badge.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") {
        // The pages just opened, for the next long press on the icon.
        void syncShortcuts(!!store.deviceToken());
        // Mail read in here leaves the badge.
        void checkMailOnLeaving();
      }
      if (state === "active") {
        // The 24-hour setting may have changed meanwhile (#959): the widgets
        // refreshed below use it.
        applyDeviceClock();
        void checkAndroidUpdate();
        void checkStoreUpdate();
        const pending = consumePendingLink();
        if (pending) appLink(pending);
        // A missing or outdated session of the configurable widgets is
        // written again (and the widgets reload), also offline.
        syncWidgetSession();
        syncWatch();
        syncButtonSession();
        // The person's time format, asked again after a few minutes; the
        // device's clock when it changed.
        followPersonClocks();
        if (store.deviceToken())
          void refresh().then((result) => {
            if (!("signedOut" in result)) return;
            setSignedIn(false);
            // The page may still be signed in: a new token, or its "signed out".
            void registerRef.current();
          });
        void retryPushOff();
        void syncWidgetPush();
        void syncDeviceCalendars();
        // Watched inboxes: state and badge only (the app is in front).
        void checkMailInFront();
      }
    });
    return () => subscription.remove();
  }, [appLink]);

  // What runs now (focus, meeting, imports, incidents) as Live Activities /
  // ongoing notifications: asked while the app is in front – every minute,
  // every few seconds while an import or export runs.
  useEffect(() => {
    if (appState !== "active" || !signedIn) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      await refreshActivities({ foreground: true }).catch(() => {});
      if (!stopped) timer = setTimeout(() => void poll(), nextPoll());
    };
    void poll();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [appState, signedIn]);

  // The active profile's "Animations" (motion.ts) for the app's own screens.
  useEffect(() => setMotionProfile(profiles.active), [profiles.active]);

  // Offline use, offered once per profile (#203, offline-offer.ts): when its
  // page reports that it can and it is off, the window is in front and
  // nothing else asks. A moment after the report, so the page is there.
  const front = !!server && !setup && !settings && !switcher && !locked && appState === "active" && !capture && !shareRequest && !scan && !voice;
  const activeId = profiles.active;
  // The page stays behind the setup, for Cancel (profile-picker.ts).
  const [lastPage, setPage] = useState({ profile: activeId, setup, shown: true, window: 0 });
  const page = pageBehind(lastPage, activeId, setup);
  if (page !== lastPage) setPage(page);
  const status = offlineStatus && offlineStatus.profile === activeId ? offlineStatus.status : null;
  useEffect(() => {
    if (!activeId || !shouldOffer({ status, offered: store.offlineOffered(activeId), signedIn, front, otherQuestion: pushAsking })) return;
    const timer = setTimeout(() => {
      if (store.profiles().active !== activeId || store.offlineOffered(activeId)) return;
      // Asked once, whatever the answer: "Nicht jetzt" is not asked again.
      store.setOfflineOffered(activeId);
      Alert.alert(t("offerTitle"), t("offerText"), [
        { text: t("offerLater"), style: "cancel" },
        { text: t("offerSave"), onPress: () => shell.current?.offline("enable") },
      ]);
    }, 1500);
    return () => clearTimeout(timer);
  }, [activeId, status, signedIn, front, pushAsking]);

  // Apple's rating prompt (iOS, src/ios-review.ts): a day counts when the
  // live page is in front and signed in; after two minutes of it in one go
  // (no lock, no error or offline page, no sheet, no other question) the
  // app may ask, if the rules of src/ios/review.ts allow. Anything in
  // between starts the two minutes again.
  const [live, setLive] = useState(false);
  const reviewMoment = Platform.OS === "ios" && front && live && signedIn && !pushAsking;
  const reviewMomentRef = useRef(false);
  reviewMomentRef.current = reviewMoment;
  useEffect(() => {
    if (!reviewMoment) return;
    reviewUse();
    const timer = setTimeout(() => void askForReview(() => reviewMomentRef.current), ACTIVE_BEFORE_ASKING);
    return () => clearTimeout(timer);
  }, [reviewMoment]);

  // With the app lock on, nothing of the page shows while the app is not in
  // front (app switcher, Face ID prompt, a system sheet): an opaque cover, and
  // no screenshots or recordings while locked. On Android that is FLAG_SECURE,
  // which also keeps the page out of the app switcher's snapshot, so it stays
  // on as long as the lock is on.
  const covered = lockOn && appState !== "active";
  const secure = lockOn && (Platform.OS === "android" || locked || covered);
  const cover = covered ? <Cover /> : null;
  // The page keeps its focus under the lock: a hardware keyboard would type into it.
  useEffect(() => {
    if (locked) shell.current?.blur();
  }, [locked]);
  useEffect(() => {
    if (setup) shell.current?.blur();
  }, [setup]);
  useEffect(() => {
    if (secure) void ScreenCapture.preventScreenCaptureAsync("lock").catch(() => {});
    else void ScreenCapture.allowScreenCaptureAsync("lock").catch(() => {});
  }, [secure]);

  // Signed out in the page (or the session ended): the next registration
  // finds out, widgets and badge are cleared.
  const signedOut = useCallback(() => {
    registered.current = null;
    // Push through the relay ends with the session: relay tokens and key go
    // (a new sign-in makes new ones).
    const id = store.profiles().active;
    if (id) {
      void leavePush(id);
      // Its widgets' push registration ends with the device token.
      leaveWidgetPush(id);
      // Its inboxes are no longer watched: the sign-ins go.
      forgetMailWatches(id);
    }
    store.setDeviceToken(null);
    store.setShareToken(null);
    syncButtonSession();
    setSignedIn(false);
    void apply(null);
    void endAllActivities();
  }, []);

  // Registers this installation for the page's session: device token for the
  // widgets, and for notifications the push relay's token and this
  // profile's public key (native/push.ts) – or, for instances without the
  // relay, an Expo push token. Again when any of them or the session changes.
  // What does not answer in time or fails goes without holding the
  // registration up, and follows when it arrives (registration.ts, flowplan#1559).
  const register = useCallback(async (): Promise<void> => {
    const profile = activeProfile(store.profiles());
    if (!server || profile?.server !== server) return;
    const run = ++registerRun.current;
    // Captures on their way with the device token this registration would end.
    if (store.deviceToken()) {
      await capturesSettled(profile.id);
      if (run !== registerRun.current) return;
    }
    const log = (text: string) => console.warn(`Flowplan: registration: ${text}`);
    // What this run sent last.
    let last: string | null = null;
    const send = ({ push: address, key: approval }: Answers<PushFields & { pending?: boolean }, string | null>, late: boolean) => {
      // Another profile meanwhile, or a newer registration has it all.
      const active = activeProfile(store.profiles());
      if (active?.id !== profile.id || active.server !== server) return;
      if (late && run < answeredRun.current) return;
      if (address.sure && approval.sure) answeredRun.current = Math.max(answeredRun.current, run);
      // (Registered by this run without an address: nothing to lose there.)
      if (!canRegister({ push: address, key: approval }, last === null && !!store.deviceToken())) {
        // The instance keeps what it has of this device; only whether the
        // session still lives has to be known.
        log("push address unknown, the device stays registered as it is");
        void refresh().then((result) => {
          if (!("signedOut" in result)) return;
          signedOut();
          void register();
        });
        return;
      }
      const { pending = false, ...push } = address.value ?? { pushToken: null };
      // "Approve" on workflow approvals: the verifier of this profile's
      // confirmation key (native/approvals.ts), made here on iOS.
      const approvalKey = approval.value ?? null;
      relayPending.current = pending;
      sentRelay.current = !!push.relayToken;
      // Live Activity tokens reach the instance on their own (live-push.ts):
      // not a reason to register again.
      const { liveActivityRelayTokens: _live, liveActivityLabels: _labels, ...lasting } = push;
      const key = `${server}|${JSON.stringify(lasting)}|${approvalKey ?? ""}`;
      // Without a token this device has to register again, whatever it sent
      // last: skipped, it stayed signed out until the app's next start (P-07).
      if (registered.current === key && store.deviceToken()) {
        // The late answer only says that the relay waits for the sign-in,
        // which the instance has confirmed meanwhile.
        if (pending) {
          relayPending.current = false;
          void register();
        }
        return;
      }
      // On its way already.
      if (late && last === key) return;
      // A ring's ticket and the running call belong to the device token that
      // a registration ends, and the app registers with every start (also one
      // by a ring): only once they are over.
      if (store.deviceToken() && calls.busy()) return calls.whenOver(() => void register());
      last = key;
      sent.current = key;
      shell.current?.register({
        installationId: store.installationId(),
        platform: Platform.OS === "ios" ? "ios" : "android",
        name: deviceName([Device.deviceName, Device.modelName], Platform.OS === "ios" ? (Platform.isPad ? "iPad" : "iPhone") : "Android"),
        appVersion: `${Application.nativeApplicationVersion ?? ""} (${Application.nativeBuildVersion ?? ""})`,
        ...push,
        ...(approvalKey ? { approvalKey } : {}),
        // The active profile gets notifications (others keep their entry for
        // the widgets, quietInstance); older instances ignore the field.
        push: true,
        // iOS 26: the widgets' push registration (widget-push.ts), when there is one.
        ...widgetPushField(store.widgetPushRecord(profile.id), profile.server),
        // A share token for sharing into a chat (flowplan#955, chat-share.ts);
        // older instances ignore the field.
        shareToken: true,
      });
    };
    await gatherRegistration<PushFields & { pending?: boolean }, string | null>(
      {
        push: { name: "push address", ask: () => pushFields(profile, { create: !!store.deviceToken() }), known: () => knownPushFields(profile) },
        key: { name: "confirmation key", ask: () => prepareApprovalKey(profile.id, t("approvePrompt")), known: () => approvalVerifier(profile.id) },
      },
      send,
      log,
    ).catch((error) => log(errorText(error)));
  }, [server, signedOut]);
  registerRef.current = register;

  // A new APNs / FCM token, or new Live Activity tokens: registered again.
  useEffect(() => {
    const again = () => {
      registered.current = null;
      void register();
    };
    const tokens = onDeviceTokenChanged(again);
    // A new UnifiedPush endpoint or PushKit token (flowplan#955).
    const address = onPushAddressChanged(again);
    onLiveTokensChanged(again);
    onApprovalKeyChanged(again);
    return () => {
      tokens.remove();
      address.remove();
      onLiveTokensChanged(null);
      onApprovalKeyChanged(null);
    };
  }, [register]);

  const onMessage = useCallback(
    async (message: PageMessage) => {
      switch (message.type) {
        case "registered": {
          const body = message.body as { deviceToken?: string; shareToken?: unknown; push?: boolean; pushAvailable?: boolean; pushRelay?: unknown } | null;
          if (message.status === 200 && body?.deviceToken) {
            store.setDeviceToken(body.deviceToken);
            // Each registration makes a new one (the old one stops working).
            store.setShareToken(isShareToken(body.shareToken) ? body.shareToken : null);
            const id = store.profiles().active;
            if (id) {
              store.setEverSignedIn(id, true);
              // Active again: it gets notifications with this registration.
              store.setPushOffPending(id, false);
              // The instance dropped the widgets' push registration (the
              // relay refused it): a new one below.
              if ((body as { widgetPush?: unknown }).widgetPush === false && store.widgetPushRecord(id)) store.setWidgetPushRecord(id, null);
            }
            syncButtonSession();
            // Captures the token before no longer got through.
            void sendWaitingCaptures();
            // The widgets' push token for this sign-in (iOS 26).
            void syncWidgetPush();
            // Without push from the instance, due tasks become reminders of
            // the phone itself (local-reminders.ts).
            setLocalRemindersWanted(body.push !== true);
            setSignedIn(true);
            setRegistrations((value) => value + 1);
            setPushAvailable(body.pushAvailable !== false);
            // A new sign-in: that person's time format (flowplan#1276).
            followPersonClocks();
            registered.current = sent.current;
            void refresh();
            // Signed in for sure now: the push relay registration that
            // waited for it, and the instance gets its token.
            // The instance sends through another relay or signs as another
            // origin: the relay registration goes, register without it.
            if (sentRelay.current && server && relayMismatch(body.pushRelay, RELAY, server)) {
              sentRelay.current = false;
              relayRefusedBy(server);
              const id = store.profiles().active;
              if (id) void leavePush(id);
              registered.current = null;
              void register();
            } else if (relayPending.current) {
              relayPending.current = false;
              registered.current = null;
              void register();
            }
            // Asked once, right after the first sign-in (the offer of
            // offline use waits for it).
            if (body.pushAvailable !== false && (await askForPushOnce(setPushAsking)) === "granted") {
              registered.current = null;
              void register();
            }
          } else if (message.status === 401) {
            // Signed out: nothing of the account stays in widgets and badge.
            signedOut();
          }
          return;
        }
        case "refresh":
          // No device token yet (signed in without a full page load): the
          // registration brings one, and with it the first summary.
          if (!store.deviceToken()) void register();
          else void refresh();
          return;
        case "haptic":
          haptic(message.kind);
          return;
        case "openSettings":
          setSettings(true);
          return;
        // "Other server? Switch profile" on the sign-in pages (#69): the
        // profiles; the page that asked stays behind them.
        case "openProfiles":
          setSettings(false);
          setSetup(true);
          return;
        case "scanDocument": {
          const request = pageScanRequest(message);
          if (request) setScan(request);
          return;
        }
        // The page's quick capture: the same sheet as the widgets'
        // (flowplan#1042), a note like the page's own dialog.
        case "quickCapture":
          setCapture({ mode: "note" });
          return;
        // A configuration profile (CalDAV) installs only from Safari; only
        // addresses of the instance.
        case "openInBrowser":
          if (server && originOf(message.url) === server) void Linking.openURL(message.url).catch(() => {});
          return;
        case "voiceNote": {
          const request = voiceRequest(message);
          if (request) setVoice(request);
          return;
        }
        // The person's "Animations" in Flowplan (#260, motion.ts).
        case "motion":
          reportMotion(store.profiles().active, message.value);
          return;
        // Where offline use stands (#203, offline-offer.ts): for the offer
        // and the app's settings. On already: never offered here.
        case "offlineStatus": {
          const status = parseOfflineStatus(message.status);
          const id = store.profiles().active;
          if (!status || !id) return;
          setOfflineStatus({ profile: id, status });
          // Kept for the settings (Android), not for every step of a run.
          if (!status.busy) store.setOfflineInfo(id, infoOfStatus(status));
          if (status.enabled && !store.offlineOffered(id)) store.setOfflineOffered(id);
          return;
        }
      }
    },
    [server, register, signedOut],
  );

  const onPageLoaded = useCallback((page: LoadedPage) => {
    // The path that waited, unless the window opened there already – only on
    // its own profile's page.
    if (server) {
      const next = afterLoad(pendingPath.current, page, server);
      pendingPath.current = next.pending;
      if (next.open) shell.current?.navigate(next.open);
    }
    // A full page load after signing out (the web app reloads): is the
    // device token still valid?
    if (registered.current && store.deviceToken())
      void refresh().then((result) => {
        if ("signedOut" in result) {
          signedOut();
          void register();
        }
      });
    else void register();
  }, [server, register, signedOut]);

  const saveProfiles = (next: ProfileState) => {
    store.setProfiles(next);
    setProfiles(next);
  };

  // Another profile becomes active (switch, a new profile): what only the
  // active profile has goes – push through the relay, Live Activities, the
  // summary, badge and overview widget – but its device token stays: widgets
  // set to this profile keep showing it, and its instance is told to send no
  // notifications here any more (sync.ts → quietInstance; an older instance
  // is left as before). Read and cleared while it is still the active one;
  // the sign-in in the web view stays, so coming back registers again.
  const deactivate = () => {
    const current = activeProfile(store.profiles());
    if (!current) return;
    const token = store.deviceToken();
    registered.current = null;
    void leavePush(current.id);
    store.leaveActive(current.id);
    void apply(null);
    void endAllActivities();
    pendingPath.current = null;
    if (token) void quietInstance(current.id, current.server, token);
  };

  // Leaves the active profile's instance for good (signing out and removing
  // the profile, another address for it): its entry for this phone goes,
  // nothing of it stays in widgets and badge. Read and cleared while it is
  // still the active one.
  const leaveActive = () => {
    const current = activeProfile(store.profiles());
    if (!current) return;
    const token = store.deviceToken();
    signedOut();
    store.forgetInstance(current.id);
    void clearSuiteAnswers(current.id);
    // Captures still waiting on this phone go with the instance.
    void forgetCaptureQueue(current.id);
    pendingPath.current = null;
    void leaveInstance(current.server, token);
  };

  const switchTo = (id: string) => {
    setSettings(false);
    setSetup(false);
    if (id === store.profiles().active) return;
    deactivate();
    saveProfiles(switchProfile(store.profiles(), id));
    // That profile's person's time format, as last known and asked again
    // (flowplan#1276).
    applyPersonClock();
    followPersonClocks({ force: true });
    // Signed in there already (its token kept for its widgets): badge,
    // overview and timer follow at once; the page registers again.
    setSignedIn(!!store.deviceToken());
    syncButtonSession();
    void refreshSuite({ force: true });
  };

  switchToRef.current = switchTo;

  // The colour dot of a profile (Manage profiles); null: derived again.
  const colorProfile = (id: string, color: ProfileColor | null) => {
    saveProfiles(setProfileColor(store.profiles(), id, color));
    void refreshSuite({ force: true });
  };

  // The profile switcher: from the page (its top frame, only while the window
  // is in front and not right after the last one closed), from the quick
  // action, Android's shortcut and ⇧⌘P. Without a profile: the setup.
  const openSwitcher = useRef((_from: "page" | "app" | "keyboard") => {});
  openSwitcher.current = (from) => {
    if (!activeProfile(store.profiles())) return setSetup(true);
    const fromPage = from === "page";
    const inFront = !setup && !settings && !locked && !covered;
    if (!mayOpenSwitcher({ open: switcher, front: inFront, closedAt: switcherClosedAt.current, now: Date.now(), fromPage })) return;
    if (!fromPage) {
      setSettings(false);
      setSetup(false);
    }
    afterSwitcher.current = null;
    setSwitcher(true);
  };
  // Closes the sheet; `next` runs once it is gone.
  const closeSwitcher = (next?: () => void) => {
    switcherClosedAt.current = Date.now();
    afterSwitcher.current = next ?? null;
    setSwitcher(false);
    // Android has no onDismiss: the next screen at once.
    if (Platform.OS !== "ios") switcherGone();
  };
  const switcherGone = () => {
    sheets.gone("switcher");
    const next = afterSwitcher.current;
    afterSwitcher.current = null;
    next?.();
  };
  // A further window's switcher (#354, screens/PageWindow.tsx): the sheet is
  // that window's, what it asks for happens here.
  const fromWindow = useRef((_request: MainRequest) => {});
  fromWindow.current = (request) => {
    if (request.type === "switchProfile") {
      const choice = switcherChoice(store.profiles(), request.id);
      if (choice) switchTo(choice.switchTo);
    } else if (request.type === "removeProfile") {
      removeOther(request.id);
    } else if (request.type === "addProfile") {
      setSettings(false);
      addingProfile();
    } else {
      setSetup(false);
      setSettings(true);
    }
  };
  useEffect(() => mainRequests.listen((request) => fromWindow.current(request)), []);

  // The active profile's custom headers changed in the app settings
  // (flowplan#860): the iOS extensions get them with the session, the window
  // loads the instance again.
  const [headersVersion, setHeadersVersion] = useState(0);
  const headersChanged = () => {
    syncWidgetSession();
    syncButtonSession();
    setHeadersVersion((value) => value + 1);
  };

  // A new instance from the setup (checked there): a new profile, active –
  // with its custom headers (flowplan#860) before its window loads.
  const connect = (origin: string, name: string, headers: CustomHeader[]) => {
    const current = store.profiles();
    // Added although it is in the list, which could be read only now.
    const known = findByServer(current, origin);
    if (known) {
      setProfiles(current);
      return switchTo(known.id);
    }
    const { state, profile } = addProfile(current, { server: origin, name });
    store.setCustomHeaders(profile.id, headers);
    deactivate();
    saveProfiles(state);
    // Added for a link (flowplan#972): its page once the instance is there.
    if (linkedPage.current?.origin === origin) openLater(linkedPage.current.path);
    linkedPage.current = null;
    setSignedIn(false);
    setSetup(false);
    void refreshSuite({ force: true });
  };

  // Signs out of the active profile's instance and removes the profile; the
  // next one becomes active, or the setup shows.
  const forget = async () => {
    const current = activeProfile(store.profiles());
    if (!current) return;
    setSettings(false);
    leaveActive();
    await shell.current?.signOut();
    const next = removeProfile(store.profiles(), current.id);
    saveProfiles(next);
    dropProfile(current.id);
    if (!next.active) setSetup(true);
  };

  // What the app keeps of a profile that is gone.
  const dropProfile = (id: string) => {
    store.setEverSignedIn(id, false);
    store.forgetAppDevice(id);
    forgetMailWatches(id);
    forgetApprovalKey(id);
    forgetBiometricKeys(id);
    leaveWidgetPush(id);
    void forgetSuiteProfile(id);
    // The offline copy of the instance's content goes with the profile, and
    // what was remembered of it (motion, the offer).
    void wipeOfflineCopy(id);
    void forgetCaptureQueue(id);
    store.forgetLasting(id);
    void refreshSuite({ force: true });
  };

  // Removes a profile that is not active from the switcher (#651), as
  // "Sign out and remove the profile" does for the active one – without
  // switching to it: its instance forgets this device (the device token
  // ends; push and Live Activities left it with the last switch), the web
  // view's sign-in there goes (its cookies – unless another profile has the
  // same host), and so do its widget data and push registration, offline
  // copy, device and approval keys. Widgets set to it show the active
  // profile; its pinned Android page shortcuts stay disabled. The data on
  // the server stays.
  const removeOther = (id: string) => {
    const state = store.profiles();
    const profile = switcherRemoval(state, id);
    if (!profile) return;
    const token = store.deviceTokenOf(id);
    const web = webSessionToForget(state, profile);
    leaveWidgetPush(id);
    void leavePush(id);
    store.forgetInstance(id);
    void clearSuiteAnswers(id);
    void leaveInstance(profile.server, token);
    if (web) void forgetWebSession(web);
    saveProfiles(removeProfile(store.profiles(), id));
    dropProfile(id);
  };

  // The profile screen (#69): the active profile, never signed in, gets
  // another address – a new profile in its place – or goes. The profile
  // screen stays for the next step (another profile, or a new one).
  const replaceUnsigned = (id: string, origin: string, name: string, headers: CustomHeader[]) => {
    const current = activeProfile(store.profiles());
    if (!current || current.id !== id || store.everSignedIn(id)) return;
    let next: ProfileState;
    try {
      const replaced = replaceProfile(store.profiles(), id, { server: origin, name });
      next = replaced.state;
      store.setCustomHeaders(replaced.profile.id, headers);
    } catch {
      return;
    }
    leaveActive();
    saveProfiles(next);
    dropProfile(id);
    setSetup(false);
  };
  const removeUnsigned = (id: string) => {
    const current = activeProfile(store.profiles());
    if (!current || current.id !== id || store.everSignedIn(id)) return;
    leaveActive();
    saveProfiles(removeProfile(store.profiles(), id));
    dropProfile(id);
    setSetup(true);
  };

  // Focus filters (iOS, native/intents.ts): the Focus's profile and
  // workspace when it starts or changes, the profile before when it ends.
  const followFocus = useRef(() => {});
  followFocus.current = () => {
    if (!store.profilesRead()) return;
    const step = takeFocusStep(store.profiles());
    if (step?.switchTo) {
      switchTo(step.switchTo);
      if (step.path) openLater(step.path);
    } else if (step?.path) open(step.path);
    void sendFocusRule(connection(), store.profiles().active);
  };
  useEffect(() => {
    if (store.profilesRead()) syncIntentProfiles(profiles);
  }, [profiles]);
  // The Apple Watch gets the profiles' names and instances (native/watch.ts).
  useEffect(() => syncWatch(), [profiles]);
  // Captures saved without a connection (flowplan#1042): sent now, back in
  // the foreground and when the network comes back.
  useEffect(() => startCaptureQueue(), []);
  // Pinned certificates follow the profiles (certs/review.ts).
  useEffect(() => syncCertificatePins(profiles.profiles.map((profile) => profile.server)), [profiles]);
  useEffect(() => {
    followFocus.current();
    const focus = addFocusFilterListener(() => followFocus.current());
    const foreground = AppState.addEventListener("change", (state) => state === "active" && followFocus.current());
    return () => {
      focus.remove();
      foreground.remove();
    };
  }, []);

  return (
    <SheetCover.Provider value={cover}>
      {/* The app's own screens (setup, offline); the window on the instance
          and the call screen set theirs after it. */}
      <StatusBar style="auto" />
      <BehindLock hidden={locked || covered}>
        {server && page.shown ? (
          <BehindLock hidden={setup}>
            <Shell
              key={page.window}
              ref={shell}
              server={server}
              // The page that waits for this profile: loaded at once.
              entry={(id) => pathFor(pendingPath.current, id)}
              profile={activeProfile(profiles)?.id ?? ""}
              profileName={activeProfile(profiles)?.name ?? ""}
              onMessage={(message) => void onMessage(message)}
              // The page's own link to the switcher counts as the page's request.
              onAppLink={(link) => (link === SWITCHER_LINK ? openSwitcher.current("page") : appLink(link))}
              onProfileLink={(url) => {
                const target = linkedProfile(url, store.profiles());
                if (target) openLinked.current({ kind: "profile", ...target });
                return !!target;
              }}
              onProfileSwitcher={(from) => openSwitcher.current(from)}
              onPageLoaded={onPageLoaded}
              onLiveChange={setLive}
              active={!setup && !settings && !switcher && !locked && !covered}
              headersVersion={headersVersion}
            />
          </BehindLock>
        ) : null}
        {setup || !server ? (
          <View style={StyleSheet.absoluteFill}>
            {/* Over the page's own. */}
            <StatusBar style="auto" />
            <Setup
              // From the profiles to the first start (the last one removed): a
              // fresh screen with the suggested address.
              key={`${profiles.profiles.length ? "profiles" : "first"}:${prefill ?? ""}`}
              profiles={profiles}
              suggested={server ? null : getManagedServer()}
              add={adding}
              prefill={prefill}
              onConnect={connect}
              onSwitch={switchTo}
              onCancel={server ? () => setSetup(false) : undefined}
              unsigned={unsignedProfile(profiles, store.everSignedIn)}
              onReplace={replaceUnsigned}
              onRemove={removeUnsigned}
            />
          </View>
        ) : null}
      </BehindLock>
      {server ? (
        <Settings
          open={settings}
          visible={sheets.shows("settings")}
          profiles={profiles}
          signedIn={signedIn}
          pushAvailable={pushAvailable}
          onClose={() => setSettings(false)}
          onDismiss={() => sheets.gone("settings")}
          onSwitch={switchTo}
          onRename={(id, name) => saveProfiles(renameProfile(store.profiles(), id, name))}
          onColor={colorProfile}
          onAddProfile={() => {
            setSettings(false);
            addingProfile();
          }}
          onForget={() => void forget()}
          onPushChanged={() => {
            registered.current = null;
            void register();
          }}
          onLockChanged={() => setLockOn(store.appLock())}
          onHeadersChanged={headersChanged}
          offlineInfo={!settings ? null : status ? infoOfStatus(status) : activeId ? store.offlineInfo(activeId) : null}
          onAskOffline={() => shell.current?.offline("status")}
          onOpenOffline={() => {
            setSettings(false);
            open(OFFLINE_SETTINGS_PATH);
          }}
        />
      ) : null}
      {server ? (
        <ProfileSwitcher
          visible={sheets.shows("switcher")}
          profiles={profiles}
          onSwitch={(id) => {
            const choice = switcherChoice(store.profiles(), id);
            closeSwitcher();
            if (choice) switchTo(choice.switchTo);
          }}
          // Confirmed in the sheet, which stays open (the list follows).
          onRemove={removeOther}
          onAdd={() => closeSwitcher(addingProfile)}
          onManage={() => closeSwitcher(() => setSettings(true))}
          onClose={() => closeSwitcher()}
          onDismiss={switcherGone}
        />
      ) : null}
      {server ? (
        <Capture request={sheets.shows("capture") ? capture : null} registrations={registrations} onClose={() => setCapture(null)} onDismiss={() => sheets.gone("capture")} onOpen={open} />
      ) : null}
      {server ? <ShareCapture request={sheets.shows("share") ? shareRequest : null} onClose={() => setShareRequest(null)} onDismiss={() => sheets.gone("share")} onOpen={open} /> : null}
      {server ? (
        <Scan request={sheets.shows("scan") || (scansAtOnce(scan) && !locked) ? scan : null} hidden={locked || covered} onClose={() => setScan(null)} onDismiss={() => sheets.gone("scan")} onOpen={open} />
      ) : null}
      {server ? (
        <VoiceNote
          request={sheets.shows("voice") ? voice : null}
          onDismiss={() => sheets.gone("voice")}
          onResult={(id, scripts) => {
            shell.current?.deliver(scripts);
            setVoice((current) => (current?.id === id ? null : current));
          }}
        />
      ) : null}
      {/* Calls (flowplan#955): the call screen, and its bar while it runs behind the window. */}
      {server ? <CallScreen open={sheets.shows("call")} onDismiss={() => sheets.gone("call")} /> : null}
      {server && (Platform.OS === "ios" || (!locked && !covered)) ? <CallBar hidden={locked || covered} /> : null}
      {/* Android outside the stores: the update downloading in the app. */}
      {Platform.OS === "android" ? <UpdateProgress hidden={locked || covered} /> : null}
      {locked ? <Lock /> : null}
      {cover}
      {server && Platform.OS === "android" ? <CallPip /> : null}
    </SheetCover.Provider>
  );
}
