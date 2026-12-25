// The pages of the app settings behind the start page's rows (Settings.tsx,
// flowplan#1756): notifications with the Live Activities, the widgets with
// the watch, the offline copy, the App Store's updates and rating (iOS), and
// "Advanced". The device calendars are in DeviceCalendars.tsx.
import { useState } from "react";
import { Alert, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { locale, t } from "../i18n";
import { formatWhen } from "../admin";
import type { Profile, ProfileState } from "../profiles";
import { checkServer, fetchRequest, ServerError, shortServer } from "../server";
import { checkHeaders, headerNames, type HeaderProblem } from "../custom-headers";
import { emptyRow, headerRows, HeadersEditor, type HeaderRow } from "./Headers";
import { store } from "../store";
import { openWriteReview } from "../ios-review";
import { Button, styles, usePalette } from "../ui";
import type { PushState } from "../native/notifications";
import { CertificatePin } from "./CertificatePin";
import { activityChoices, setActivityChoices } from "../native/activities";
import { addWidget, lastWidgetActionError } from "../native/suite";
import { kindTitle } from "../widgets/present";
import { OFFERED_KINDS } from "../widgets/suite";
import { canAddTile, requestAddTile } from "../../modules/flowplan-android/src";
import { copyLine, type CopyInfo } from "../offline-offer";
import { pushValue } from "../settings-pages";
import { CallsSection, PushServiceSection } from "./CallSettings";
import { WatchSection } from "./WatchSettings";
import { watchSupported } from "../native/watch";
import { WearSection } from "./WearSettings";
import { ActionRow, Card, Foot, Heading, partStyles, Row, SwitchRow } from "./SettingsParts";

export function NotificationsPage({
  signedIn,
  pushAvailable,
  push,
  onAllow,
  onChanged,
}: {
  signedIn: boolean;
  pushAvailable: boolean;
  // null: not read yet.
  push: PushState | null;
  onAllow: () => void;
  onChanged: () => void;
}) {
  const p = usePalette();
  const [choices, setChoices] = useState(activityChoices);
  const state = pushValue({ signedIn, pushAvailable, pushGranted: push && push === "granted" }, locale());
  const text = !signedIn
    ? t("notificationsSignIn")
    : !pushAvailable
      ? t("notificationsUnavailable")
      : push === null
        ? " "
        : push === "granted"
          ? t("notificationsOn")
          : t("notificationsOff");
  const ios = Platform.OS === "ios";
  return (
    <>
      <Card style={partStyles.gap}>
        <Row title={t("notifications")}>{state ? <Text style={[styles.text, { color: p.muted }]}>{state}</Text> : null}</Row>
      </Card>
      <Foot>{text}</Foot>
      {signedIn && pushAvailable && push && push !== "granted" ? (
        <Button title={push === "undetermined" ? t("allowNotifications") : t("systemSettings")} onPress={onAllow} style={{ marginTop: 12 }} />
      ) : null}
      {/* Android 14+: incoming calls full screen (flowplan#955). */}
      <CallsSection />

      <Heading>{ios ? t("liveActivitiesTitle") : t("ongoingTitle")}</Heading>
      <Card>
        {(["meeting", "jobs", "incident"] as const).map((kind) => (
          <SwitchRow
            key={kind}
            title={t(({ meeting: "activityMeeting", jobs: "activityJobs", incident: "activityIncident" } as const)[kind])}
            value={choices[kind]}
            onChange={(on) => {
              const next = { ...choices, [kind]: on };
              setChoices(next);
              setActivityChoices(next);
            }}
          />
        ))}
      </Card>
      <Foot>{t("activitiesText")}</Foot>
      <Foot>{ios ? t("liveActivityText") : t("timerNotificationText")}</Foot>

      {/* Android: FCM or UnifiedPush (flowplan#955). */}
      {signedIn ? <PushServiceSection onChanged={onChanged} /> : null}
    </>
  );
}

export function WidgetsPage({ profiles, signedIn, visible }: { profiles: ProfileState; signedIn: boolean; visible: boolean }) {
  const p = usePalette();
  // What a widget's button last failed to do (status 0: not reached).
  const [widgetError] = useState(lastWidgetActionError);
  const android = Platform.OS === "android";
  return (
    <>
      <Heading>{android ? t("widgetsAdd") : t("widgetsTitle")}</Heading>
      {android ? (
        <>
          <Card>
            <View style={partStyles.padded}>
              <Text style={[styles.small, { color: p.muted }]}>{t("widgetsAddText")}</Text>
              <View style={pageStyles.chips}>
                {OFFERED_KINDS.map((kind) => (
                  <Pressable
                    key={kind}
                    accessibilityRole="button"
                    accessibilityLabel={`${t("widgetsAdd")}: ${kindTitle(kind, locale())}`}
                    hitSlop={4}
                    onPress={() =>
                      void addWidget(kind).then((asked) => {
                        if (!asked) Alert.alert(t("widgetsAdd"), t("widgetsAddUnsupported"));
                      })
                    }
                    style={({ pressed }) => [pageStyles.chip, { borderColor: p.line, opacity: pressed ? 0.6 : 1 }]}
                  >
                    <Text style={[pageStyles.chipText, { color: p.brand }]}>{`+ ${kindTitle(kind, locale())}`}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          </Card>
          <Foot>{t("widgetsText")}</Foot>
        </>
      ) : (
        <Card>
          <Text style={[styles.small, partStyles.padded, { color: p.text }]}>{t("widgetsText")}</Text>
        </Card>
      )}
      {widgetError ? (
        <Foot selectable>
          {t("widgetLastError", {
            action: widgetError.action,
            status: widgetError.status || "–",
            message: widgetError.message,
            when: formatWhen(widgetError.at, Date.now(), locale()),
          })}
        </Foot>
      ) : null}
      {canAddTile() ? (
        <>
          <Heading>{t("quickCaptureTitle")}</Heading>
          <Card>
            <ActionRow title={t("tileAdd")} onPress={() => requestAddTile(t("quickCaptureTitle"))} />
          </Card>
          <Foot>{t("tileText")}</Foot>
        </>
      ) : null}

      {/* The Apple Watch app, per profile (src/native/watch.ts, flowplan#1471). */}
      {signedIn && watchSupported() ? (
        <>
          <Heading>{t("watchTitle")}</Heading>
          <WatchSection profiles={profiles} visible={visible} />
        </>
      ) : null}
      {/* A Wear OS watch and Health Connect (flowplan#1471, src/screens/WearSettings.tsx). */}
      {android ? (
        <>
          <Heading>{t("watchHealthTitle")}</Heading>
          <WearSection />
        </>
      ) : null}
    </>
  );
}

// The active profile's copy on this device (#203); undefined while it is read.
export function OfflinePage({ copy, signedIn, onOpen }: { copy: CopyInfo | null | undefined; signedIn: boolean; onOpen: () => void }) {
  const p = usePalette();
  return (
    <Card style={{ ...partStyles.gap, ...partStyles.padded }}>
      <View>
        <Text style={[styles.text, { color: p.text }]}>{copy === undefined ? " " : copyLine(copy, Date.now(), locale())}</Text>
        {signedIn ? <Button title={t("offlineCopyOpen")} kind="secondary" onPress={onOpen} style={{ marginTop: 12 }} /> : null}
      </View>
    </Card>
  );
}

// iOS: the App Store update check and the way to a review.
export function UpdatesPage() {
  const [storeUpdates, setStoreUpdates] = useState(store.storeUpdates());
  return Platform.OS === "ios" ? (
    <>
      <Card style={partStyles.gap}>
        <SwitchRow
          title={t("appStoreUpdates")}
          value={storeUpdates}
          onChange={(on) => {
            store.setStoreUpdates(on);
            setStoreUpdates(on);
          }}
        />
      </Card>
      <Foot>{t("appStoreUpdatesText")}</Foot>
      <Heading>{t("rateApp")}</Heading>
      <Card>
        <ActionRow title={t("rateAppWrite")} onPress={openWriteReview} />
      </Card>
      <Foot>{t("rateAppText")}</Foot>
    </>
  ) : null;
}

// The active profile's custom headers (flowplan#860) – the saved values are
// shown only in the editor's hidden fields – and its pinned certificate, if
// any (certs/pins.ts).
export function AdvancedPage({ profile, onHeadersChanged }: { profile: Profile; onHeadersChanged: () => void }) {
  const p = usePalette();
  const [headerEditor, setHeaderEditor] = useState(false);
  const [rows, setRows] = useState<HeaderRow[]>([]);
  const [problems, setProblems] = useState<(HeaderProblem | null)[]>([]);
  const [headersNote, setHeadersNote] = useState("");
  const [headersBusy, setHeadersBusy] = useState(false);

  // Saved at once (the window loads again with them), then the instance is
  // asked with them: does it answer, or still a proxy's sign-in?
  async function saveHeaders() {
    const checked = checkHeaders(rows);
    setProblems(checked.problems);
    if (checked.problems.some(Boolean)) return;
    store.setCustomHeaders(profile.id, checked.headers);
    setHeaderEditor(false);
    onHeadersChanged();
    setHeadersBusy(true);
    setHeadersNote("");
    try {
      await checkServer(profile.server, fetchRequest, Object.fromEntries(checked.headers.map((header) => [header.name, header.value])));
      setHeadersNote(t("customHeadersSaved"));
    } catch (e) {
      const code = e instanceof ServerError ? e.code : "unreachable";
      setHeadersNote(t("customHeadersSavedFailed", { message: t(code, { server: shortServer(profile.server), detail: e instanceof ServerError ? shortServer(e.detail) : "" }) }));
    } finally {
      setHeadersBusy(false);
    }
  }
  const savedHeaders = store.customHeaders(profile.id);

  return (
    <>
      <Card style={{ ...partStyles.gap, ...partStyles.padded }}>
        <View>
          <Text style={[styles.text, { color: p.text, fontWeight: "600" }]}>{t("customHeadersFor", { name: profile.name })}</Text>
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
      </Card>
      <CertificatePin server={profile.server} />
    </>
  );
}

const pageStyles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 },
  chip: { paddingHorizontal: 12, paddingVertical: 12, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth },
  chipText: { fontSize: 14, fontWeight: "600" },
});
