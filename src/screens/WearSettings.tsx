// Settings → Widgets & watch → Watch & health (Android, flowplan#1471): what a Wear OS watch
// does with Flowplan's notifications, the switch for the timer and focus on
// the watch (native/wear.ts) and the opt-in for focus sessions as mindful
// minutes in Health Connect (native/mindful.ts, off by default, write only).
import { useState } from "react";
import { t } from "../i18n";
import { setWatchCopies, watchCopies } from "../native/wear";
import { mindfulAvailability, mindfulOn, setMindful } from "../native/mindful";
import { refresh } from "../native/sync";
import { refreshActivities } from "../native/activities";
import { Card, Foot, SwitchRow } from "./SettingsParts";

export function WearSection() {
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

  return (
    <>
      <Card>
        <SwitchRow title={t("watchCopies")} value={copies} onChange={toggleCopies} />
        <SwitchRow title={t("mindful")} value={mindful} disabled={busy} onChange={(on) => void toggleMindful(on)} />
      </Card>
      {note ? (
        <Foot live error>
          {note}
        </Foot>
      ) : null}
      <Foot>{t("watchNotificationsText")}</Foot>
      <Foot>{t("watchCopiesText")}</Foot>
      <Foot>{t("mindfulText")}</Foot>
    </>
  );
}
