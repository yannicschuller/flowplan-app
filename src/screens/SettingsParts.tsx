// The parts the pages of the app settings are made of (Settings.tsx,
// SettingsPages.tsx, flowplan#1756): a heading, a card with its rows and the
// lines between them, the small text below a card, and the rows – one that
// opens a page, one with a switch.
import { Children, Fragment, type ReactNode, type Ref } from "react";
import { Pressable, StyleSheet, Switch, Text, useWindowDimensions, View, type HostInstance, type ViewStyle } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import type { SettingsPage } from "../settings-pages";
import { styles, useAnnounced, usePalette } from "../ui";

export function Heading({ children, plain = false }: { children: ReactNode; plain?: boolean }) {
  const p = usePalette();
  return (
    <Text accessibilityRole="header" style={[partStyles.heading, plain ? null : partStyles.capitals, { color: p.muted }]}>
      {children}
    </Text>
  );
}

// Each child is a row; `inset`: where the lines between them start.
export function Card({ children, inset = 16, style }: { children: ReactNode; inset?: number; style?: ViewStyle }) {
  const p = usePalette();
  return (
    <View style={[partStyles.card, { backgroundColor: p.card, borderColor: p.line }, style]}>
      {Children.toArray(children).map((child, index) => (
        <Fragment key={index}>
          {index ? <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: p.line, marginLeft: inset }} /> : null}
          {child}
        </Fragment>
      ))}
    </View>
  );
}

// live: a message, said by the screen reader when it appears.
export function Foot({ children, selectable, error = false, live = false }: { children: ReactNode; selectable?: boolean; error?: boolean; live?: boolean }) {
  const p = usePalette();
  useAnnounced(live && typeof children === "string" && children);
  return (
    <Text selectable={selectable} style={[styles.small, partStyles.foot, { color: error ? p.error : p.muted }]}>
      {children}
    </Text>
  );
}

// A row with something at its right (a switch, a word).
export function Row({ title, children }: { title: string; children?: ReactNode }) {
  const p = usePalette();
  return (
    <View style={partStyles.row}>
      <Text style={[styles.text, partStyles.grow, { color: p.text }]}>{title}</Text>
      {children}
    </View>
  );
}

export function SwitchRow({
  title,
  text,
  icon,
  lead,
  value,
  disabled,
  onChange,
}: {
  title: string;
  text?: string;
  icon?: ReactNode;
  lead?: ReactNode;
  value: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  const p = usePalette();
  return (
    <View style={partStyles.row}>
      {icon}
      {lead}
      <View style={partStyles.grow}>
        <Text style={[styles.text, { color: p.text }]}>{title}</Text>
        {text ? <Text style={[styles.small, { color: p.muted, marginTop: 2 }]}>{text}</Text> : null}
      </View>
      <Switch value={value} disabled={disabled} onValueChange={onChange} trackColor={{ true: p.brand }} accessibilityLabel={title} accessibilityHint={text} />
    </View>
  );
}

// Opens a page, its state at the right – below the title once the system's
// text is large, so neither is squeezed.
export function PageRow({ ref, icon, title, value, onPress }: { ref?: Ref<HostInstance>; icon: ReactNode; title: string; value: string; onPress: () => void }) {
  const p = usePalette();
  const large = useWindowDimensions().fontScale > 1.3;
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityValue={value ? { text: value } : undefined}
      onPress={onPress}
      style={({ pressed }) => [partStyles.row, { opacity: pressed ? 0.6 : 1 }]}
    >
      {icon}
      <View style={[partStyles.grow, large ? null : partStyles.line]}>
        <Text style={[styles.text, { color: p.text, flexShrink: 1 }]}>{title}</Text>
        {value ? <Text style={[styles.text, { color: p.muted, flexShrink: 1 }]}>{value}</Text> : null}
      </View>
      <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
        <Path d="M9 5l7 7-7 7" stroke={p.muted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </Pressable>
  );
}

// A row that does something itself, in the accent colour.
export function ActionRow({ title, onPress }: { title: string; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [partStyles.row, { opacity: pressed ? 0.6 : 1 }]}>
      <Text style={[styles.text, partStyles.grow, { color: p.brand, fontWeight: "600" }]}>{title}</Text>
    </Pressable>
  );
}

export function BackIcon({ android }: { android: boolean }) {
  const p = usePalette();
  return (
    <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
      <Path d={android ? "M20 12H5M11 5l-7 7 7 7" : "M15 5l-7 7 7 7"} stroke={android ? p.text : p.brand} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

// The rows' line icons on a 24-unit grid.
export function RowIcon({ name }: { name: SettingsPage | "lock" }) {
  const p = usePalette();
  const line = { stroke: p.brand, strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" } as const;
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      {name === "notifications" ? <Path {...line} d="M6 16v-5a6 6 0 0 1 12 0v5l1.500 2h-15zM10 21h4" /> : null}
      {name === "calendars" ? (
        <>
          <Rect {...line} x={4} y={5} width={16} height={15} rx={3} />
          <Path {...line} d="M4 10h16M8.500 3v4M15.500 3v4" />
        </>
      ) : null}
      {name === "widgets" ? [4, 13].flatMap((x) => [4, 13].map((y) => <Rect key={`${x}-${y}`} {...line} x={x} y={y} width={7} height={7} rx={2} />)) : null}
      {name === "offline" ? <Path {...line} d="M12 4v10M8 10.500l4 4 4-4M5 17v1.500A1.500 1.500 0 0 0 6.500 20h11a1.500 1.500 0 0 0 1.500-1.500V17" /> : null}
      {name === "lock" ? (
        <>
          <Rect {...line} x={5} y={11} width={14} height={9} rx={2.5} />
          <Path {...line} d="M8 11V8a4 4 0 0 1 8 0v3" />
        </>
      ) : null}
      {name === "updates" ? <Path {...line} d="M12 4l2.500 5.100 5.500.8-4 3.900.950 5.500L12 16.700l-4.950 2.600L8 13.800 4 9.900l5.500-.8z" /> : null}
      {name === "advanced" ? (
        <>
          <Path {...line} d="M4 8h9.500M18.500 8H20M4 16h1.500M10.500 16H20" />
          <Circle {...line} cx={16} cy={8} r={2.5} />
          <Circle {...line} cx={8} cy={16} r={2.5} />
        </>
      ) : null}
    </Svg>
  );
}

export const partStyles = StyleSheet.create({
  heading: { fontSize: 13, lineHeight: 18, fontWeight: "600", marginTop: 20, marginBottom: 8, marginHorizontal: 4 },
  capitals: { textTransform: "uppercase", letterSpacing: 0.4 },
  card: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  padded: { padding: 16 },
  gap: { marginTop: 16 },
  foot: { marginTop: 8, marginHorizontal: 4 },
  row: { flexDirection: "row", alignItems: "center", minHeight: 50, paddingHorizontal: 16, paddingVertical: 9, gap: 12 },
  grow: { flex: 1, minWidth: 0 },
  line: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
});
