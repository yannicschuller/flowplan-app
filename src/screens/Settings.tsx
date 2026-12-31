// The app's own settings: a short start page with the profiles (switch,
// rename, add), a row for each area with its state – notifications, device
// calendars, widgets and watch, offline copy, updates and rating (iOS),
// "Advanced" –, the app lock's switch, and leaving the active profile's
// instance (flowplan#1756). A row opens its page in the same sheet
// (SettingsPages.tsx, DeviceCalendars.tsx); which rows there are and what
// they show is in ../settings-pages.ts. Opened from the quick actions, the
// offline page or Flowplan's settings (window.FlowplanApp), always on the
// start page.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, Alert, AppState, Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, type HostInstance } from "react-native";
import * as Application from "expo-application";
import * as LocalAuthentication from "expo-local-authentication";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { locale, t } from "../i18n";
import { activeProfile, type ProfileColor, type ProfileState } from "../profiles";
import { shortServer } from "../server";
import { store } from "../store";
import { Button, SheetBody, styles, usePalette } from "../ui";
import { askForPush, pushPermission, type PushState } from "../native/notifications";
import { ProfileList } from "./Profiles";
import { infoOfMarker, type CopyInfo } from "../offline-offer";
import { offlineCopy } from "../offline/native";
import { modalAnimation } from "../motion";
import { useMotion } from "../native/motion";
import { closeRequest, settingsRows, type SettingsPage, type SettingsRow } from "../settings-pages";
import { onWatchState, profileWatchStatus, watchConnected, watchSupported } from "../native/watch";
import { DeviceCalendarsSection } from "./DeviceCalendars";
import { AdvancedPage, NotificationsPage, OfflinePage, UpdatesPage, WidgetsPage } from "./SettingsPages";
import { BackIcon, Card, Foot, Heading, PageRow, partStyles, RowIcon, SwitchRow } from "./SettingsParts";
import { ErrorBoundary } from "../error-boundary";
import { ErrorScreen } from "./ErrorScreen";

type SettingsProps = {
  // Open, and on the screen: not behind the app lock or a call.
  open: boolean;
  visible: boolean;
  profiles: ProfileState;
  signedIn: boolean;
  pushAvailable: boolean;
  onClose: () => void;
  onDismiss: () => void;
  onSwitch: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onColor: (id: string, color: ProfileColor | null) => void;
  onAddProfile: () => void;
  onForget: () => void;
  onPushChanged: () => void;
  onLockChanged: () => void;
  // The active profile's custom headers were saved.
  onHeadersChanged: () => void;
  // Android: what the page last reported of its copy (null: not known).
  offlineInfo: CopyInfo | null;
  // The page reports again (Android), and Flowplan's Settings → Offline & devices.
  onAskOffline: () => void;
  onOpenOffline: () => void;
};

// null: the start page.
type PageProps = { page: SettingsPage | null; onPage: (page: SettingsPage | null) => void };

// The sheet itself, around its content: a content that throws while
// rendering (flowplan#1241) shows the error and "Close" in the sheet
// instead of closing the app (error-boundary.ts). The Modal renders its
// content only while visible, so the next opening tries again.
export function Settings(props: SettingsProps) {
  const p = usePalette();
  const motion = useMotion();
  const [page, setPage] = useState<SettingsPage | null>(null);
  // Every opening starts on the start page (set while rendering: the last
  // page never flashes up).
  const [wasOpen, setWasOpen] = useState(props.open);
  if (wasOpen !== props.open) {
    setWasOpen(props.open);
    if (props.open) setPage(null);
  }
  const requestClose = () => {
    if (closeRequest(Platform.OS, page) === "start") setPage(null);
    else props.onClose();
  };
  return (
    <Modal visible={props.visible} animationType={modalAnimation(motion)} presentationStyle="pageSheet" onRequestClose={requestClose} onDismiss={props.onDismiss}>
      <ErrorBoundary
        name="settings"
        fallback={(message) => (
          <SheetBody style={{ backgroundColor: p.background }}>
            <ErrorScreen message={message} action={t("close")} onAction={props.onClose} />
          </SheetBody>
        )}
      >
        <SettingsContent {...props} page={page} onPage={setPage} />
      </ErrorBoundary>
    </Modal>
  );
}

