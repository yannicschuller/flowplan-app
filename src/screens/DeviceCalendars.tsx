// Settings → Device calendars: the phone's own calendars (every account on
// the device) with a switch each, the workspace their events go to, "Sync
// now", the last sync and what went wrong. The permission is asked only
// here, when the person taps "Allow"; a calendar switched off is unlinked
// on the instance. src/native/device-calendars.ts does the work.
import { useCallback, useEffect, useState } from "react";
import { Alert, Linking, StyleSheet, Switch, Text, View } from "react-native";
import { locale, t } from "../i18n";
import { formatWhen } from "../admin";
import { store } from "../store";
import { Button, styles, usePalette } from "../ui";
import { fetchWorkspaces, groupByAccount, normalColor, withCalendar, type DeviceCalendar, type DeviceCalendarState, type SyncError } from "../device-calendars";
import { askCalendarPermission, calendarPermission, deviceCalendars, moveToWorkspace, syncDeviceCalendars, type CalendarPermission } from "../native/device-calendars";
import { connectionFor } from "../native/suite";
import { instanceFetch } from "../custom-headers";

const fetcher = (url: string, init: { method?: string; headers: Record<string, string>; body?: string | FormData; signal?: AbortSignal }) =>
  instanceFetch(url, init as RequestInit);

export function errorText(error: SyncError | null): string {
  if (!error) return "";
  switch (error.kind) {
    case "unsupported":
      return t("deviceCalendarsUnsupported");
    case "unreachable":
      return t("deviceCalendarsUnreachable");
    case "permission":
      return t("deviceCalendarsDenied");
    case "device":
      return t("deviceCalendarsDevice", { message: error.message ?? "" });
    default:
      return t("deviceCalendarsRefused", { status: error.status ?? "–", message: error.message ?? "" }).trim();
  }
}

