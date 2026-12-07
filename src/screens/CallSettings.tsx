// Two parts of the app settings for flowplan#955:
// - Android: which push service delivers (src/unifiedpush.ts) – automatic,
//   Google (FCM) or UnifiedPush through a distributor app such as ntfy;
// - Android 14+: whether incoming calls may show full screen over the lock
//   screen ("Full-screen notifications" – an APK from flowplan.org may need
//   the person's OK), only once calls were used on this phone (calls are a
//   switch of the instance: without them the section stays hidden).
import { useCallback, useEffect, useState } from "react";
import { AppState, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { t } from "../i18n";
import { store } from "../store";
import { Button, styles, usePalette } from "../ui";
import { choosePushService, distributorName, PUSH_SERVICE_SETTINGS, type PushServiceSetting } from "../unifiedpush";
import { googleServicesAvailable, savedDistributor, unifiedPushDistributors, unifiedPushEndpoint } from "../../modules/flowplan-push/src";
import { openFullScreenSettings } from "../../modules/flowplan-calls/src";
import { calls, callsPlatform } from "../native/calls";
import { fullScreenHint } from "../calls/ring";

const LABELS: Record<PushServiceSetting, "pushServiceAuto" | "pushServiceFcm" | "pushServiceUnifiedPush"> = {
  auto: "pushServiceAuto",
  fcm: "pushServiceFcm",
  unifiedpush: "pushServiceUnifiedPush",
};

export function PushServiceSection({ onChanged }: { onChanged: () => void }) {
  const p = usePalette();
  const [setting, setSetting] = useState<PushServiceSetting>(() => store.pushService());
  const [env, setEnv] = useState(() => ({ googleServices: googleServicesAvailable(), distributors: unifiedPushDistributors(), saved: savedDistributor(), endpoint: unifiedPushEndpoint() }));
  // Back from installing a distributor: look again.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") setEnv({ googleServices: googleServicesAvailable(), distributors: unifiedPushDistributors(), saved: savedDistributor(), endpoint: unifiedPushEndpoint() });
    });
    return () => sub.remove();
  }, []);
  if (Platform.OS !== "android") return null;
  const choice = choosePushService({ setting, ...env });
  const pick = (value: PushServiceSetting) => {
    setSetting(value);
    store.setPushService(value);
    onChanged();
  };
  return (
    <View style={[local.section, { backgroundColor: p.card, borderColor: p.line }]}>
      <Text style={[styles.text, { color: p.text, fontWeight: "600" }]}>{t("pushService")}</Text>
      <View accessibilityRole="radiogroup" style={{ marginTop: 8 }}>
        {PUSH_SERVICE_SETTINGS.map((value) => (
          <Pressable key={value} accessibilityRole="radio" accessibilityState={{ checked: setting === value }} onPress={() => pick(value)} style={local.option}>
            <View style={[local.radio, { borderColor: setting === value ? p.brand : p.line }]}>{setting === value ? <View style={[local.radioDot, { backgroundColor: p.brand }]} /> : null}</View>
            <Text style={[styles.text, { color: p.text }]}>{t(LABELS[value])}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={[styles.small, { color: p.muted, marginTop: 8 }]}>
        {choice.use === "fcm"
          ? t("pushServiceUsing", { name: "Google (FCM)" })
          : choice.use === "unifiedpush"
            ? t("pushServiceUsing", { name: distributorName(choice.distributor) }) + (env.endpoint ? "" : ` – ${t("pushServiceWaiting")}`)
            : choice.hint === "noGoogle"
              ? t("pushHintNoGoogle")
              : t("pushHintInstallDistributor")}
      </Text>
      <Text style={[styles.small, { color: p.muted, marginTop: 6 }]}>{t("pushServiceText")}</Text>
    </View>
  );
}

export function CallsSection() {
  const p = usePalette();
  const [info, setInfo] = useState(() => callsPlatform());
  const refresh = useCallback(() => setInfo(callsPlatform()), []);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => s === "active" && refresh());
    return () => sub.remove();
  }, [refresh]);
  if (Platform.OS !== "android" || info.sdk < 34 || !calls.callsSeen) return null;
  return (
    <View style={[local.section, { backgroundColor: p.card, borderColor: p.line }]}>
      <Text style={[styles.text, { color: p.text, fontWeight: "600" }]}>{t("callFullScreen")}</Text>
      <Text style={[styles.small, { color: p.muted, marginTop: 6 }]}>{info.fullScreenAllowed ? t("callFullScreenOn") : t("callFullScreenText")}</Text>
      {!info.fullScreenAllowed ? <Button title={t("callFullScreenOpen")} kind="secondary" onPress={() => openFullScreenSettings()} style={{ marginTop: 12 }} /> : null}
    </View>
  );
}

// Once, when calls are first used on Android 14+ without the permission:
// whether to ask (App.tsx shows the dialog).
export function shouldAskFullScreen() {
  const info = callsPlatform();
  return fullScreenHint({ platform: Platform.OS === "ios" ? "ios" : "android", sdk: info.sdk, allowed: info.fullScreenAllowed, dismissedAt: store.fullScreenHintAt(), callsOn: calls.callsSeen });
}

const local = StyleSheet.create({
  section: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 14, marginTop: 12 },
  option: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  radioDot: { width: 10, height: 10, borderRadius: 5 },
});
