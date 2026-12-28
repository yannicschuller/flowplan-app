// Settings → Calendars: the phone's own calendars (every account on
// the device) with a switch each, the workspace their events go to, "Sync
// now", the last sync and what went wrong. The permission is asked only
// here, when the person taps "Allow"; a calendar switched off is unlinked
// on the instance. src/native/device-calendars.ts does the work.
import { Fragment, useCallback, useEffect, useState } from "react";
import { Alert, AppState, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import { locale, t } from "../i18n";
import { formatWhen } from "../admin";
import { store } from "../store";
import { Button, styles, usePalette } from "../ui";
import { fetchSpaces, fetchWorkspaces, groupByAccount, normalColor, withCalendar, type CalendarSpace, type DeviceCalendar, type DeviceCalendarState, type SyncError } from "../device-calendars";
import { askCalendarPermission, calendarPermission, deviceCalendars, moveToWorkspace, syncDeviceCalendars, type CalendarPermission } from "../native/device-calendars";
import { connectionFor } from "../native/suite";
import { instanceFetch } from "../custom-headers";
import { Card, Foot, Heading, partStyles, SwitchRow } from "./SettingsParts";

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
  const [spaces, setSpaces] = useState<CalendarSpace[]>([]);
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
    if (!visible) return;
    void load();
    // Back from the system's settings: the access may be there now.
    const subscription = AppState.addEventListener("change", (next) => next === "active" && void load());
    return () => subscription.remove();
  }, [visible, load]);

  // The spaces of the chosen workspace. A chosen one that is gone (or no
  // longer writable): back to the private one.
  const workspaceId = state.workspaceId;
  useEffect(() => {
    setSpaces([]);
    const connection = visible && permission === "granted" && workspaceId ? connectionFor(profileId) : null;
    if (!connection || !workspaceId) return;
    let gone = false;
    void fetchSpaces(connection, workspaceId, fetcher).then((answer) => {
      if (gone || !answer.ok) return;
      setSpaces(answer.value);
      const current = store.deviceCalendars(profileId);
      if (current.workspaceId === workspaceId && current.spaceId && !answer.value.some((s) => s.id === current.spaceId)) update({ ...current, spaceId: null });
    });
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileId, visible, permission, workspaceId]);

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

  const groups = calendars ? groupByAccount(calendars) : [];
  const chosen = Object.keys(state.calendars).length > 0;

  return (
    <>
      <View style={{ marginTop: 6 }}>
        <Foot>{t("deviceCalendarsText")}</Foot>
      </View>
      {permission && permission !== "granted" ? (
        <>
          {permission === "denied" ? <Foot>{t("deviceCalendarsDenied")}</Foot> : null}
          <Button title={permission === "denied" ? t("systemSettings") : t("deviceCalendarsAllow")} onPress={() => void allow()} style={{ marginTop: 12 }} />
        </>
      ) : null}
      {permission === "granted" ? (
        <>
          {workspaces && workspaces.length > 1 ? (
            <>
              <Heading>{t("deviceCalendarsWorkspace")}</Heading>
              <Choice label={t("deviceCalendarsWorkspace")} options={workspaces} value={state.workspaceId} onChoose={chooseWorkspace} />
              {!state.workspaceId ? <Foot>{t("deviceCalendarsChooseWorkspace")}</Foot> : null}
            </>
          ) : null}
          {workspacesFailed ? <Foot>{t("deviceCalendarsWorkspacesFailed")}</Foot> : null}
          {spaces.length > 1 ? (
            <>
              <Heading>{t("deviceCalendarsSpace")}</Heading>
              <Choice
                label={t("deviceCalendarsSpace")}
                options={[{ id: "", name: t("deviceCalendarsSpaceAuto") }, ...spaces]}
                value={state.spaceId ?? ""}
                onChoose={(space) => update({ ...store.deviceCalendars(profileId), spaceId: space.id || null })}
              />
              <Foot>{t("deviceCalendarsSpaceHint")}</Foot>
            </>
          ) : null}
          {readError ? <Foot selectable>{readError}</Foot> : null}
          {calendars && !calendars.length && !readError ? <Foot>{t("deviceCalendarsNone")}</Foot> : null}
          {groups.map((group) => (
            <Fragment key={`${group.local ? "local" : "account"}:${group.account}`}>
              <Heading plain>{group.local || !group.account ? t("deviceCalendarsLocal") : group.account}</Heading>
              <Card>
                {group.calendars.map((calendar) => (
                  <SwitchRow
                    key={calendar.id}
                    lead={<View style={[localStyles.dot, { backgroundColor: normalColor(calendar.color) ?? p.muted }]} />}
                    title={calendar.title}
                    value={calendar.id in state.calendars}
                    disabled={!state.workspaceId}
                    onChange={(on) => toggle(calendar, on)}
                  />
                ))}
              </Card>
            </Fragment>
          ))}
          {chosen || state.lastSync ? (
            <>
              <Button title={t("deviceCalendarsSyncNow")} kind="secondary" busy={busy} disabled={!state.workspaceId} onPress={() => void syncNow()} style={{ marginTop: 16, backgroundColor: p.card }} />
              <Foot>{state.lastSync ? t("deviceCalendarsLastSync", { when: formatWhen(state.lastSync, Date.now(), locale()) }) : t("deviceCalendarsNever")}</Foot>
              {state.error ? (
                <Foot live error selectable>
                  {errorText(state.error)}
                </Foot>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
    </>
  );
}

// One of several, a check mark at the chosen one.
function Choice({ label, options, value, onChoose }: { label: string; options: readonly { id: string; name: string }[]; value: string | null; onChoose: (option: { id: string; name: string }) => void }) {
  const p = usePalette();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Card>
        {options.map((option) => {
          const selected = value === option.id;
          return (
            <Pressable
              key={option.id}
              accessibilityRole="radio"
              accessibilityLabel={option.name}
              accessibilityState={{ checked: selected }}
              onPress={() => onChoose(option)}
              style={({ pressed }) => [partStyles.row, { opacity: pressed ? 0.6 : 1 }]}
            >
              <Text style={[styles.text, partStyles.grow, { color: p.text }]}>{option.name}</Text>
              {selected ? <Text style={[localStyles.check, { color: p.brand }]}>✓</Text> : null}
            </Pressable>
          );
        })}
      </Card>
    </View>
  );
}

const localStyles = StyleSheet.create({
  check: { fontSize: 18, fontWeight: "700" },
  dot: { width: 10, height: 10, borderRadius: 5 },
});
