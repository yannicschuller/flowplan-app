// Over the window while the instance's page is on its way (src/connecting.ts,
// #203): the app's own colours (light or dark), the Flowplan mark and the
// address – never an empty, white web view. It follows the motion
// (src/motion.ts, #260): the mark moves only with "normal"; leaving, it fades out
// shortly ("normal", "reduced") or is gone at once ("off"). Switching to
// another profile (#428, src/motion.ts switchTransition) it names the
// target profile and fades in over the page that is leaving (`fadeIn`).
// The mark moves (flowplan#851, src/logo-motion.ts): "stack" at start-up,
// where it takes over from the native splash – same size, same place (the
// middle of the screen: `shift` evens out the bars above and below the
// cover), starting on the whole mark – and "flow" at every later load. With
// reduced motion it stands still. The text stays the label the screen
// reader announces; the mark is decoration. While a page takes long it offers
// what the offline screen does, "Try again" and "Switch profile" (`wayOut`,
// src/connecting.ts), below the text, which keeps its place.
import { useEffect, useRef, useState } from "react";
import { Animated, StyleSheet, Text, View } from "react-native";
import { t } from "../i18n";
import { coverAnimation, markAnimation, SPLASH_MARK_SIZE } from "../logo-motion";
import { Mark } from "../mark";
import { fadeDuration } from "../motion";
import { useMotion } from "../native/motion";
import { shortServer } from "../server";
import { Button, styles, useAnnounced, usePalette } from "../ui";

export function Connecting({
  server,
  visible,
  switchingTo = null,
  fadeIn = 0,
  started = false,
  active,
  shift = 0,
  wayOut = false,
  onRetry,
  onSwitchProfile,
}: {
  server: string;
  visible: boolean;
  switchingTo?: string | null;
  fadeIn?: number;
  // The window has shown a page before: no start-up any more.
  started?: boolean;
  // Nothing lies over the window: under the app lock or a sheet nothing is
  // said and nothing can be pressed.
  active: boolean;
  // How far below the cover's middle the screen's middle is (Shell.tsx).
  shift?: number;
  wayOut?: boolean;
  onRetry: () => void;
  onSwitchProfile: () => void;
}) {
  const p = usePalette();
  const motion = useMotion();
  const [shown, setShown] = useState(visible);
  const opacity = useRef(new Animated.Value(visible ? 1 : 0)).current;
  const motionRef = useRef(motion);
  motionRef.current = motion;
  useEffect(() => {
    if (visible) {
      opacity.stopAnimation();
      setShown(true);
      if (!fadeIn) {
        opacity.setValue(1);
        return;
      }
      // From what is shown now (0 when it was gone) to covering the window.
      const appear = Animated.timing(opacity, { toValue: 1, duration: fadeIn, useNativeDriver: true });
      appear.start();
      return () => appear.stop();
    }
    const duration = fadeDuration(motionRef.current);
    if (!duration) {
      setShown(false);
      return;
    }
    const fade = Animated.timing(opacity, { toValue: 0, duration, useNativeDriver: true });
    fade.start(({ finished }) => finished && setShown(false));
    return () => fade.stop();
    // fadeIn counts only when the cover comes, not while it stays.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, opacity]);
  // Which animation, decided when the cover comes and kept while it fades
  // out (the window counts as started by then).
  const wanted = coverAnimation(started || !!switchingTo);
  const [animation, setAnimation] = useState(wanted);
  if (visible && animation !== wanted) setAnimation(wanted);
  const label = switchingTo ? t("switchingTo", { name: switchingTo }) : t("connectingTo", { server: shortServer(server) });
  useAnnounced(visible && active && label);
  // How high the cover, the text and the buttons are. The buttons start where
  // the text ends (`below`); where they do not fit there (a phone in
  // landscape, large type) the whole moves up.
  const [room, setRoom] = useState(0);
  const [text, setText] = useState(0);
  const [ways, setWays] = useState(0);
  if (!shown) return null;
  const startUp = animation === "stack";
  const size = startUp ? SPLASH_MARK_SIZE : 64;
  const below = startUp ? room / 2 + shift + size / 2 + text : (room + size + text) / 2;
  const lift = wayOut ? Math.max(0, below + ways - room) : 0;
  return (
    <Animated.View
      pointerEvents={visible ? "auto" : "none"}
      style={[StyleSheet.absoluteFill, { opacity, backgroundColor: p.background, alignItems: "center", justifyContent: "center", padding: 24 }]}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? "auto" : "no-hide-descendants"}
      onLayout={(event) => setRoom(event.nativeEvent.layout.height)}
    >
      {/* Wherever a finger of a screen reader's user lands; the buttons lie above it. */}
      <View style={StyleSheet.absoluteFill} accessibilityRole="progressbar" accessible accessibilityLabel={label} />
      <View style={[cover.column, { transform: [{ translateY: (startUp ? shift : 0) - lift }] }]}>
        <Mark size={size} animation={markAnimation(motion, animation)} />
        <View style={startUp ? cover.below : cover.after} onLayout={(event) => setText(event.nativeEvent.layout.height)} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {switchingTo ? (
            <Text style={[styles.title, styles.centered, { color: p.text, marginBottom: 0, maxWidth: 420 }]} numberOfLines={2}>
              {switchingTo}
            </Text>
          ) : null}
          <Text style={[styles.text, styles.centered, { color: p.muted, marginTop: switchingTo ? 12 : 0, maxWidth: 420 }]} numberOfLines={3}>
            {t("connectingTo", { server: shortServer(server) })}
          </Text>
        </View>
      </View>
      {/* In the cover, not hanging out of the column: there TalkBack would not
          find them under the finger (Android looks within a parent's bounds). */}
      {wayOut ? <WayOut top={below - lift} disabled={!active} onRetry={onRetry} onSwitchProfile={onSwitchProfile} onHeight={setWays} /> : null}
    </Animated.View>
  );
}

// They come softly: of a page that arrives in that moment one sees no
// buttons flash. A screen reader says that they are there.
function WayOut({ top, disabled, onRetry, onSwitchProfile, onHeight }: { top: number; disabled: boolean; onRetry: () => void; onSwitchProfile: () => void; onHeight: (height: number) => void }) {
  const motion = useMotion();
  useAnnounced(!disabled && `${t("retry")}, ${t("switchProfile")}`);
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const appear = Animated.timing(opacity, { toValue: 1, duration: fadeDuration(motion), useNativeDriver: true });
    appear.start();
    return () => appear.stop();
    // Once, as it comes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opacity]);
  return (
    <Animated.View style={[cover.ways, { top, opacity }]} onLayout={(event) => onHeight(event.nativeEvent.layout.height)}>
      <Button title={t("retry")} kind="secondary" disabled={disabled} onPress={onRetry} />
      <Button title={t("switchProfile")} kind="secondary" disabled={disabled} onPress={onSwitchProfile} />
    </Animated.View>
  );
}

const cover = StyleSheet.create({
  column: { alignItems: "center", alignSelf: "stretch" },
  // At start-up the mark alone sits in the middle, as on the splash; the
  // text hangs below it without moving it.
  below: { position: "absolute", top: "100%", left: 0, right: 0, alignItems: "center", paddingTop: 28 },
  // As wide as the cover allows, so that a long address breaks.
  after: { alignItems: "center", alignSelf: "stretch", paddingTop: 28 },
  ways: { position: "absolute", left: 24, right: 24, flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 10, paddingTop: 22, paddingBottom: 12 },
});
