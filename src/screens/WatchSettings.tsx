// Settings → Widgets & Watch → Apple Watch (iOS, flowplan#1471): each signed-in profile can
// be connected to the watch – the watch gets a token of its own for that
// profile's instance, with a narrow scope (tasks, capture, timer and
// focus, today's calendar, chat, approvals, journal and habits, pinned
// quick actions) – and disconnected again. The watch also appears in
// Flowplan's Settings → Devices & sessions, where removing it signs it out
// too. src/native/watch.ts does the work.
import { useCallback, useEffect, useState } from "react";
import { Alert, Text, View } from "react-native";
import { t } from "../i18n";
import { store } from "../store";
import { Button, styles, usePalette } from "../ui";
import type { ProfileState } from "../profiles";
import type { WatchStatus } from "../watch";
import { connectProfileWatch, disconnectProfileWatch, onWatchState, profileWatchStatus, watchAvailable, watchInfo } from "../native/watch";
import { Card, Foot, partStyles } from "./SettingsParts";

const STATUS_TEXT = {
  paired: "watchConnected",
  sending: "watchSending",
  revoked: "watchRevoked",
  none: "watchNotConnected",
  unavailable: "watchNotConnected",
} as const;

export function WatchSection({ profiles, visible }: { profiles: ProfileState; visible: boolean }) {
  const p = usePalette();
  const [available, setAvailable] = useState(() => watchAvailable());
  const [name, setName] = useState(() => watchInfo()?.name ?? "");
  const [status, setStatus] = useState<Record<string, WatchStatus>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const signedIn = profiles.profiles.filter((profile) => !!store.deviceTokenOf(profile.id));

  const load = useCallback(async () => {
    setAvailable(watchAvailable());
    setName(watchInfo()?.name ?? "");
    const next: Record<string, WatchStatus> = {};
    for (const profile of profiles.profiles) if (store.deviceTokenOf(profile.id)) next[profile.id] = await profileWatchStatus(profile.id);
    setStatus(next);
  }, [profiles]);
  useEffect(() => {
    if (!visible) return;
    void load();
    const subscription = onWatchState(() => void load());
    return () => subscription.remove();
  }, [visible, load]);

  async function connect(id: string) {
    setBusy(id);
    setNote("");
    try {
      const outcome = await connectProfileWatch(id);
      if (!outcome.ok) {
        const reason = { signedOut: "watchSignedOut", unsupported: "watchUnsupported", tooMany: "watchTooMany", rateLimited: "watchRateLimited", failed: "watchFailed" } as const;
        setNote(t(reason[outcome.reason], { message: outcome.error || String(outcome.status || "–") }));
      }
    } finally {
      setBusy(null);
      void load();
    }
  }

  function disconnect(id: string, profileName: string) {
    Alert.alert(t("watchDisconnect"), t("watchDisconnectConfirm", { name: profileName }), [
      { text: t("cancel"), style: "cancel" },
      {
        text: t("watchDisconnect"),
        style: "destructive",
        onPress: () => {
          setBusy(id);
          void disconnectProfileWatch(id)
            .then((done) => setNote(done ? "" : t("watchDisconnectFailed")))
            .finally(() => {
              setBusy(null);
              void load();
            });
        },
      },
    ]);
  }

  return (
    <>
      {available && signedIn.length ? (
        <Card>
          {signedIn.map((profile) => {
            const state = status[profile.id] ?? "none";
            const connected = state === "paired" || state === "sending";
            return (
              <View key={profile.id} style={partStyles.row}>
                <View style={partStyles.grow}>
                  <Text style={[styles.text, { color: p.text, fontWeight: "600" }]}>{profile.name}</Text>
                  <Text style={[styles.small, { color: p.muted }]}>{t(STATUS_TEXT[state])}</Text>
                </View>
                <Button
                  title={connected ? t("watchDisconnect") : t("watchConnect")}
                  accessibilityLabel={`${connected ? t("watchDisconnect") : t("watchConnect")}: ${profile.name}`}
                  kind={connected ? "secondary" : "primary"}
                  busy={busy === profile.id}
                  disabled={busy !== null && busy !== profile.id}
                  onPress={() => (connected ? disconnect(profile.id, profile.name) : void connect(profile.id))}
                />
              </View>
            );
          })}
        </Card>
      ) : null}
      {note ? (
        <Foot live error selectable>
          {note}
        </Foot>
      ) : null}
      {available ? null : <Foot>{t("watchNotFound")}</Foot>}
      {available && name ? <Foot>{t("watchName", { name })}</Foot> : null}
      <Foot>{t("watchText")}</Foot>
      <Foot>{t("watchPrivacy")}</Foot>
    </>
  );
}