export function DeviceCalendarsSection({ profileId, visible }: { profileId: string; visible: boolean }) {
  const p = usePalette();
  const [permission, setPermission] = useState<CalendarPermission | null>(null);
  const [calendars, setCalendars] = useState<DeviceCalendar[] | null>(null);
  const [workspaces, setWorkspaces] = useState<{ id: string; name: string }[] | null>(null);
  const [workspacesFailed, setWorkspacesFailed] = useState(false);
  const [state, setState] = useState<DeviceCalendarState>(() => store.deviceCalendars(profileId));
  const [busy, setBusy] = useState(false);
  const [readError, setReadError] = useState("");

  const update = (next: DeviceCalendarState) => {
    store.setDeviceCalendars(profileId, next);
    setState(next);
  };

  const load = useCallback(async () => {
    setState(store.deviceCalendars(profileId));
    const allowed = await calendarPermission();
    setPermission(allowed);
    if (allowed !== "granted") return;
    try {
      setCalendars(await deviceCalendars());
      setReadError("");
    } catch (error) {
      setCalendars([]);
      setReadError(t("deviceCalendarsDevice", { message: error instanceof Error ? error.message : String(error) }));
    }
    const connection = connectionFor(profileId);
    if (!connection) return;
    const answer = await fetchWorkspaces(connection, fetcher);
    setWorkspacesFailed(!answer.ok);
    if (!answer.ok) return;
    setWorkspaces(answer.value);
    // One workspace: that one.
    const current = store.deviceCalendars(profileId);
    if (!current.workspaceId && answer.value.length === 1) update({ ...current, workspaceId: answer.value[0].id });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileId]);
  useEffect(() => {
    if (visible) void load();
  }, [visible, load]);

  async function allow() {
    if (permission === "denied") return void Linking.openSettings();
    const answer = await askCalendarPermission();
    if (answer !== "granted") setPermission("denied");
    else void load();
  }

  async function syncNow() {
    setBusy(true);
    try {
      await syncDeviceCalendars({ force: true, profileId });
    } finally {
      setState(store.deviceCalendars(profileId));
      setBusy(false);
    }
  }

  function toggle(calendar: DeviceCalendar, on: boolean) {
    update(withCalendar(store.deviceCalendars(profileId), calendar, on));
    // Switched on: its events now; switched off: the instance hears it now.
    void syncNow();
  }

  function chooseWorkspace(workspace: { id: string; name: string }) {
    const current = store.deviceCalendars(profileId);
    if (current.workspaceId === workspace.id) return;
    const move = async () => {
      setBusy(true);
      const moved = await moveToWorkspace(profileId, workspace.id);
      setBusy(false);
      if (!moved) return Alert.alert(t("deviceCalendarsMoveTitle"), t("deviceCalendarsMoveFailed"));
      setState(store.deviceCalendars(profileId));
      void syncNow();
    };
    if (!current.workspaceId || !Object.keys(current.calendars).length) return void move();
    Alert.alert(t("deviceCalendarsMoveTitle"), t("deviceCalendarsMove", { name: workspace.name }), [
      { text: t("cancel"), style: "cancel" },
      { text: t("deviceCalendarsMoveConfirm"), onPress: () => void move() },
    ]);
  }

  const section = [localStyles.section, { backgroundColor: p.card, borderColor: p.line }];
  const small = [styles.small, { color: p.muted, marginTop: 8 }];
  const groups = calendars ? groupByAccount(calendars) : [];
  const chosen = Object.keys(state.calendars).length > 0;

  return (
    <View style={section}>
      <Text style={[styles.text, { color: p.text }]}>{t("deviceCalendarsText")}</Text>
      {permission && permission !== "granted" ? (
        <>
          {permission === "denied" ? <Text style={small}>{t("deviceCalendarsDenied")}</Text> : null}
          <Button title={permission === "denied" ? t("systemSettings") : t("deviceCalendarsAllow")} onPress={() => void allow()} style={{ marginTop: 12 }} />
        </>
      ) : null}
      {permission === "granted" ? (
        <>
          {workspaces && workspaces.length > 1 ? (
            <>
              <Text style={[styles.small, { color: p.text, fontWeight: "600", marginTop: 14 }]}>{t("deviceCalendarsWorkspace")}</Text>
              {!state.workspaceId ? <Text style={small}>{t("deviceCalendarsChooseWorkspace")}</Text> : null}
              <View style={localStyles.chips}>
                {workspaces.map((workspace) => {
                  const selected = state.workspaceId === workspace.id;
                  return (
                    <Text
                      key={workspace.id}
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                      onPress={() => chooseWorkspace(workspace)}
                      style={[localStyles.chip, { color: selected ? p.onBrand : p.text, backgroundColor: selected ? p.brand : "transparent", borderColor: selected ? p.brand : p.line }]}
                    >
                      {workspace.name}
                    </Text>
                  );
                })}
              </View>
            </>
          ) : null}
          {workspacesFailed ? <Text style={small}>{t("deviceCalendarsWorkspacesFailed")}</Text> : null}
          {readError ? (
            <Text style={small} selectable>
              {readError}
            </Text>
          ) : null}
          {calendars && !calendars.length && !readError ? <Text style={small}>{t("deviceCalendarsNone")}</Text> : null}
          {groups.map((group) => (
            <View key={`${group.local ? "local" : "account"}:${group.account}`} style={{ marginTop: 14 }}>
              <Text style={[styles.small, { color: p.muted, fontWeight: "600" }]}>{group.local || !group.account ? t("deviceCalendarsLocal") : group.account}</Text>
              {group.calendars.map((calendar) => (
                <View key={calendar.id} style={localStyles.row}>
                  <View style={[localStyles.dot, { backgroundColor: normalColor(calendar.color) ?? p.muted }]} />
                  <Text style={[styles.text, { color: p.text, flex: 1, marginRight: 12 }]} numberOfLines={2}>
                    {calendar.title}
                  </Text>
                  <Switch
                    value={calendar.id in state.calendars}
                    disabled={!state.workspaceId}
                    onValueChange={(on) => toggle(calendar, on)}
                    trackColor={{ true: p.brand }}
                    accessibilityLabel={calendar.title}
                  />
                </View>
              ))}
            </View>
          ))}
          {chosen || state.lastSync ? (
            <>
              <Text style={small}>{state.lastSync ? t("deviceCalendarsLastSync", { when: formatWhen(state.lastSync, Date.now(), locale()) }) : t("deviceCalendarsNever")}</Text>
              {state.error ? (
                <Text accessibilityLiveRegion="polite" style={[styles.small, { color: p.error, marginTop: 6 }]} selectable>
                  {errorText(state.error)}
                </Text>
              ) : null}
              <Button title={t("deviceCalendarsSyncNow")} kind="secondary" busy={busy} disabled={!state.workspaceId} onPress={() => void syncNow()} style={{ marginTop: 12 }} />
            </>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

const localStyles = StyleSheet.create({
  section: { borderRadius: 14, padding: 16, borderWidth: StyleSheet.hairlineWidth },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 10 },
  chip: { fontSize: 14, fontWeight: "600", paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", marginTop: 10, minHeight: 32 },
  dot: { width: 10, height: 10, borderRadius: 5, marginRight: 10 },
});
