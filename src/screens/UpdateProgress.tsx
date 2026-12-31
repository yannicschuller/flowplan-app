// Android outside the stores: the update downloading in the app
// (src/android-update.ts) – a small sheet from the bottom with the version,
// a bar, the megabytes so far and "Cancel". Back cancels too; nothing else
// closes it. The installer opens when the download is done and checked.
import { useEffect, useState } from "react";
import { Platform, StyleSheet } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../i18n";
import { Button, usePalette } from "../ui";
import { BottomSheet } from "./BottomSheet";
import { cancelUpdate, currentUpdateProgress, onUpdateProgress } from "../android-update";
import { Progress } from "./Progress";

export function UpdateProgress({ hidden }: { hidden: boolean }) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const [progress, setProgress] = useState(currentUpdateProgress);
  useEffect(() => onUpdateProgress(setProgress), []);
  if (Platform.OS !== "android") return null;

  return (
    <BottomSheet
      visible={!!progress && !hidden}
      onRequestClose={cancelUpdate}
      style={[styles.sheet, { backgroundColor: p.background, borderColor: p.line, paddingLeft: insets.left + 16, paddingRight: insets.right + 16, paddingBottom: insets.bottom + 16 }]}
    >
      <Progress title={progress ? t("updateDownloading", { version: progress.version }) : ""} received={progress?.received ?? null} total={progress?.total ?? 0} />
      <Button title={t("cancel")} kind="secondary" onPress={cancelUpdate} />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  sheet: { paddingTop: 20, gap: 12 },
});
