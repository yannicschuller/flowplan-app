// The look of the app's own screens (setup, offline, settings, lock): the
// colours and type of the Flowplan web app.
import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, Dimensions, Image, Keyboard, type KeyboardMetrics, Platform, Pressable, StyleSheet, Text, useColorScheme, useWindowDimensions, View, type ViewStyle } from "react-native";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider, useSafeAreaInsets, type Edge } from "react-native-safe-area-context";
import { t } from "./i18n";
import { showsSpinner } from "./motion";
import { useMotion } from "./native/motion";
import { keyboardCover, sheetPadding } from "./safe-areas";
import { keyboardHeight } from "../modules/flowplan-native/src";

export const BACKGROUND = { light: "#fcfbf8", dark: "#16151b" };
// `line` parts cards and rows; `fieldLine` goes round what one types into, so
// that an empty field is seen: at least 3:1 to the background and to a card.
const palettes = {
  light: { background: BACKGROUND.light, card: "#ffffff", text: "#1d1c22", muted: "#6f6b77", line: "#e4e0d6", fieldLine: "#8f8b82", brand: "#3b3fd8", onBrand: "#ffffff", error: "#d32f2f", onError: "#ffffff", field: "transparent" },
  dark: { background: BACKGROUND.dark, card: "#1f1e25", text: "#ecebf1", muted: "#9a96a4", line: "#2e2c35", fieldLine: "#6b6875", brand: "#959bff", onBrand: "#16151b", error: "#ff6b6b", onError: "#16151b", field: "transparent" },
};
export type Palette = (typeof palettes)["light"];

export function usePalette(): Palette {
  return palettes[useColorScheme() === "dark" ? "dark" : "light"];
}

export function Logo({ size = 76 }: { size?: number }) {
  return (
    <Image
      source={require("../assets/splash-logo.png")}
      style={{ width: size, height: size, alignSelf: "center" }}
      accessibilityIgnoresInvertColors
    />
  );
}

// A message that appears or changes, said by the screen reader: a live region
// speaks on Android alone, and there not reliably as it appears. Queued: a
// focus that moves meanwhile does not cut it off.
export const announce = (text: string) => AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true });
export function useAnnounced(text: string | null | undefined | false) {
  useEffect(() => {
    if (text) announce(text);
  }, [text]);
}
// Whether a sheet that is never unmounted holds what belongs to its request:
// as the next one opens it still has the last one's message, which is not
// said again.
export function useOpened(request: object | null) {
  const [opened, setOpened] = useState<object | null>(null);
  useEffect(() => setOpened(request), [request]);
  return !!request && opened === request;
}

// Below a list of hits, or in place of them: more than it shows, or none
// (`said`: a screen reader hears it as it appears).
export function ListNote({ text, said = false }: { text: string; said?: boolean }) {
  const p = usePalette();
  useAnnounced(said && text);
  return <Text style={[styles.small, { color: p.muted, paddingVertical: 8 }]}>{text}</Text>;
}

// How far an upload (or what the label says) is, in percent; without one
// nothing.
export function UploadBar({ percent, label = t("uploading") }: { percent: number | null; label?: string }) {
  const p = usePalette();
  if (percent === null) return null;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={{ height: 6, borderRadius: 3, overflow: "hidden", marginTop: 10, backgroundColor: p.line }}
    >
      <View style={{ height: 6, borderRadius: 3, backgroundColor: p.brand, width: `${percent}%` }} />
    </View>
  );
}

export function Button({
  title,
  accessibilityLabel,
  onPress,
  kind = "primary",
  busy = false,
  disabled = false,
  style,
}: {
  title: string;
  // Where the title alone does not say what it is about.
  accessibilityLabel?: string;
  onPress: () => void;
  kind?: "primary" | "secondary" | "danger";
  busy?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
}) {
  const p = usePalette();
  // A busy button turns its spinner only with "normal" motion (motion.ts);
  // otherwise it stays disabled and says busy to assistive technologies.
  const motion = useMotion();
  const spinner = busy && showsSpinner(motion);
  const primary = kind === "primary";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        primary ? { backgroundColor: p.brand } : { backgroundColor: "transparent", borderColor: p.line, borderWidth: StyleSheet.hairlineWidth * 2 },
        { opacity: disabled ? 0.5 : pressed ? 0.75 : 1 },
        style,
      ]}
    >
      {spinner ? <ActivityIndicator color={primary ? p.onBrand : p.text} style={{ marginRight: 8 }} /> : null}
      <Text style={[styles.buttonText, { color: primary ? p.onBrand : kind === "danger" ? p.error : p.text }]}>{title}</Text>
    </Pressable>
  );
}

