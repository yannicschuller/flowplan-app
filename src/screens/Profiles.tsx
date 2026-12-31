// The saved instances as a list: tap to switch, the active one marked, each
// with its colour dot (profiles.ts → profileColor; widgets can take it). In
// the app settings each one can be renamed in place and get another colour.
// In the profile switcher (#651) every other profile can be removed: a long
// press opens its menu (both systems), on iOS a swipe to the left shows
// "Remove", and screen readers have it as an action of the row – each asks
// first (confirmRemoval). The active profile is removed in the app settings.
import { useRef, useState, type ReactNode } from "react";
import { ActionSheetIOS, Alert, Animated, PanResponder, Platform, Pressable, StyleSheet, Text, TextInput, useColorScheme, useWindowDimensions, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { t } from "../i18n";
import { PROFILE_COLOR_NAMES, PROFILE_COLORS, profileColor, profileLabel, type Profile, type ProfileColor } from "../profiles";
import { shortServer } from "../server";
import { store } from "../store";
import { styles, usePalette } from "../ui";

const COLOR_LABELS: Record<ProfileColor, Parameters<typeof t>[0]> = {
  indigo: "colorIndigo",
  blue: "colorBlue",
  teal: "colorTeal",
  green: "colorGreen",
  amber: "colorAmber",
  orange: "colorOrange",
  red: "colorRed",
  pink: "colorPink",
  violet: "colorViolet",
  slate: "colorSlate",
};

export function ProfileList({
  profiles,
  active,
  onSwitch,
  onRename,
  onColor,
  onRemove,
  onAdd,
}: {
  profiles: Profile[];
  active: string | null;
  onSwitch: (id: string) => void;
  onRename?: (id: string, name: string) => void;
  onColor?: (id: string, color: ProfileColor | null) => void;
  // A profile that is not active, confirmed (confirmRemoval).
  onRemove?: (id: string) => void;
  // A last row "Add profile" (the app settings).
  onAdd?: () => void;
}) {
  const p = usePalette();
  const dark = useColorScheme() === "dark";
  // The system's text is large: names and addresses wrap, "Rename" goes
  // below them.
  const large = useWindowDimensions().fontScale > 1.3;
  const [editing, setEditing] = useState<string | null>(null);
  const [coloring, setColoring] = useState<string | null>(null);
  const [name, setName] = useState("");
  const state = { profiles, active };
  const colorOf = (id: string) => profileColor(state, id, store.instanceAccent(id));
  const tone = (color: ProfileColor) => PROFILE_COLORS[color][dark ? "dark" : "light"];

  const save = (id: string) => {
    onRename?.(id, name);
    setEditing(null);
  };
  const remove = (profile: Profile) => confirmRemoval(profile, () => onRemove?.(profile.id));
  // The long press: the row's menu – switch to it or remove it.
  const menu = (profile: Profile) => {
    if (Platform.OS === "ios")
      ActionSheetIOS.showActionSheetWithOptions(
        { title: profileLabel(profile), options: [t("switchProfile"), t("removeProfile"), t("cancel")], destructiveButtonIndex: 1, cancelButtonIndex: 2 },
        (index) => {
          if (index === 0) onSwitch(profile.id);
          else if (index === 1) remove(profile);
        },
      );
    else
      Alert.alert(profileLabel(profile), undefined, [
        { text: t("cancel"), style: "cancel" },
        { text: t("removeProfile"), style: "destructive", onPress: () => remove(profile) },
        { text: t("switchProfile"), onPress: () => onSwitch(profile.id) },
      ]);
  };

  return (
    <View style={[listStyles.list, { borderColor: p.line, backgroundColor: p.card }]}>
      {profiles.map((profile, index) => {
        const isActive = profile.id === active;
        const color = colorOf(profile.id);
        const border = index ? { borderTopWidth: StyleSheet.hairlineWidth, borderColor: p.line } : null;
        if (editing === profile.id)
          return (
            <View key={profile.id} style={[listStyles.row, border]}>
              <TextInput
                value={name}
                onChangeText={setName}
                onSubmitEditing={() => save(profile.id)}
                autoFocus
                maxLength={60}
                returnKeyType="done"
                accessibilityLabel={t("nameLabel")}
                style={[styles.input, listStyles.edit, { color: p.text, borderColor: p.brand }]}
              />
              <Pressable accessibilityRole="button" onPress={() => save(profile.id)} style={listStyles.save}>
                <Text style={[listStyles.action, { color: p.brand }]}>{t("save")}</Text>
              </Pressable>
            </View>
          );
        const removable = !!onRemove && !isActive;
        const rename = onRename ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t("rename")}: ${profile.name}`}
            hitSlop={10}
            onPress={() => {
              setName(profile.name);
              setEditing(profile.id);
            }}
            style={large ? { alignSelf: "flex-start", marginTop: 6 } : null}
          >
            <Text style={[listStyles.action, { color: p.brand }, large ? { paddingHorizontal: 0 } : null]}>{t("rename")}</Text>
          </Pressable>
        ) : null;
        const row = (
          <View style={[listStyles.row, { backgroundColor: p.card }]}>
            {onColor ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${t("profileColor")}: ${t(COLOR_LABELS[color])}`}
                accessibilityState={{ expanded: coloring === profile.id }}
                hitSlop={10}
                onPress={() => setColoring(coloring === profile.id ? null : profile.id)}
                style={listStyles.dotTarget}
              >
                <View style={[listStyles.dot, { backgroundColor: tone(color) }]} />
              </Pressable>
            ) : (
              <View style={listStyles.dotTarget} accessibilityElementsHidden importantForAccessibility="no">
                <View style={[listStyles.dot, { backgroundColor: tone(color) }]} />
              </View>
            )}
            <View style={listStyles.main}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: isActive }}
                accessibilityHint={isActive ? undefined : t("switchProfile")}
                accessibilityActions={removable ? [{ name: "activate" }, { name: "remove", label: t("removeProfile") }] : undefined}
                onAccessibilityAction={
                  removable
                    ? (event) => {
                        if (event.nativeEvent.actionName === "activate") onSwitch(profile.id);
                        else if (event.nativeEvent.actionName === "remove") remove(profile);
                      }
                    : undefined
                }
                onPress={() => onSwitch(profile.id)}
                onLongPress={removable ? () => menu(profile) : undefined}
                style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
              >
                <Text numberOfLines={large ? undefined : 1} style={[styles.text, { color: p.text, fontWeight: "600" }]}>
                  {profile.name}
                </Text>
                <Text numberOfLines={large ? undefined : 1} style={[styles.small, { color: p.muted }]}>
                  {shortServer(profile.server)}
                  {isActive ? ` · ${t("active")}` : ""}
                </Text>
              </Pressable>
              {large ? rename : null}
            </View>
            {isActive ? <Text aria-hidden style={[listStyles.check, { color: p.brand }]}>✓</Text> : null}
            {large ? null : rename}
          </View>
        );
        return (
          <View key={profile.id} style={border}>
            {removable && Platform.OS === "ios" ? (
              <SwipeToRemove label={`${t("remove")}: ${profile.name}`} onRemove={() => remove(profile)}>
                {row}
              </SwipeToRemove>
            ) : (
              row
            )}
            {onColor && coloring === profile.id ? (
              <View style={listStyles.palette} accessibilityRole="radiogroup" accessibilityLabel={t("profileColor")}>
                {PROFILE_COLOR_NAMES.map((option) => (
                  <Pressable
                    key={option}
                    accessibilityRole="radio"
                    accessibilityLabel={t(COLOR_LABELS[option])}
                    accessibilityState={{ checked: option === color }}
                    onPress={() => {
                      onColor(profile.id, option);
                      setColoring(null);
                    }}
                    style={[listStyles.swatch, { borderColor: option === color ? p.text : "transparent" }]}
                  >
                    <View style={[listStyles.swatchDot, { backgroundColor: tone(option) }]} />
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
        );
      })}
      {onAdd ? (
        <Pressable
          accessibilityRole="button"
          onPress={onAdd}
          style={({ pressed }) => [listStyles.row, listStyles.add, { borderColor: p.line, opacity: pressed ? 0.6 : 1 }]}
        >
          <View style={listStyles.dotTarget}>
            <Svg width={20} height={20} viewBox="0 0 24 24">
              <Path d="M12 5v14M5 12h14" stroke={p.brand} strokeWidth={2.2} strokeLinecap="round" />
            </Svg>
          </View>
          <Text style={[styles.text, listStyles.main, { color: p.brand, fontWeight: "600" }]}>{t("addProfile")}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

// Asks before a profile that is not active goes (#651): this device is
// signed out of its instance and what the app keeps of it here goes; the
// data on the server stays.
export function confirmRemoval(profile: Profile, onConfirm: () => void) {
  Alert.alert(t("removeProfileTitle"), t("removeOtherConfirm", { server: shortServer(profile.server), name: profile.name }), [
    { text: t("cancel"), style: "cancel" },
    { text: t("removeProfile"), style: "destructive", onPress: onConfirm },
  ]);
}

// iOS: a swipe to the left shows "Remove" behind the row, as in Apple's
// lists; a tap on it asks (confirmRemoval), one on the row closes it. Only
// sideways moves are taken – the list keeps scrolling.
const ACTION_WIDTH = 92;
function SwipeToRemove({ label, onRemove, children }: { label: string; onRemove: () => void; children: ReactNode }) {
  const p = usePalette();
  const offset = useRef(new Animated.Value(0)).current;
  const open = useRef(false);
  const [opened, setOpened] = useState(false);
  const settle = (to: number) => {
    open.current = to !== 0;
    setOpened(open.current);
    Animated.spring(offset, { toValue: to, useNativeDriver: true, bounciness: 0, speed: 20 }).start();
  };
  const responder = useRef(
    PanResponder.create({
      // Captured: the row's buttons got the touch first and give it up.
      onMoveShouldSetPanResponderCapture: (_, g) => Math.abs(g.dx) > 12 && Math.abs(g.dx) > 2 * Math.abs(g.dy),
      onPanResponderTerminationRequest: () => false,
      onPanResponderMove: (_, g) => offset.setValue(Math.max(-ACTION_WIDTH * 1.4, Math.min(0, (open.current ? -ACTION_WIDTH : 0) + g.dx))),
      onPanResponderRelease: (_, g) => settle((open.current ? -ACTION_WIDTH : 0) + g.dx < -ACTION_WIDTH / 2 || g.vx < -0.5 ? -ACTION_WIDTH : 0),
      onPanResponderTerminate: () => settle(open.current ? -ACTION_WIDTH : 0),
    }),
  ).current;
  return (
    <View style={swipeStyles.frame}>
      <Pressable
        // Screen readers use the row's own action instead.
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        accessibilityLabel={label}
        onPress={() => {
          settle(0);
          onRemove();
        }}
        style={[swipeStyles.action, { backgroundColor: p.error }]}
      >
        <Text style={[swipeStyles.actionText, { color: p.onError }]}>{t("remove")}</Text>
      </Pressable>
      <Animated.View {...responder.panHandlers} style={{ transform: [{ translateX: offset }] }}>
        {children}
        {/* Open: a tap on the row closes it (and does not switch). */}
        {opened ? <Pressable accessibilityElementsHidden importantForAccessibility="no-hide-descendants" onPress={() => settle(0)} style={StyleSheet.absoluteFill} /> : null}
      </Animated.View>
    </View>
  );
}

const swipeStyles = StyleSheet.create({
  frame: { overflow: "hidden" },
  action: { position: "absolute", top: 0, bottom: 0, right: 0, width: ACTION_WIDTH, alignItems: "center", justifyContent: "center" },
  actionText: { fontSize: 15, fontWeight: "600" },
});

const listStyles = StyleSheet.create({
  list: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 10, minHeight: 56, gap: 10 },
  add: { minHeight: 48, borderTopWidth: StyleSheet.hairlineWidth },
  main: { flex: 1, minWidth: 0 },
  check: { fontSize: 18, fontWeight: "700" },
  action: { fontSize: 15, fontWeight: "600", padding: 4 },
  save: { minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" },
  edit: { flex: 1, paddingVertical: 8 },
  dotTarget: { width: 24, height: 24, alignItems: "center", justifyContent: "center" },
  dot: { width: 14, height: 14, borderRadius: 7 },
  palette: { flexDirection: "row", flexWrap: "wrap", paddingHorizontal: 12, paddingBottom: 12, gap: 4 },
  swatch: { width: 44, height: 44, borderRadius: 22, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  swatchDot: { width: 28, height: 28, borderRadius: 14 },
});
