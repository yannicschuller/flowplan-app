// What shows where a screen failed to render (error-boundary.ts): a short
// title, the error's message as selectable text (to copy into a bug report)
// and one button – close the sheet, or try the app again.
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { t } from "../i18n";
import { Button, styles, usePalette } from "../ui";

export function ErrorScreen({ message, action, onAction }: { message: string; action: string; onAction: () => void }) {
  const p = usePalette();
  return (
    <ScrollView style={{ flex: 1, backgroundColor: p.background }} contentContainerStyle={styles.center}>
      <Text accessibilityRole="header" style={[styles.title, { color: p.text }]}>
        {t("crashTitle")}
      </Text>
      <Text style={[styles.text, styles.centered, { color: p.muted }]}>{t("crashText")}</Text>
      <View style={[errorStyles.card, { backgroundColor: p.card, borderColor: p.line }]}>
        <Text selectable style={[styles.small, { color: p.error }]}>
          {message}
        </Text>
      </View>
      <Button title={action} onPress={onAction} style={{ marginTop: 20 }} />
    </ScrollView>
  );
}

const errorStyles = StyleSheet.create({
  card: { borderRadius: 14, padding: 16, borderWidth: StyleSheet.hairlineWidth, marginTop: 20 },
});
