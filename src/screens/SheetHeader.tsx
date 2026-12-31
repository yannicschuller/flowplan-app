// The bar at the top of the app's sheets (settings, profile switcher, quick
// capture, share, scan, voice note) and of "Add profile" (Setup.tsx), above
// what scrolls: the one way out at the top left, the title in the middle – on
// Android beside it, as in its app bars. The word says what leaving does:
// "Cancel" while something would be lost, "Done" where changes apply at once
// or everything is saved, "Close" where what was typed is kept, "Back" to the
// page before. Word and title grow with the system's text only as far as a
// phone's line holds them, as in the system's own bars.
import type { Ref } from "react";
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View, type HostInstance } from "react-native";
import { t } from "../i18n";
import { searchNeedsHeading } from "../safe-areas";
import { useAndroidKeyboard, usePalette } from "../ui";
import { BackIcon } from "./SettingsParts";

// "Abbrechen" beside "Sprachnotiz" on 320 points: from 1.34 on the title breaks
// in the middle of a word.
const SCALE_MAX = 1.3;

const WORDS = { cancel: "cancel", done: "done", close: "close", back: "settingsBack" } as const;

export function SheetHeader({
  title,
  titleRef,
  out,
  onOut,
  disabled = false,
}: {
  title: string;
  titleRef?: Ref<HostInstance>;
  out: keyof typeof WORDS;
  onOut: () => void;
  disabled?: boolean;
}) {
  const p = usePalette();
  const android = Platform.OS === "android";
  const back = out === "back";
  const word = t(WORDS[out]);
  const way = (
    <>
      {back ? <BackIcon android={android} /> : null}
      {/* Android's arrow stands alone. */}
      {back && android ? null : (
        <Text numberOfLines={1} maxFontSizeMultiplier={SCALE_MAX} style={[headerStyles.word, { color: p.brand }]}>
          {word}
        </Text>
      )}
    </>
  );
  return (
    <View style={[headerStyles.bar, android ? headerStyles.android : headerStyles.ios, { borderColor: p.line }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={word}
        disabled={disabled}
        onPress={onOut}
        style={({ pressed }) => [headerStyles.out, back ? headerStyles.back : null, android ? null : { flexGrow: 1 }, { opacity: disabled ? 0.5 : pressed ? 0.6 : 1 }]}
      >
        {way}
      </Pressable>
      <Text ref={titleRef} accessibilityRole="header" maxFontSizeMultiplier={SCALE_MAX} style={[headerStyles.title, { color: p.text }, android ? { flexGrow: 1 } : { textAlign: "center" }]}>
        {title}
      </Text>
      {/* As wide as the way out, so that the title is in the middle; gives its
          room to a title that needs it. */}
      {android ? null : (
        <View aria-hidden style={[headerStyles.out, back ? headerStyles.back : null, headerStyles.balance]}>
          {way}
        </View>
      )}
    </View>
  );
}

// What stays above the list: the header, and quick capture's message. Away
// while a search on a phone in landscape needs their room (back with the
// keyboard gone).
export function Heading({ searching, children }: { searching: boolean; children: React.ReactNode }) {
  const { height } = useWindowDimensions();
  const keyboard = useAndroidKeyboard();
  if (searchNeedsHeading({ platform: Platform.OS, height, keyboard, searching })) return null;
  return children;
}

const headerStyles = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingBottom: 5, borderBottomWidth: StyleSheet.hairlineWidth },
  ios: { paddingTop: 7, gap: 8 },
  android: { paddingTop: 4, gap: 12 },
  out: { flexDirection: "row", alignItems: "center", minHeight: 48, minWidth: 48, paddingHorizontal: 4 },
  // The arrow's own margin.
  back: { marginLeft: -8, paddingHorizontal: 0 },
  balance: { flexGrow: 1, flexShrink: 10_000, minWidth: 0, minHeight: 0, height: 0, overflow: "hidden", opacity: 0 },
  word: { fontSize: 17, fontWeight: "600" },
  title: { fontSize: 17, fontWeight: "700", flexShrink: 1 },
});
