// What a window on the instance (screens/Shell.tsx) does on the iPad and
// iPhone Duo (modules/flowplan-ipad, decisions in ipad.ts):
//
// - the page's keyboard shortcuts as key commands of this window, listed in
//   the overlay that holding ⌘ shows, and run in this window's page – with
//   the app's own ⇧⌘P for its profile switcher (profile-picker.ts), also
//   on instances that list no shortcuts;
// - Handoff: the page this window shows, while it is in front of the lock
//   and the app settings;
// - "Open in new window" (FlowplanApp.openWindow, links with target=_blank
//   to the instance): a window of its own next to this one – where the
//   window can open one now (asked again whenever the window changes size:
//   iPhone Duo can on the inner display, not on the outer one); when UIKit
//   still opens none, the page opens in this window.
//
// On the iPhone the shortcuts and Handoff work the same (with a keyboard,
// from the iPhone to the Mac).
//
// Android tablets, foldables and ChromeOS (flowplan#1469,
// modules/flowplan-android/src/windows.ts, decisions in android/tablet.ts):
// "Open in new window" opens a window of its own beside this one (split
// screen, a desktop window) – where the window can now: split screen, a
// desktop window or a large screen; Android may still open none, then the
// page opens here. The page's shortcuts are listed in the overlay of
// Meta + / (the keys themselves reach the page in the web view, so nothing
// runs them here; no ⇧⌘P either). Back goes to the window with the focus
// (backFocus). No Handoff.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Linking, Platform } from "react-native";
import {
  addAndroidWindowFocusListener,
  androidWindowsAvailable,
  androidWindowsSupported,
  focusedAndroidWindow,
  openAndroidWindow,
  setAndroidKeyboardShortcuts,
} from "../modules/flowplan-android/src/windows";
import {
  addContinuePageListener,
  addKeyCommandListener,
  addWindowRefusedListener,
  consumeContinuedPage,
  openWindow,
  setKeyCommands,
  setWindowPage,
  supportsWindows,
  windowsAvailable,
  type KeyCommand,
} from "../modules/flowplan-ipad/src";
import { androidShortcuts, hasBackFocus } from "./android/tablet";
import { handoffPage, handoffTarget, keyCommandsFrom, shortcutScript } from "./ipad";
import { SWITCHER_ACTION, withSwitcherCommand } from "./profile-picker";
import type { ProfileState } from "./profiles";
import { originOf } from "./server";
import { useAppWindowContext, windows } from "./windows";

// Android: the window with the input focus (its scene, null: the main
// activity; undefined before any had it), kept from the first window on.
let androidFocus: string | null | undefined;
let androidFocusHeard = false;
function followAndroidFocus() {
  if (androidFocusHeard || Platform.OS !== "android") return;
  androidFocusHeard = true;
  androidFocus = focusedAndroidWindow();
  addAndroidWindowFocusListener((scene) => {
    androidFocus = scene;
  });
}

