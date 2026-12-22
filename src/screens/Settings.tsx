// The app's own settings: the profiles (switch, rename, add), notifications,
// the app lock, the active profile's offline copy on this device (#203: iOS
// from the copy the app keeps, Android from what the page reported; the
// way to Flowplan's Settings → Offline & devices), what the widgets and the
// timer do, the device calendars synced into a workspace, the Apple Watch
// connected per profile (iOS, flowplan#1471), the App Store
// update check (iOS), the active profile's custom
// HTTP headers ("Advanced", flowplan#860), the push service and calls
// (Android, flowplan#955), and leaving the active profile's
// instance. Opened from the quick actions, the offline page or
// Flowplan's settings (window.FlowplanApp).
import { useCallback, useEffect, useState } from "react";
import { Alert, Linking, Modal, Platform, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import * as Application from "expo-application";
import * as LocalAuthentication from "expo-local-authentication";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { locale, t } from "../i18n";
import { formatWhen } from "../admin";
import { activeProfile, type ProfileColor, type ProfileState } from "../profiles";
import { checkServer, fetchRequest, ServerError, shortServer } from "../server";
import { checkHeaders, headerNames, type HeaderProblem } from "../custom-headers";
import { emptyRow, headerRows, HeadersEditor, type HeaderRow } from "./Headers";
import { store } from "../store";
import { openWriteReview } from "../ios-review";
import { Button, SheetBody, styles, usePalette } from "../ui";
import { askForPush, pushPermission, type PushState } from "../native/notifications";
import { ProfileList } from "./Profiles";
import { CertificatePin } from "./CertificatePin";
import { activityChoices, setActivityChoices } from "../native/activities";
import { addWidget, lastWidgetActionError } from "../native/suite";
import { kindTitle } from "../widgets/present";
import { OFFERED_KINDS } from "../widgets/suite";
import type { ActionError } from "../widgets/actions";
import { canAddTile, requestAddTile } from "../../modules/flowplan-android/src";
import { copyLine, infoOfMarker, type CopyInfo } from "../offline-offer";
import { offlineCopy } from "../offline/native";
import { modalAnimation } from "../motion";
import { useMotion } from "../native/motion";
import { CallsSection, PushServiceSection } from "./CallSettings";
import { DeviceCalendarsSection } from "./DeviceCalendars";
import { WatchSection } from "./WatchSettings";
import { watchSupported } from "../native/watch";
import { WearSection } from "./WearSettings";
import { ErrorBoundary } from "../error-boundary";
import { ErrorScreen } from "./ErrorScreen";

type SettingsProps = {
  visible: boolean;
  profiles: ProfileState;
  signedIn: boolean;
  pushAvailable: boolean;
  onClose: () => void;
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

// The sheet itself, around its content: a content that throws while
// rendering (flowplan#1241) shows the error and "Close" in the sheet
// instead of closing the app (error-boundary.ts). The Modal renders its
// content only while visible, so the next opening tries again.
export function Settings(props: SettingsProps) {
  const p = usePalette();
  const motion = useMotion();
  return (
    <Modal visible={props.visible} animationType={modalAnimation(motion)} presentationStyle="pageSheet" onRequestClose={props.onClose}>
      <ErrorBoundary
        name="settings"
        fallback={(message) => (
          <SheetBody style={{ backgroundColor: p.background }}>
            <ErrorScreen message={message} action={t("close")} onAction={props.onClose} />
          </SheetBody>
        )}
      >
        <SettingsContent {...props} />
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
}: SettingsProps) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const current = activeProfile(profiles);
  const [push, setPush] = useState<PushState>("undetermined");
  const [lock, setLock] = useState(store.appLock());
  const [storeUpdates, setStoreUpdates] = useState(store.storeUpdates());
  const [lockAvailable, setLockAvailable] = useState(true);
  const [choices, setChoices] = useState(activityChoices);
  // What a widget's button last failed to do (status 0: not reached).
  const [widgetError, setWidgetError] = useState<ActionError | null>(null);
  // iOS: the copy the app keeps for the active profile (src/offline/store.ts);
  // undefined while it is read, null where the app keeps none.
  const [iosCopy, setIosCopy] = useState<CopyInfo | null | undefined>(undefined);
  // "Advanced": the active profile's custom headers (flowplan#860). The
  // saved values are shown only in the editor's hidden fields.
  const [headerEditor, setHeaderEditor] = useState(false);
  const [rows, setRows] = useState<HeaderRow[]>([]);
  const [problems, setProblems] = useState<(HeaderProblem | null)[]>([]);
  const [headersNote, setHeadersNote] = useState("");
  const [headersBusy, setHeadersBusy] = useState(false);

  const currentId = current?.id ?? "";
  const load = useCallback(async () => {
    setWidgetError(lastWidgetActionError());
    if (Platform.OS === "ios") {
      const copy = currentId ? offlineCopy(currentId) : null;
      const state = copy ? await copy.state().catch(() => null) : null;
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
  useEffect(() => {
    if (visible) void load();
  }, [visible, load]);
  useEffect(() => {
    setHeaderEditor(false);
    setHeadersNote("");
  }, [visible, currentId]);

  // Saved at once (the window loads again with them), then the instance is
  // asked with them: does it answer, or still a proxy's sign-in?
  async function saveHeaders() {
    if (!current) return;
    const checked = checkHeaders(rows);
    setProblems(checked.problems);
    if (checked.problems.some(Boolean)) return;
    store.setCustomHeaders(current.id, checked.headers);
    setHeaderEditor(false);
    onHeadersChanged();
    setHeadersBusy(true);
    setHeadersNote("");
    try {
      await checkServer(current.server, fetchRequest, Object.fromEntries(checked.headers.map((header) => [header.name, header.value])));
      setHeadersNote(t("customHeadersSaved"));
    } catch (e) {
      const code = e instanceof ServerError ? e.code : "unreachable";
      setHeadersNote(t("customHeadersSavedFailed", { message: t(code, { server: shortServer(current.server), detail: e instanceof ServerError ? shortServer(e.detail) : "" }) }));
    } finally {
      setHeadersBusy(false);
    }
  }
  const savedHeaders = current ? store.customHeaders(current.id) : [];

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
    else await Linking.openSettings();
    setPush(await pushPermission());
  }

  const section = [settingsStyles.section, { backgroundColor: p.card, borderColor: p.line }];
  const heading = [settingsStyles.heading, { color: p.muted }];
  const pushText = !signedIn
    ? t("notificationsSignIn")
    : !pushAvailable
      ? t("notificationsUnavailable")
      : push === "granted"
        ? t("notificationsOn")
        : t("notificationsOff");

  return (
    <>
      {/* The sides clear of the camera and the side status bar (landscape,
          the closed iPhone Duo); the list runs under the home indicator. */}
      <SheetBody style={{ backgroundColor: p.background }} edges={["left", "right"]}>
        <View style={[settingsStyles.bar, { paddingTop: Platform.OS === "android" ? insets.top + 8 : 14, borderColor: p.line }]}>
          <Text accessibilityRole="header" style={[settingsStyles.barTitle, { color: p.text }]}>
            {t("settingsTitle")}
          </Text>
          <Text accessibilityRole="button" onPress={onClose} style={[settingsStyles.done, { color: p.brand }]}>
            {t("done")}
          </Text>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24, maxWidth: 640, width: "100%", alignSelf: "center" }}>
          <Text style={heading}>{t("profiles")}</Text>
          <ProfileList profiles={profiles.profiles} active={profiles.active} onSwitch={onSwitch} onRename={onRename} onColor={onColor} />
          <Text style={[styles.small, { color: p.muted, marginTop: 8, marginHorizontal: 4 }]}>{t("profilesText")}</Text>
          <Button title={t("addProfile")} kind="secondary" onPress={onAddProfile} style={{ marginTop: 12 }} />
          {/* The active profile's pinned certificate, if any (certs/pins.ts). */}
          <CertificatePin server={current?.server} />

          <Text style={heading}>{t("notifications")}</Text>
          <View style={section}>
            <Text style={[styles.text, { color: p.text }]}>{pushText}</Text>
            {signedIn && pushAvailable && push !== "granted" ? (
              <Button title={push === "undetermined" ? t("allowNotifications") : t("systemSettings")} onPress={allowPush} style={{ marginTop: 12 }} />
            ) : null}
          </View>
          {/* Android: FCM or UnifiedPush (flowplan#955); incoming calls full screen. */}
          {signedIn ? <PushServiceSection onChanged={onPushChanged} /> : null}
          <CallsSection />

          <Text style={heading}>{t("offlineCopyTitle")}</Text>
          <View style={section}>
            <Text style={[styles.text, { color: p.text }]}>
              {Platform.OS === "ios" ? (iosCopy === undefined ? " " : copyLine(iosCopy, Date.now(), locale())) : copyLine(offlineInfo, Date.now(), locale())}
            </Text>
            {signedIn ? <Button title={t("offlineCopyOpen")} kind="secondary" onPress={onOpenOffline} style={{ marginTop: 12 }} /> : null}
          </View>

          {/* The phone's calendars into a workspace, read only (src/native/device-calendars.ts). */}
          {signedIn && current ? (
            <>
              <Text style={heading}>{t("deviceCalendars")}</Text>
              <DeviceCalendarsSection key={current.id} profileId={current.id} visible={visible} />
            </>
          ) : null}

          {/* The Apple Watch app, per profile (src/native/watch.ts, flowplan#1471). */}
          {signedIn && watchSupported() ? (
            <>
              <Text style={heading}>{t("watchTitle")}</Text>
              <WatchSection profiles={profiles} visible={visible} />
            </>
          ) : null}

          <Text style={heading}>{t("appLock")}</Text>
          <View style={[section, settingsStyles.switchRow]}>
            <Text style={[styles.text, { color: lockAvailable ? p.text : p.muted, flex: 1, marginRight: 12 }]}>
              {lockAvailable ? t("appLockText", { method: t("biometrics") }) : t("appLockUnavailable")}
            </Text>
            <Switch value={lock} disabled={!lockAvailable} onValueChange={toggleLock} trackColor={{ true: p.brand }} accessibilityLabel={t("appLock")} />
          </View>

          <Text style={heading}>{t("widgetsTitle")}</Text>
          <View style={section}>
            <Text style={[styles.text, { color: p.text }]}>{t("widgetsText")}</Text>
            <Text style={[styles.small, { color: p.muted, marginTop: 8 }]}>
              {Platform.OS === "ios" ? t("liveActivityText") : t("timerNotificationText")}
            </Text>
            {widgetError ? (
              <Text style={[styles.small, { color: p.muted, marginTop: 8 }]} selectable>
                {t("widgetLastError", {
                  action: widgetError.action,
                  status: widgetError.status || "–",
                  message: widgetError.message,
                  when: formatWhen(widgetError.at, Date.now(), locale()),
                })}
              </Text>
            ) : null}
            {Platform.OS === "android" ? (
              <>
                <Text style={[styles.small, { color: p.muted, marginTop: 12 }]}>{t("widgetsAddText")}</Text>
                <View style={settingsStyles.chips}>
                  {OFFERED_KINDS.map((kind) => (
                    <Text
                      key={kind}
                      accessibilityRole="button"
                      accessibilityLabel={`${t("widgetsAdd")}: ${kindTitle(kind, locale())}`}
                      onPress={() =>
                        void addWidget(kind).then((asked) => {
                          if (!asked) Alert.alert(t("widgetsAdd"), t("widgetsAddUnsupported"));
                        })
                      }
                      style={[settingsStyles.chip, { color: p.brand, borderColor: p.line }]}
                    >
                      {`+ ${kindTitle(kind, locale())}`}
                    </Text>
                  ))}
                </View>
              </>
            ) : null}
            {canAddTile() ? (
              <>
                <Text style={[styles.small, { color: p.muted, marginTop: 8 }]}>{t("tileText")}</Text>
                <Button title={t("tileAdd")} kind="secondary" onPress={() => requestAddTile(t("quickCaptureTitle"))} style={{ marginTop: 10 }} />
              </>
            ) : null}
          </View>

          <Text style={heading}>{Platform.OS === "ios" ? t("liveActivitiesTitle") : t("ongoingTitle")}</Text>
          <View style={section}>
            {(["meeting", "jobs", "incident"] as const).map((kind, index) => (
              <View key={kind} style={{ flexDirection: "row", alignItems: "center", marginTop: index ? 12 : 0 }}>
                <Text style={[styles.text, { color: p.text, flex: 1 }]}>
                  {t(({ meeting: "activityMeeting", jobs: "activityJobs", incident: "activityIncident" } as const)[kind])}
                </Text>
                <Switch
                  value={choices[kind]}
                  onValueChange={(on) => {
                    const next = { ...choices, [kind]: on };
                    setChoices(next);
                    setActivityChoices(next);
                  }}
                  trackColor={{ true: p.brand }}
                  accessibilityLabel={t(({ meeting: "activityMeeting", jobs: "activityJobs", incident: "activityIncident" } as const)[kind])}
                />
              </View>
            ))}
            <Text style={[styles.small, { color: p.muted, marginTop: 12 }]}>{t("activitiesText")}</Text>
          </View>

          {/* A Wear OS watch and Health Connect (flowplan#1471, src/screens/WearSettings.tsx). */}
          {Platform.OS === "android" ? (
            <>
              <Text style={heading}>{t("watchHealthTitle")}</Text>
              <WearSection />
            </>
          ) : null}

          {current ? (
            <>
              <Text style={heading}>{t("advanced")}</Text>
              <View style={section}>
                <Text style={[styles.text, { color: p.text, fontWeight: "600" }]}>{t("customHeadersFor", { name: current.name })}</Text>
                <Text style={[styles.small, { color: p.muted, marginTop: 6 }]}>{t("customHeadersText")}</Text>
                {headerEditor ? (
                  <>
                    <HeadersEditor
                      rows={rows}
                      problems={problems}
                      onChange={(next) => {
                        setRows(next);
                        setProblems([]);
                      }}
                    />
                    <Text style={[styles.small, { color: p.muted, marginTop: 10 }]}>{t("customHeadersSignIn")}</Text>
                    <View style={styles.row}>
                      <Button title={t("save")} onPress={() => void saveHeaders()} style={{ flexGrow: 1 }} />
                      <Button title={t("cancel")} kind="secondary" onPress={() => setHeaderEditor(false)} style={{ flexGrow: 1 }} />
                    </View>
                  </>
                ) : (
                  <>
                    <Text style={[styles.small, { color: p.text, marginTop: 10 }]}>
                      {savedHeaders.length ? t("customHeadersSet", { names: headerNames(savedHeaders) }) : t("customHeadersNone")}
                    </Text>
                    {headersNote ? (
                      <Text accessibilityLiveRegion="polite" style={[styles.small, { color: p.muted, marginTop: 6 }]}>
                        {headersNote}
                      </Text>
                    ) : null}
                    <Button
                      title={t("customHeadersEdit")}
                      kind="secondary"
                      busy={headersBusy}
                      onPress={() => {
                        setRows(savedHeaders.length ? headerRows(savedHeaders) : [emptyRow()]);
                        setProblems([]);
                        setHeadersNote("");
                        setHeaderEditor(true);
                      }}
                      style={{ marginTop: 12 }}
                    />
                  </>
                )}
              </View>
            </>
          ) : null}

          {Platform.OS === "ios" ? (
            <>
              <Text style={heading}>{t("appStoreUpdates")}</Text>
              <View style={[section, settingsStyles.switchRow]}>
                <Text style={[styles.text, { color: p.text, flex: 1, marginRight: 12 }]}>{t("appStoreUpdatesText")}</Text>
                <Switch
                  value={storeUpdates}
                  onValueChange={(on) => {
                    store.setStoreUpdates(on);
                    setStoreUpdates(on);
                  }}
                  trackColor={{ true: p.brand }}
                  accessibilityLabel={t("appStoreUpdates")}
                />
              </View>
              <Text style={heading}>{t("rateApp")}</Text>
              <View style={section}>
                <Text style={[styles.text, { color: p.text }]}>{t("rateAppText")}</Text>
                <Button title={t("rateAppWrite")} kind="secondary" onPress={openWriteReview} style={{ marginTop: 12 }} />
              </View>
            </>
          ) : null}

          <Button
            title={t("forget")}
            kind="danger"
            style={{ marginTop: 28 }}
            onPress={() =>
              Alert.alert(t("forget"), t("forgetConfirm", { server: shortServer(current?.server ?? ""), name: current?.name ?? "" }), [
                { text: t("cancel"), style: "cancel" },
                { text: t("forget"), style: "destructive", onPress: onForget },
              ])
            }
          />
          <Text style={[styles.small, { color: p.muted, textAlign: "center", marginTop: 18 }]}>
            {t("version", { version: `${Application.nativeApplicationVersion ?? ""} (${Application.nativeBuildVersion ?? ""})` })}
          </Text>
        </ScrollView>
      </SheetBody>
    </>
  );
}

const settingsStyles = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  barTitle: { fontSize: 17, fontWeight: "700" },
  done: { fontSize: 17, fontWeight: "600", padding: 4 },
  heading: { fontSize: 13, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.4, marginTop: 22, marginBottom: 8, marginLeft: 4 },
  section: { borderRadius: 14, padding: 16, borderWidth: StyleSheet.hairlineWidth },
  switchRow: { flexDirection: "row", alignItems: "center" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 },
  chip: { fontSize: 14, fontWeight: "600", paddingHorizontal: 12, paddingVertical: 10, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
});