export function Screen({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  const p = usePalette();
  return <View style={[styles.screen, { backgroundColor: p.background }, style]}>{children}</View>;
}

// What covers the sheets while the app is not in front (screens/Lock.tsx):
// they lie above the window, and so above its cover.
export const SheetCover = createContext<React.ReactNode>(null);

// The content of a page sheet (settings, capture, scan, voice note), clear
// of the system's areas: a sheet measures its own (its own provider) – it is
// not the window. On an iPad and an open iPhone Duo it floats in the middle
// without them; in landscape and on the closed iPhone Duo its sides have
// them (the camera, the status bar along the side). Android shows it full
// screen, edge to edge: there also the status bar, the camera cutout and the
// keyboard (sheetPadding in safe-areas.ts, #1041 in Flowplan). `edges`
// replaces the platform's (settings draws its own top bar).
export function SheetBody({ children, style, edges }: { children: React.ReactNode; style?: ViewStyle; edges?: Edge[] }) {
  const cover = useContext(SheetCover);
  return (
    <SafeAreaProvider>
      {/* Above the sheet shows the app's own background, not the page; on an
          iPad the sheet floats and the page stays behind the status bar. */}
      {Platform.OS === "ios" && Platform.isPad ? null : <StatusBar style="auto" />}
      <SheetInsets style={style} edges={edges}>
        {children}
      </SheetInsets>
      {cover}
    </SafeAreaProvider>
  );
}

function SheetInsets({ children, style, edges }: { children: React.ReactNode; style?: ViewStyle; edges?: Edge[] }) {
  const insets = useSafeAreaInsets();
  const keyboard = useAndroidKeyboard();
  const pad = sheetPadding({ platform: Platform.OS, edges, insets, keyboard });
  return <View style={[{ flex: 1, paddingTop: pad.top, paddingBottom: pad.bottom, paddingLeft: pad.left, paddingRight: pad.right }, style]}>{children}</View>;
}

// Android: the keyboard's height while it is open – an edge-to-edge window
// does not shrink for it; 0 elsewhere. `seeded`: also of one that was open
// before the component was there, or opens with the page behind it.
export function useAndroidKeyboard(seeded = false) {
  const [height, setHeight] = useState(() => (seeded && Platform.OS === "android" ? (Keyboard.metrics()?.height ?? 0) : 0));
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const show = Keyboard.addListener("keyboardDidShow", (event) => setHeight(event.endCoordinates.height));
    const hide = Keyboard.addListener("keyboardDidHide", () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  useKeyboardRelease(height > 0, () => setHeight(0));
  // Nor does React Native notice one that opens again once the file picker
  // is gone: looked for while nothing is known of one. The answer counts
  // itself: React Native may know of it already and says nothing then.
  const look = seeded && !height;
  useEffect(() => {
    if (Platform.OS !== "android" || !look) return;
    let stopped = false;
    const timer = setInterval(() => {
      void keyboardHeight(0).then((open) => {
        if (open && !stopped) setHeight(open);
      });
    }, KEYBOARD_LOOK_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [look]);
  return height;
}

// iPhone and iPad: what the open keyboard covers, as soon as it begins to
// move, also of one that was open before; 0 elsewhere.
export function useIosKeyboard() {
  const [frame, setFrame] = useState<KeyboardMetrics | null>(() => Keyboard.metrics() ?? null);
  // Again when the device is turned: the keyboard may tell of it before the
  // screen does.
  useWindowDimensions();
  useEffect(() => {
    if (Platform.OS !== "ios") return;
    const moves = Keyboard.addListener("keyboardWillChangeFrame", ({ endCoordinates }) => setFrame(endCoordinates));
    const hide = Keyboard.addListener("keyboardWillHide", () => setFrame(null));
    return () => {
      moves.remove();
      hide.remove();
    };
  }, []);
  return Platform.OS === "ios" && frame ? keyboardCover(frame, Dimensions.get("screen")) : 0;
}

// Android: React Native notices a closed keyboard only when the window is
// laid out again, which an edge-to-edge window does not do for the keyboard
// alone. When a page reloads while one types (signing in), its room could
// stay reserved: empty space below the page until something else moved
// (flowplan#1572). So while the keyboard counts as open, Android is asked.
// React Native looks again then and says so itself. An answer on its way while
// the keyboard opens again closes nothing: React Native knows of the new one.
// Only closed twice in a row counts without its word.
const KEYBOARD_CHECK_MS = 700;
const KEYBOARD_LOOK_MS = 250;
export function useKeyboardRelease(open: boolean, closed: () => void) {
  const latest = useRef(closed);
  latest.current = closed;
  useEffect(() => {
    if (Platform.OS !== "android" || !open) return;
    let stopped = false;
    let before = false;
    const timer = setInterval(() => {
      void keyboardHeight(1).then((height) => {
        if (stopped) return;
        if (!height && (before || !Keyboard.metrics())) latest.current();
        before = !height;
      });
    }, KEYBOARD_CHECK_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [open]);
}

export const styles = StyleSheet.create({
  screen: { flex: 1 },
  center: { flexGrow: 1, justifyContent: "center", padding: 24, maxWidth: 468, width: "100%", alignSelf: "center" },
  centered: { alignSelf: "center", textAlign: "center" },
  title: { fontSize: 25, lineHeight: 31, fontWeight: "700", letterSpacing: -0.25, marginTop: 18, marginBottom: 12, textAlign: "center" },
  text: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 13, lineHeight: 18 },
  label: { fontSize: 14, fontWeight: "600", marginTop: 22, marginBottom: 10 },
  input: { fontSize: 16, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 13, borderWidth: 1 },
  row: { flexDirection: "row", gap: 10, marginTop: 16, flexWrap: "wrap" },
  button: { flexDirection: "row", alignItems: "center", justifyContent: "center", borderRadius: 12, paddingHorizontal: 16, paddingVertical: 12, minHeight: 48 },
  buttonText: { fontSize: 16, fontWeight: "600" },
});
