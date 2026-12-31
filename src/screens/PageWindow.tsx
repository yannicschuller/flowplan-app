// A further window on the iPad (Split View, Slide Over, Stage Manager, "Open
// in new window") or an Android tablet, foldable or Chromebook (split screen,
// a desktop window; flowplan#1469): a page of the active profile's instance, without what
// belongs to the main window (windows.ts) – setup, app settings, push,
// widgets, the timer. It follows the profile and the app lock of the main
// window; files, haptic taps and changes for the widgets work as there. Its
// profile switcher opens here, in the window that asked (#354); the switch
// itself happens in the main window (windows.ts mainRequests).
import { useEffect, useRef, useState } from "react";
import { AppState, type AppStateStatus, Linking, View } from "react-native";
import * as SplashScreen from "expo-splash-screen";
import type { PageMessage } from "../bridge-script";
import { pathOn } from "../ipad";
import { haptic, saveFile } from "../native/actions";
import { refresh } from "../native/sync";
import { linkedProfile } from "../open-links";
import { afterLoad, pathFor, pendingFor } from "../pending-path";
import { mayOpenSwitcher, SWITCHER_LINK } from "../profile-picker";
import { activeProfile, type ProfileState } from "../profiles";
import { store } from "../store";
import { SheetCover, usePalette } from "../ui";
import { mainRequests, useSharedState, type MainRequest } from "../windows";
import { appLock, BehindLock, Cover, Lock, useLocked } from "./Lock";
import { ProfileSwitcher } from "./ProfileSwitcher";
import { Shell, type ShellHandle } from "./Shell";

export function PageWindow({ url }: { url: string | null }) {
  const palette = usePalette();
  const [profiles] = useSharedState<ProfileState>("profiles", () => store.profiles());
  const locked = useLocked();
  const profile = activeProfile(profiles);
  const server = profile?.server ?? null;
  const shell = useRef<ShellHandle>(null);
  // The page this window opens with: loaded at once – a change of the
  // address right after loading the start page got lost when the page had not
  // started yet (flowplan#1469) – and asked for again once the instance has
  // loaded (after a sign-in or from the offline copy).
  const [start] = useState(() => pathOn(url, server));
  const pendingPath = useRef(pendingFor(profile?.id ?? null, start));
  const [appState, setAppState] = useState<AppStateStatus>((AppState.currentState as AppStateStatus | null) || "active");
  useEffect(() => {
    // expo-splash-screen covers every new window until it is told.
    void SplashScreen.hideAsync().catch(() => {});
    // The lock hears it from every window (twice does nothing more): the main
    // one may be closed.
    const follow = (state: AppStateStatus) => {
      appLock.change(state);
      setAppState(state);
    };
    const subscription = AppState.addEventListener("change", follow);
    // Changed since the first render: no event any more.
    follow((AppState.currentState as AppStateStatus | null) || "active");
    return () => subscription.remove();
  }, []);
  const covered = store.appLock() && appState !== "active";
  const cover = covered ? <Cover /> : null;
  useEffect(() => {
    if (locked) shell.current?.blur();
  }, [locked]);
  // The profile switcher of this window (profile-picker.ts): the page's
  // "Instanz wechseln …", its link to the switcher and ⇧⌘P in this window.
  const [switcher, setSwitcher] = useState(false);
  const switcherClosedAt = useRef(0);
  const openSwitcher = (from: "page" | "app" | "keyboard") => {
    const front = !locked && !covered;
    if (!mayOpenSwitcher({ open: switcher, front, closedAt: switcherClosedAt.current, now: Date.now(), fromPage: from === "page" })) return;
    if (!front) return;
    setSwitcher(true);
  };
  const closeSwitcher = (request?: MainRequest) => {
    switcherClosedAt.current = Date.now();
    setSwitcher(false);
    if (request) mainRequests.send(request);
  };

  const onMessage = (message: PageMessage) => {
    if (message.type === "saveFile") void saveFile(message.name, message.base64, message.mime);
    else if (message.type === "haptic") haptic(message.kind);
    else if (message.type === "refresh" && store.deviceToken()) void refresh();
    // The profiles are the main window's (like flowplan:// links).
    else if (message.type === "openProfiles") void Linking.openURL("flowplan://change-server").catch(() => {});
    // Quick capture: the capture sheet is the main window's (flowplan#1042).
    else if (message.type === "quickCapture") void Linking.openURL("flowplan://capture?mode=note").catch(() => {});
  };

  if (!server || !profile) return <View style={{ flex: 1, backgroundColor: palette.background }} />;
  return (
    <SheetCover.Provider value={cover}>
      <BehindLock hidden={locked || covered}>
        <Shell
          ref={shell}
          server={server}
          start={start}
          entry={(id) => pathFor(pendingPath.current, id)}
          profile={profile.id}
          onMessage={onMessage}
          // flowplan:// links of the page go through the system to the main
          // window; its link to the switcher opens this window's.
          onAppLink={(link) => (link === SWITCHER_LINK ? openSwitcher("page") : void Linking.openURL(link).catch(() => {}))}
          // A page of another profile opens in this window; the switch to that
          // profile is the main window's.
          onProfileLink={(url) => {
            const target = linkedProfile(url, profiles);
            if (!target) return false;
            pendingPath.current = pendingFor(target.profileId, target.path);
            if (mainRequests.send({ type: "switchProfile", id: target.profileId })) return true;
            pendingPath.current = null;
            return false;
          }}
          // The profile switcher opens here (the page's openProfileSwitcher,
          // ⇧⌘P, the offline screen's "Switch profile").
          onProfileSwitcher={(from) => openSwitcher(from)}
          onPageLoaded={(page) => {
            const next = afterLoad(pendingPath.current, page, server);
            pendingPath.current = next.pending;
            if (next.open) shell.current?.navigate(next.open);
          }}
          active={!locked && !covered && !switcher}
        />
      </BehindLock>
      <ProfileSwitcher
        visible={switcher && !locked}
        profiles={profiles}
        onSwitch={(id) => closeSwitcher(id === profiles.active ? undefined : { type: "switchProfile", id })}
        // Confirmed in the sheet, which stays open (the list follows).
        onRemove={(id) => mainRequests.send({ type: "removeProfile", id })}
        onAdd={() => closeSwitcher({ type: "addProfile" })}
        onManage={() => closeSwitcher({ type: "manageProfiles" })}
        onClose={() => closeSwitcher()}
        onDismiss={() => {}}
      />
      {locked ? <Lock /> : null}
      {cover}
    </SheetCover.Provider>
  );
}