export function useWindowFeatures({
  run,
  server,
  active,
  size,
  refused,
  switcher,
}: {
  run: (script: string) => void;
  server: string;
  active: boolean;
  // The window's size: when it changes, whether it can open windows is asked again.
  size: { width: number; height: number };
  // An address UIKit opened no window for: this window shows it.
  refused: (url: string) => void;
  // ⇧⌘P: the app's profile switcher, under this title in the ⌘ overlay.
  switcher?: { title: string; open: () => void };
}) {
  const appWindow = useAppWindowContext();
  const android = Platform.OS === "android";
  const multiple = useMemo(() => (android ? androidWindowsSupported() : supportsWindows()), [android]);
  const [available, setAvailable] = useState(false);
  const onRefused = useRef(refused);
  onRefused.current = refused;
  const onSwitcher = useRef(switcher);
  onSwitcher.current = switcher;
  const commands = useRef<KeyCommand[]>([]);
  const page = useRef<{ url: string; title: string } | null>(null);
  const state = useRef({ active, main: appWindow.main });
  state.current = { active, main: appWindow.main };

  const publishPage = useCallback(() => {
    const { active, main } = state.current;
    setWindowPage(appWindow.scene, active && page.current ? { ...page.current, restore: !main } : null);
  }, [appWindow.scene]);
  const publishCommands = useCallback(() => {
    if (android) return setAndroidKeyboardShortcuts(appWindow.scene, state.current.active ? androidShortcuts(commands.current) : []);
    const own = onSwitcher.current;
    const list = own ? withSwitcherCommand(commands.current, own.title) : commands.current;
    setKeyCommands(appWindow.scene, state.current.active ? list : []);
  }, [android, appWindow.scene]);

  useEffect(() => {
    publishPage();
    publishCommands();
  }, [active, appWindow.main, publishPage, publishCommands]);
  // Another instance: nothing of the previous one's page stays.
  useEffect(() => {
    page.current = null;
    commands.current = [];
    publishPage();
    publishCommands();
  }, [server, publishPage, publishCommands]);
  useEffect(
    () => () => {
      setWindowPage(appWindow.scene, null);
      setKeyCommands(appWindow.scene, []);
      if (android) setAndroidKeyboardShortcuts(appWindow.scene, []);
    },
    [android, appWindow.scene],
  );
  useEffect(followAndroidFocus, []);

  useEffect(() => {
    if (!multiple) return;
    let current = true;
    void (android ? Promise.resolve(androidWindowsAvailable()) : windowsAvailable(appWindow.scene)).then((next) => {
      if (current) setAvailable(next);
    });
    return () => {
      current = false;
    };
  }, [android, multiple, appWindow.scene, size.width, size.height]);
  useEffect(() => {
    if (!multiple || android) return;
    const subscription = addWindowRefusedListener((scene, url) => {
      const mine = appWindow.scene ? scene === appWindow.scene : state.current.main;
      if (mine && originOf(url) === server) onRefused.current(url);
    });
    return () => subscription.remove();
  }, [android, multiple, appWindow.scene, server]);

  // A key command pressed in this window (or, without window ids, in the
  // main window).
  useEffect(() => {
    const subscription = addKeyCommandListener((scene, action) => {
      const mine = appWindow.scene ? scene === appWindow.scene : state.current.main;
      if (!mine || !state.current.active) return;
      if (action === SWITCHER_ACTION) onSwitcher.current?.open();
      else run(shortcutScript(action));
    });
    return () => subscription.remove();
  }, [appWindow.scene, run]);

  return {
    // The app has windows (the bridge offers openWindow), and this window
    // can open one now (windowsScript tells the page).
    windows: multiple,
    windowsAvailable: multiple && available,
    main: appWindow.main,
    // The page shown now (onNavigationStateChange).
    page: (url: string, title: string | undefined) => {
      windows.setUrl(appWindow.id, url);
      const next = handoffPage(url, server, title);
      if (next?.url === page.current?.url && next?.title === page.current?.title) return;
      page.current = next;
      publishPage();
    },
    shortcuts: (list: unknown) => {
      commands.current = keyCommandsFrom(list);
      publishCommands();
    },
    // True when a new window opens for the address.
    openWindow: (url: string) => {
      if (!multiple || !available || originOf(url) !== server) return false;
      // Android answers later: no window opened, the page opens here.
      if (android)
        void openAndroidWindow(url).then((opened) => {
          if (!opened) onRefused.current(url);
        });
      else openWindow(url, appWindow.scene);
      return true;
    },
    // Android: whether back (button, gesture) belongs to this window.
    backFocus: () => !android || hasBackFocus(androidFocus, appWindow),
  };
}

// Handoff into the app (main window, App.tsx): pages from the Mac or
// another device – the one that started the app and those that follow.
// Pages of an instance without a profile open in the browser.
export function useHandoff(profiles: () => ProfileState, open: (target: { profileId: string; path: string }) => void) {
  const handler = useRef(open);
  handler.current = open;
  useEffect(() => {
    const take = (url: string) => {
      const target = handoffTarget(url, profiles());
      if (target) handler.current(target);
      else if (/^https:\/\//i.test(url)) void Linking.openURL(url).catch(() => {});
    };
    const waiting = consumeContinuedPage();
    if (waiting) take(waiting);
    const subscription = addContinuePageListener(take);
    return () => subscription.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
