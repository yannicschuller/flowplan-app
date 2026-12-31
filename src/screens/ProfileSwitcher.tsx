// The profile switcher (profile-picker.ts): the app's own sheet of its
// profiles – a bottom sheet on the phone, a form sheet on the iPad. Each
// profile with its name and address, the active one checked (ProfileList,
// as in the app settings); tapping another one switches exactly as
// everywhere else (App.tsx switchTo). Below: add a profile (the profile
// screen) and manage them (the app settings). Opened from Flowplan's
// "Instanz wechseln …", a long press on the account row, the icon's quick
// action and ⇧⌘P; the page learns nothing of it. Another profile can be
// removed here (#651: long press, swipe on iOS, the screen reader's action;
// confirmed first – App.tsx removeOther), the active one in the settings.
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { t } from "../i18n";
import type { ProfileState } from "../profiles";
import { Button, SheetBody, usePalette } from "../ui";
import { modalAnimation } from "../motion";
import { useMotion } from "../native/motion";
import { BottomSheet } from "./BottomSheet";
import { ProfileList } from "./Profiles";

export function ProfileSwitcher({
  visible,
  profiles,
  onSwitch,
  onRemove,
  onAdd,
  onManage,
  onClose,
  onDismiss,
}: {
  visible: boolean;
  profiles: ProfileState;
  onSwitch: (id: string) => void;
  // A profile that is not active, confirmed.
  onRemove: (id: string) => void;
  onAdd: () => void;
  onManage: () => void;
  onClose: () => void;
  // iOS: the sheet is gone (the next screen may be presented now).
  onDismiss: () => void;
}) {
  const p = usePalette();
  const motion = useMotion();
  const insets = useSafeAreaInsets();
  const pad = Platform.OS === "ios" && Platform.isPad;

  const content = (
    <>
      <View style={sheetStyles.bar}>
        <Text accessibilityRole="header" style={[sheetStyles.title, { color: p.text }]}>
          {t("switchProfile")}
        </Text>
        <Pressable accessibilityRole="button" onPress={onClose} style={sheetStyles.done}>
          <Text style={[sheetStyles.doneText, { color: p.brand }]}>{t("done")}</Text>
        </Pressable>
      </View>
      <ScrollView style={sheetStyles.scroll} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 8 }}>
        <ProfileList profiles={profiles.profiles} active={profiles.active} onSwitch={onSwitch} onRemove={onRemove} />
      </ScrollView>
      <View style={[sheetStyles.actions, { paddingBottom: (pad ? 16 : insets.bottom) + 12 }]}>
        <Button title={t("switcherAdd")} kind="secondary" onPress={onAdd} />
        <Button title={t("switcherManage")} kind="secondary" onPress={onManage} />
      </View>
    </>
  );

  // iPad: a form sheet in the middle of the window.
  if (pad)
    return (
      <Modal visible={visible} animationType={modalAnimation(motion)} presentationStyle="formSheet" onRequestClose={onClose} onDismiss={onDismiss}>
        <SheetBody style={{ backgroundColor: p.background, paddingTop: 14 }}>{content}</SheetBody>
      </Modal>
    );
  // Phone: a sheet from the bottom over the dimmed page; a tap beside it closes.
  return (
    <BottomSheet
      visible={visible}
      onRequestClose={onClose}
      onDismiss={onDismiss}
      closeLabel={t("done")}
      style={{ backgroundColor: p.background, borderColor: p.line, paddingTop: 8, paddingLeft: insets.left, paddingRight: insets.right, maxHeight: "85%" }}
    >
      <View style={[sheetStyles.grabber, { backgroundColor: p.line }]} />
      {content}
    </BottomSheet>
  );
}

const sheetStyles = StyleSheet.create({
  grabber: { width: 36, height: 5, borderRadius: 3, alignSelf: "center", marginBottom: 6 },
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingBottom: 4 },
  title: { fontSize: 17, fontWeight: "700" },
  done: { minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  doneText: { fontSize: 17, fontWeight: "600" },
  scroll: { flexGrow: 0 },
  actions: { paddingHorizontal: 16, paddingTop: 12, gap: 10 },
});
