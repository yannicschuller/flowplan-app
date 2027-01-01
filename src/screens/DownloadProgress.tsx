// A file on its way to the share sheet (src/downloads.ts): from the tap on,
// at the window's bottom edge, how far it is and "Cancel"; when it failed,
// why and "Try again". A part of the window and no sheet of the system: the
// page stays usable, and nothing is in the way when the share sheet comes.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Animated, Easing, StyleSheet, Text } from "react-native";
import type { Downloads } from "../downloads";
import { t } from "../i18n";
import { sheetMotion } from "../motion";
import { useMotion } from "../native/motion";
import { Button, useAnnounced, useIosKeyboard, usePalette } from "../ui";
import { Progress } from "./Progress";

// bottom: the keyboard's height on Android, where the window makes room for it.
// On iOS the page does so itself, and the card over the page asks for it here.
// padding: the system's own bar below.
export function DownloadProgress({ downloads, bottom, padding }: { downloads: Downloads; bottom: number; padding: { left: number; right: number; bottom: number } }) {
  const p = usePalette();
  const motion = useMotion();
  const shown = useSyncExternalStore(downloads.subscribe, downloads.snapshot);
  const visible = !!shown;
  const reason = shown?.failed === "noSpace" ? t("fileNoSpace") : null;
  useAnnounced(visible && (shown.failed ? [t("fileFailed"), reason].filter(Boolean).join(". ") : t("filePreparing")));
  const keyboard = useIosKeyboard();
  const { duration, slides } = sheetMotion(motion, true);
  const moved = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    moved.setValue(visible && duration ? 0 : 1);
    if (!visible || !duration) return;
    const move = Animated.timing(moved, { toValue: 1, duration, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    move.start();
    return () => move.stop();
  }, [visible, duration, moved]);
  if (!shown) return null;
  return (
    <Animated.View
      style={[
        styles.sheet,
        { bottom: bottom || keyboard, backgroundColor: p.background, borderColor: p.line, paddingLeft: padding.left + 16, paddingRight: padding.right + 16, paddingBottom: (keyboard ? 0 : padding.bottom) + 16 },
        slides ? { transform: [{ translateY: moved.interpolate({ inputRange: [0, 1], outputRange: [240, 0] }) }] } : { opacity: moved },
      ]}
    >
      {shown.failed ? (
        <>
          <Text accessibilityRole="header" style={[styles.title, { color: p.text }]}>
            {t("fileFailed")}
          </Text>
          {[shown.name, reason].map((line) => (line ? <Text key={line} style={[styles.reason, { color: p.muted }]}>{line}</Text> : null))}
          <Button title={t("retry")} onPress={() => downloads.retry()} />
          <Button title={t("close")} kind="secondary" onPress={() => downloads.cancel()} />
        </>
      ) : (
        <>
          <Progress title={shown.name ?? t("filePreparing")} received={shown.name ? shown.received : null} total={shown.total} />
          <Button title={t("cancel")} kind="secondary" onPress={() => downloads.cancel()} />
        </>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  sheet: { position: "absolute", alignSelf: "center", paddingTop: 20, gap: 12, borderTopLeftRadius: 16, borderTopRightRadius: 16, borderWidth: StyleSheet.hairlineWidth, borderBottomWidth: 0, width: "100%", maxWidth: 640 },
  title: { fontSize: 17, fontWeight: "700" },
  reason: { fontSize: 14 },
});