function SettingsContent({
  visible,
  profiles,
  signedIn,
  pushAvailable,
  onClose,
  onSwitch,
  onRename,
  onColor,
  onAddProfile,
  onForget,
  onPushChanged,
  onLockChanged,
  onHeadersChanged,
  offlineInfo,
  onAskOffline,
  onOpenOffline,
  page,
  onPage,
}: SettingsProps & PageProps) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const current = activeProfile(profiles);
  // null: not read yet.
  const [push, setPush] = useState<PushState | null>(null);
  const [lock, setLock] = useState(store.appLock());
  const [lockAvailable, setLockAvailable] = useState(true);
  const [watch, setWatch] = useState(() => watchConnected(profiles));
  // iOS: the copy the app keeps for the active profile (src/offline/store.ts);
  // undefined while it is read, null where the app keeps none.
  const [iosCopy, setIosCopy] = useState<CopyInfo | null | undefined>(undefined);
  const copy = Platform.OS === "ios" ? iosCopy : offlineInfo;

  // What the start page's rows show: read when the settings open, when they
  // go back to it, and when the app comes back from the system's settings.
  const currentId = current?.id ?? "";
  const load = useCallback(async () => {
    if (Platform.OS === "ios") {
      const kept = currentId ? offlineCopy(currentId) : null;
      const state = kept ? await kept.state().catch(() => null) : null;
      setIosCopy(state ? infoOfMarker(state.marker, state.bytes) : null);
    } else onAskOffline();
    setPush(await pushPermission());
    setLock(store.appLock());
    try {
      setLockAvailable((await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE);
    } catch {
      setLockAvailable(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId]);
  const onStart = page === null;
  useEffect(() => {
    if (!visible) return;
    if (onStart) void load();
    const subscription = AppState.addEventListener("change", (state) => state === "active" && void load());
    return () => subscription.remove();
  }, [visible, onStart, load]);

  // "Watch connected": what the phone knows at once, then what the instances
  // say of the entries (one may be revoked there).
  useEffect(() => {
    if (!visible || !onStart || !watchSupported()) return;
    let stopped = false;
    const read = async () => {
      setWatch(watchConnected(profiles));
      const states = await Promise.all(profiles.profiles.filter((profile) => store.deviceTokenOf(profile.id)).map((profile) => profileWatchStatus(profile.id).catch(() => "none" as const)));
      if (!stopped) setWatch(states.includes("paired"));
    };
    void read();
    const subscription = onWatchState(() => void read());
    return () => {
      stopped = true;
      subscription.remove();
    };
  }, [visible, onStart, profiles]);

  const { main, more } = settingsRows(
    {
      platform: Platform.OS,
      signedIn,
      hasProfile: !!current,
      pushAvailable,
      pushGranted: push && push === "granted",
      calendars: current ? Object.keys(store.deviceCalendars(current.id).calendars).length : 0,
      watchSupported: watchSupported(),
      watchConnected: watch,
      copy,
    },
    Date.now(),
    locale(),
  );
  // A page whose row is gone (signed out meanwhile): the start page.
  const open = [...main, ...more].find((row) => row.page === page) ?? null;
  const gone = page !== null && !open;
  useEffect(() => {
    if (gone) onPage(null);
  }, [gone, onPage]);

  // Screen readers follow: to the page's title, and back to the row it was
  // opened from. The start page comes back where it was scrolled to.
  const title = useRef<HostInstance>(null);
  const rowRefs = useRef<Partial<Record<SettingsPage, HostInstance | null>>>({});
  const before = useRef<SettingsPage | null>(null);
  const scrolled = useRef(0);
  const shown = open?.page ?? null;
  // The same object until the page changes: another one would scroll again.
  const offset = useMemo(() => ({ x: 0, y: shown ? 0 : scrolled.current }), [shown]);
  useEffect(() => {
    const from = before.current;
    before.current = shown;
    if (from === shown) return;
    const timer = setTimeout(() => {
      const target = (!shown && from && rowRefs.current[from]) || title.current;
      if (target) AccessibilityInfo.sendAccessibilityEvent(target, "focus");
    }, 100);
    return () => clearTimeout(timer);
  }, [shown]);

  async function toggleLock(on: boolean) {
    // Switching it on or off is confirmed like unlocking.
    const result = await LocalAuthentication.authenticateAsync({ promptMessage: t("unlockPrompt") }).catch(() => ({ success: false }));
    if (!result.success) return;
    store.setAppLock(on);
    setLock(on);
    onLockChanged();
  }

  async function allowPush() {
    const status = push === "undetermined" ? await askForPush() : push;
    if (status === "granted") onPushChanged();
    // Refused just now: Android would ask again, so no way round it.
    else if (status === "denied") await Linking.openSettings();
    setPush(await pushPermission());
  }

  const pageRow = (row: SettingsRow) => (
    <PageRow
      key={row.page}
      ref={(view) => {
        rowRefs.current[row.page] = view;
      }}
      icon={<RowIcon name={row.page} />}
      title={t(row.title)}
      value={row.value}
      onPress={() => onPage(row.page)}
    />
  );

  const start = (
    <>
      <Heading>{t("profiles")}</Heading>
      <ProfileList profiles={profiles.profiles} active={profiles.active} onSwitch={onSwitch} onRename={onRename} onColor={onColor} onAdd={onAddProfile} />
      <Foot>{t("profilesText")}</Foot>
      <Card inset={50} style={partStyles.gap}>
        {main.map(pageRow)}
      </Card>
      <Card inset={50} style={partStyles.gap}>
        <SwitchRow
          icon={<RowIcon name="lock" />}
          title={t("appLock")}
          text={lockAvailable ? t("appLockText", { method: t(Platform.OS === "android" ? "biometricsAndroid" : "biometrics") }) : t("appLockUnavailable")}
          value={lock}
          disabled={!lockAvailable}
          onChange={(on) => void toggleLock(on)}
        />
        {more.map(pageRow)}
      </Card>
      <Button
        title={t("forget")}
        kind="danger"
        style={{ marginTop: 16, backgroundColor: p.card, borderRadius: 14 }}
        onPress={() =>
          Alert.alert(t("forget"), t("forgetConfirm", { server: shortServer(current?.server ?? ""), name: current?.name ?? "" }), [
            { text: t("cancel"), style: "cancel" },
            { text: t("forget"), style: "destructive", onPress: onForget },
          ])
        }
      />
      <Text style={[styles.small, { color: p.muted, textAlign: "center", marginTop: 12 }]}>
        {t("version", { version: `${Application.nativeApplicationVersion ?? ""} (${Application.nativeBuildVersion ?? ""})` })}
      </Text>
    </>
  );

  const pageContent = (name: SettingsPage) => {
    switch (name) {
      case "notifications":
        return <NotificationsPage signedIn={signedIn} pushAvailable={pushAvailable} push={push} onAllow={() => void allowPush()} onChanged={onPushChanged} />;
      case "calendars":
        // The phone's calendars into a workspace, read only (src/native/device-calendars.ts).
        return current ? <DeviceCalendarsSection key={current.id} profileId={current.id} visible={visible} /> : null;
      case "widgets":
        return <WidgetsPage profiles={profiles} signedIn={signedIn} visible={visible} />;
      case "offline":
        return <OfflinePage copy={copy} signedIn={signedIn} onOpen={onOpenOffline} />;
      case "updates":
        return <UpdatesPage />;
      case "advanced":
        return current ? <AdvancedPage key={current.id} profile={current} onHeadersChanged={onHeadersChanged} /> : null;
    }
  };

  const back = () => onPage(null);
  const android = Platform.OS === "android";
  const barTitle = (
    <Text ref={title} accessibilityRole="header" style={[settingsStyles.barTitle, { color: p.text }, open && !android ? { textAlign: "center" } : null]}>
      {open ? t(open.title) : t("settingsTitle")}
    </Text>
  );
  return (
    <>
      {/* The sides clear of the camera and the side status bar (landscape,
          the closed iPhone Duo); the list runs under the home indicator. */}
      <SheetBody style={{ backgroundColor: p.background }} edges={["left", "right"]}>
        <View style={{ flex: 1 }} onAccessibilityEscape={open ? back : onClose}>
          <View style={[settingsStyles.bar, { paddingTop: Platform.OS === "android" ? insets.top + 4 : 7, borderColor: p.line }]}>
            {open ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("settingsBack")}
                onPress={back}
                style={({ pressed }) => [settingsStyles.barButton, android ? { marginRight: 12 } : settingsStyles.side, { marginLeft: -8, opacity: pressed ? 0.6 : 1 }]}
              >
                <BackIcon android={android} />
                {android ? null : <Text style={{ fontSize: 17, color: p.brand, flexShrink: 1 }}>{t("settingsBack")}</Text>}
              </Pressable>
            ) : null}
            <View style={open && !android ? { flexShrink: 1 } : { flex: 1 }}>{barTitle}</View>
            <Pressable
              accessibilityRole="button"
              onPress={onClose}
              style={({ pressed }) => [settingsStyles.barButton, open && !android ? settingsStyles.side : null, { justifyContent: "flex-end", opacity: pressed ? 0.6 : 1 }]}
            >
              <Text style={[settingsStyles.done, { color: p.brand }]}>{t("done")}</Text>
            </Pressable>
          </View>
          <ScrollView
            key={shown ?? "start"}
            contentOffset={offset}
            scrollEventThrottle={64}
            onScroll={(event) => {
              if (!shown) scrolled.current = event.nativeEvent.contentOffset.y;
            }}
            contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: insets.bottom + 24, maxWidth: 640, width: "100%", alignSelf: "center" }}
          >
            {/* A page that throws leaves the others usable. */}
            {shown ? (
              <ErrorBoundary name={`settings ${shown}`} fallback={(message) => <ErrorScreen message={message} action={t("settingsBack")} onAction={back} />}>
                {pageContent(shown)}
              </ErrorBoundary>
            ) : (
              start
            )}
          </ScrollView>
        </View>
      </SheetBody>
    </>
  );
}

const settingsStyles = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingBottom: 5, borderBottomWidth: StyleSheet.hairlineWidth },
  barTitle: { fontSize: 17, fontWeight: "700" },
  barButton: { flexDirection: "row", alignItems: "center", minHeight: 48, minWidth: 48 },
  // Both sides as wide as each other: the title in the middle (iOS).
  side: { flex: 1 },
  done: { fontSize: 17, fontWeight: "600", padding: 4 },
});
