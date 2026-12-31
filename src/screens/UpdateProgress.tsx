// Android outside the stores: the update downloading in the app
// (src/android-update.ts) – a small sheet from the bottom with the version,
// a bar, the megabytes so far and "Cancel". Back cancels too; nothing else
// closes it. The installer opens when the download is done and checked.
import { useEffect, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../i18n";
import { Button, usePalette } from "../ui";
import { BottomSheet } from "./BottomSheet";
import { cancelUpdate, currentUpdateProgress, onUpdateProgress } from "../android-update";
import { megabytes, progressOf } from "../android/update-check";

export function UpdateProgress({ hidden }: { hidden: boolean }) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const [progress, setProgress] = useState(currentUpdateProgress);
  useEffect(() => onUpdateProgress(setProgress), []);
  if (Platform.OS !== "android") return null;

  const fraction = progress ? progressOf(progress.received, progress.total) : null;
  const amount = !progress
    ? ""
    : fraction === null
      ? t("updateProgressUnknown", { received: megabytes(progress.received) })
      : t("updateProgress", { received: megabytes(progress.received), total: megabytes(progress.total) });
  return (
    <BottomSheet
      visible={!!progress && !hidden}
      onRequestClose={cancelUpdate}
      style={[styles.sheet, { backgroundColor: p.background, borderColor: p.line, paddingLeft: insets.left + 16, paddingRight: insets.right + 16, paddingBottom: insets.bottom + 16 }]}
    >
      <Text accessibilityRole="header" style={[styles.title, { color: p.text }]}>
        {progress ? t("updateDownloading", { version: progress.version }) : ""}
      </Text>
      <View
        accessibilityRole="progressbar"
        accessibilityValue={fraction === null ? { text: amount } : { min: 0, max: 100, now: Math.round(fraction * 100), text: amount }}
        style={[styles.track, { backgroundColor: p.line }]}
      >
        <View style={[styles.bar, { backgroundColor: p.brand, width: `${Math.round((fraction ?? 0) * 100)}%` }]} />
      </View>
      <Text style={[styles.amount, { color: p.muted }]}>{amount}</Text>
      <Button title={t("cancel")} kind="secondary" onPress={cancelUpdate} />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  sheet: { paddingTop: 20, gap: 12 },
  title: { fontSize: 17, fontWeight: "700" },
  track: { height: 6, borderRadius: 3, overflow: "hidden" },
  bar: { height: 6, borderRadius: 3 },
  amount: { fontSize: 14, fontVariant: ["tabular-nums"] },
});
