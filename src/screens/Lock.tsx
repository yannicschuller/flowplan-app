// The app lock: covers the app until Face ID, Touch ID, a fingerprint or the
// device code unlock it (Settings → App lock). When it locks and asks:
// src/app-lock.ts.
import { useSyncExternalStore } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import * as LocalAuthentication from "expo-local-authentication";
import { StatusBar } from "expo-status-bar";
import { createAppLock } from "../app-lock";
import { t } from "../i18n";
import { store } from "../store";
import { Button, Logo, usePalette } from "../ui";

// The one lock of all windows; App.tsx tells it the app's state.
export const appLock = createAppLock({
  enabled: () => store.appLock(),
  authenticate: async () => (await LocalAuthentication.authenticateAsync({ promptMessage: t("unlockPrompt") })).success,
  cancel: async () => {
    if (Platform.OS === "android") await LocalAuthentication.cancelAuthenticate();
  },
});
export const useLocked = () => useSyncExternalStore(appLock.subscribe, appLock.locked);

// The window's page, which stays there under the lock and the cover: out of
// a screen reader's reach too (accessibilityViewIsModal below counts on iOS
// only). Never collapsed: the web view would move to another parent with
// every change.
export function BehindLock({ hidden, children }: { hidden: boolean; children: React.ReactNode }) {
  return (
    <View style={{ flex: 1 }} collapsable={false} importantForAccessibility={hidden ? "no-hide-descendants" : "auto"} accessibilityElementsHidden={hidden}>
      {children}
    </View>
  );
}

// While the app is not in front (app switcher, a system prompt): only the
// logo, nothing of the page – with the app lock on (App.tsx).
export function Cover() {
  const p = usePalette();
  return (
    <View style={[StyleSheet.absoluteFill, lockStyles.cover, lockStyles.topmost, { backgroundColor: p.background }]} pointerEvents="none">
      <Logo size={72} />
    </View>
  );
}

// Asks nothing by itself: it is drawn anew with every change of the app's state.
export function Lock() {
  const p = usePalette();
  return (
    <View style={[StyleSheet.absoluteFill, lockStyles.cover, { backgroundColor: p.background }]} accessibilityViewIsModal>
      <StatusBar style="auto" />
      <Logo size={72} />
      <Text style={[lockStyles.text, { color: p.text }]}>{t("locked")}</Text>
      <Button title={t("unlock")} onPress={() => void appLock.unlock()} />
    </View>
  );
}

const lockStyles = StyleSheet.create({
  cover: { alignItems: "center", justifyContent: "center", gap: 18, zIndex: 10 },
  topmost: { zIndex: 20, elevation: 20 },
  text: { fontSize: 18, fontWeight: "600" },
});
