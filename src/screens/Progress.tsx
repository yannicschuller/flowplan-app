// How far a download is: what is loading, a bar and the megabytes so far
// (the app's update, a file of the page).
import { StyleSheet, Text, View } from "react-native";
import { t } from "../i18n";
import { usePalette } from "../ui";
import { megabytes, progressOf } from "../android/update-check";

export function Progress({ title, received, total }: { title: string; received: number | null; total: number }) {
  const p = usePalette();
  const fraction = received === null ? null : progressOf(received, total);
  const amount =
    received === null
      ? ""
      : fraction === null
        ? t("updateProgressUnknown", { received: megabytes(received) })
        : t("updateProgress", { received: megabytes(received), total: megabytes(total) });
  return (
    <>
      <Text accessibilityRole="header" style={[styles.title, { color: p.text }]}>
        {title}
      </Text>
      <View
        accessibilityRole="progressbar"
        accessibilityValue={fraction === null ? { text: amount } : { min: 0, max: 100, now: Math.round(fraction * 100), text: amount }}
        style={[styles.track, { backgroundColor: p.line }]}
      >
        <View style={[styles.bar, { backgroundColor: p.brand, width: `${Math.round((fraction ?? 0) * 100)}%` }]} />
      </View>
      <Text style={[styles.amount, { color: p.muted }]}>{amount}</Text>
    </>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 17, fontWeight: "700" },
  track: { height: 6, borderRadius: 3, overflow: "hidden" },
  bar: { height: 6, borderRadius: 3 },
  amount: { fontSize: 14, fontVariant: ["tabular-nums"] },
});
