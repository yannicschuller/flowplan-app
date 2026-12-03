// The Flowplan mark, drawn (not the splash picture) so its three parts can
// move: the tile, the plan and the two layers (flowplan#851, the geometry of
// components/brand-mark.tsx in the web app, viewBox 0 0 32 32). Each moving
// part is its own layer in an Animated.View, so opacity and offset run on
// the native driver; the keyframes are in src/logo-motion.ts. Without an
// animation (reduced motion) it is the still mark, as on the splash.
import { useEffect, useId, useMemo, useRef } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";
import { CYCLE_MS, partPhase, STILL_OPACITY, TRACKS, type MarkAnimation, type MarkPart } from "./logo-motion";

const PLAN = "M16 6.8 25.2 11.4 16 16 6.8 11.4Z";
const LAYERS: Record<"l1" | "l2", string> = { l1: "M6.8 16 16 20.6 25.2 16", l2: "M6.8 20.6 16 25.2 25.2 20.6" };

function PartSvg({ part, size }: { part: MarkPart; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32">
      {part === "plan" ? (
        <Path d={PLAN} fill="#fff" />
      ) : (
        <Path d={LAYERS[part]} fill="none" stroke="#fff" strokeWidth={2.3} strokeLinecap="round" strokeLinejoin="round" />
      )}
    </Svg>
  );
}

export function Mark({ size, animation }: { size: number; animation: MarkAnimation | null }) {
  const gradient = `mark${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const clock = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!animation) return;
    clock.setValue(0);
    const loop = Animated.loop(Animated.timing(clock, { toValue: 1, duration: CYCLE_MS[animation], easing: Easing.linear, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [animation, clock]);

  const styles = useMemo(() => {
    const parts: MarkPart[] = ["plan", "l1", "l2"];
    return Object.fromEntries(
      parts.map((part) => {
        if (!animation) return [part, { opacity: STILL_OPACITY[part] }];
        const track = TRACKS[animation][part];
        // The part's own phase: the clock shifted by the start and its delay
        // (partPhase), wrapped to 0…1.
        const offset = partPhase(track, 0, animation);
        const phase = Animated.modulo(Animated.add(clock, offset), 1);
        const easing = Easing.bezier(...track.easing);
        const opacity = phase.interpolate({ inputRange: [...track.at], outputRange: [...track.opacity], easing });
        const translateY = phase.interpolate({ inputRange: [...track.at], outputRange: track.y.map((y) => (y * size) / 32), easing });
        return [part, { opacity, transform: [{ translateY }] }];
      }),
    ) as Record<MarkPart, object>;
  }, [animation, clock, size]);

  return (
    <View style={{ width: size, height: size }} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={size} height={size} viewBox="0 0 32 32">
        <Defs>
          <LinearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor="#4146e6" />
            <Stop offset="1" stopColor="#6a3fe0" />
          </LinearGradient>
        </Defs>
        <Rect width="32" height="32" rx="9" fill={`url(#${gradient})`} />
      </Svg>
      {(["plan", "l1", "l2"] as const).map((part) => (
        <Animated.View key={part} style={[StyleSheet.absoluteFill, styles[part]]}>
          <PartSvg part={part} size={size} />
        </Animated.View>
      ))}
    </View>
  );
}
