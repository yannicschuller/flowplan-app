// Settings → Watch & health (Android, flowplan#1471): what a Wear OS watch
// does with Flowplan's notifications, the switch for the timer and focus on
// the watch (native/wear.ts) and the opt-in for focus sessions as mindful
// minutes in Health Connect (native/mindful.ts, off by default, write only).
import { useState } from "react";
import { StyleSheet, Switch, Text, View } from "react-native";
import { t } from "../i18n";
import { styles, usePalette } from "../ui";
import { setWatchCopies, watchCopies } from "../native/wear";
import { mindfulAvailability, mindfulOn, setMindful } from "../native/mindful";
import { refresh } from "../native/sync";
import { refreshActivities } from "../native/activities";

export function WearSection() {
  const p = usePalette();
  const [copies, setCopies] = useState(watchCopies);
  const [mindful, setMindfulState] = useState(mindfulOn);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  function toggleCopies(on: boolean) {
    setWatchCopies(on);
    setCopies(on);
    // The timer and focus notifications are drawn again, for the watch or not.
    void refresh().catch(() => {});
    void refreshActivities().catch(() => {});
  }

  async function toggleMindful(on: boolean) {
    setNote("");
    if (!on) {
      await setMindful(false);
      return setMindfulState(false);
    }
    const availability = mindfulAvailability();
    if (availability !== "available") {
      setNote(availability === "unsupported" ? t("mindfulUnsupported") : availability === "update" ? t("mindfulUpdate") : t("mindfulUnavailable"));
      return setMindfulState(false);
    }
    setBusy(true);
    try {
      const now = await setMindful(true);
      setMindfulState(now);
      if (!now) setNote(t("mindfulDenied"));
    } finally {
      setBusy(false);
    }
  }

  const section = [localStyles.section, { backgroundColor: p.card, borderColor: p.line }];
  const small = [styles.small, { color: p.muted, marginTop: 8 }];
  return (
    <View style={section}>
      <Text style={[styles.text, { color: p.text }]}>{t("watchNotificationsText")}</Text>
      <View style={localStyles.row}>
        <Text style={[styles.text, { color: p.text, flex: 1 }]}>{t("watchCopies")}</Text>
        <Switch value={copies} onValueChange={toggleCopies} trackColor={{ true: p.brand }} accessibilityLabel={t("watchCopies")} />
      </View>
      <Text style={small}>{t("watchCopiesText")}</Text>
      <View style={localStyles.row}>
        <Text style={[styles.text, { color: p.text, flex: 1 }]}>{t("mindful")}</Text>
        <Switch value={mindful} disabled={busy} onValueChange={(on) => void toggleMindful(on)} trackColor={{ true: p.brand }} accessibilityLabel={t("mindful")} />
      </View>
      <Text style={small}>{t("mindfulText")}</Text>
      {note ? (
        <Text accessibilityLiveRegion="polite" style={[styles.small, { color: p.text, marginTop: 8 }]}>
          {note}
        </Text>
      ) : null}
    </View>
  );
}

const localStyles = StyleSheet.create({
  section: { borderRadius: 14, padding: 16, borderWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: "row", alignItems: "center", marginTop: 14, minHeight: 32 },
});
