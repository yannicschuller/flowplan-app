// A sheet from the bottom over the dimmed page (the profile switcher, the
// update's progress). React Native's Modal slides everything it holds: with
// its "slide" the dimming came up from below as a dark bar. Here the page
// dims where it is and only the sheet moves. Reduced: both fade; off: both
// are simply there (src/motion.ts).
import { useContext, useEffect, useRef, useState } from "react";
import { Animated, Easing, Modal, Pressable, StyleSheet, useWindowDimensions, type StyleProp, type ViewStyle } from "react-native";
import { sheetMotion } from "../motion";
import { useMotion } from "../native/motion";
import { SheetCover } from "../ui";

export function BottomSheet({
  visible,
  onRequestClose,
  onDismiss,
  closeLabel,
  style,
  children,
}: {
  visible: boolean;
  onRequestClose: () => void;
  // iOS: the sheet is gone (the next screen may be presented now).
  onDismiss?: () => void;
  // A tap beside the sheet closes it (what the screen reader calls it);
  // without it nothing happens there.
  closeLabel?: string;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const motion = useMotion();
  const cover = useContext(SheetCover);
  const { height } = useWindowDimensions();
  const [mounted, setMounted] = useState(visible);
  const shown = useRef(new Animated.Value(0)).current;
  const motionRef = useRef(motion);
  motionRef.current = motion;
  if (visible && !mounted) setMounted(true);
  useEffect(() => {
    if (!mounted) return;
    const { duration } = sheetMotion(motionRef.current, visible);
    if (!duration) {
      shown.setValue(visible ? 1 : 0);
      if (!visible) setMounted(false);
      return;
    }
    const move = Animated.timing(shown, {
      toValue: visible ? 1 : 0,
      duration,
      easing: visible ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic),
      useNativeDriver: true,
    });
    move.start(({ finished }) => {
      if (finished && !visible) setMounted(false);
    });
    return () => move.stop();
  }, [visible, mounted, shown]);
  const slides = sheetMotion(motion, true).slides;
  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={onRequestClose} onDismiss={onDismiss} statusBarTranslucent navigationBarTranslucent>
      <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(0,0,0,0.35)", opacity: shown }]}>
        {closeLabel ? <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} onPress={onRequestClose} style={StyleSheet.absoluteFill} /> : null}
      </Animated.View>
      <Animated.View
        pointerEvents="box-none"
        style={[
          styles.holder,
          slides ? { transform: [{ translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [height, 0] }) }] } : { opacity: shown },
        ]}
      >
        <Animated.View accessibilityViewIsModal pointerEvents={visible ? "auto" : "none"} style={[styles.sheet, style]}>
          {children}
        </Animated.View>
      </Animated.View>
      {cover}
    </Modal>
  );
}

const styles = StyleSheet.create({
  holder: { flex: 1, justifyContent: "flex-end" },
  sheet: { borderTopLeftRadius: 16, borderTopRightRadius: 16, borderWidth: StyleSheet.hairlineWidth, borderBottomWidth: 0, width: "100%", maxWidth: 640, alignSelf: "center" },
});
