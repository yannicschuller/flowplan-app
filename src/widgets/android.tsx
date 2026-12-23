// Android: the home screen widgets, drawn from React into RemoteViews by
// react-native-android-widget. Android asks for them in the background (when
// a widget is added, every 30 minutes, on resize); the handler then reads the
// summary fresh from the instance when it can.
import { FlexWidget, SvgWidget, TextWidget, type WidgetTaskHandlerProps } from "react-native-android-widget";
import type { InboxWidgetProps, TasksWidgetProps } from "../summary";
import { adminStatusLayout, type AdminLiveProps, type AdminStatusProps, type AdminStorageProps, type Freshness } from "../admin";
import { materialColors, widgetRadii } from "../../modules/flowplan-android/src";
import { accentThemes, materialThemes, type Themes } from "../android/theme";
import { iconSvg, type IconName } from "./android-icons";
import { FLOWPLAN_ACCENT, STATUS_COLORS, WIDGET_SURFACE, type Accent } from "./suite";

export type Theme = { background: string; text: string; muted: string; brand: string; late: string; line: string; warn: string; ok: string };
// The one palette of every widget (suite.ts, flowplan#1147).
export const LIGHT: Theme = { background: WIDGET_SURFACE.light, text: "#1d1b22", muted: "#6b6876", brand: FLOWPLAN_ACCENT.light, late: STATUS_COLORS.late.light, line: "#ebe8f2", warn: STATUS_COLORS.warn.light, ok: STATUS_COLORS.good.light };
export const DARK: Theme = { background: WIDGET_SURFACE.dark, text: "#f2f0f7", muted: "#a19dad", brand: FLOWPLAN_ACCENT.dark, late: STATUS_COLORS.late.dark, line: "#2a2832", warn: STATUS_COLORS.warn.dark, ok: STATUS_COLORS.good.dark };
// Android 12+: the system's Material You colours instead (android/theme.ts).
export const widgetThemes = () => materialThemes(materialColors(), { light: LIGHT, dark: DARK });
type Hex = `#${string}`;
export const hex = (value: string) => value as Hex;

// The widgets from before the suite (flowplan#1147: no longer offered, kept
// for the home screens they are on) in the suite's look: the instance's
// colour from the summary's theme (none: Flowplan's), the launcher's corner
// radius, a symbol in the header, vector symbols instead of glyphs.
const legacyThemes = (accent?: Accent | null): Themes => accentThemes(accent ?? FLOWPLAN_ACCENT, { light: LIGHT, dark: DARK });
const radius = () => {
  const radii = widgetRadii();
  return radii && radii.background > 0 ? Math.min(40, radii.background) : 24;
};
function Symbol({ name, color, size = 16, style }: { name: IconName; color: string; size?: number; style?: Record<string, unknown> }) {
  return <SvgWidget svg={iconSvg(name, color)} style={{ width: size, height: size, ...(style ?? {}) }} />;
}
function Title({ icon, title, theme }: { icon: IconName; title: string; theme: Theme }) {
  return (
    <FlexWidget style={{ flexDirection: "row", alignItems: "center", height: 20 }}>
      <Symbol name={icon} color={theme.brand} style={{ marginRight: 6 }} />
      <TextWidget text={title} maxLines={1} style={{ fontSize: 13, fontWeight: "600", color: hex(theme.brand) }} />
    </FlexWidget>
  );
}

// The quiet footer: when the numbers came from the instance ("Updated
// 14:05"; Android cannot count "12 min ago" on without drawing again),
// older than an hour with a warning ("⚠ As of 01:10"). A function, not a
// component: it may be missing (see android-suite.tsx, flowplan#1634).
function freshness(fresh: Freshness | undefined, theme: Theme, small = false) {
  if (!fresh) return null;
  const old = Date.now() - fresh.at > 3_600_000;
  // Small widgets: only the warning (as the configurable ones and iOS).
  if (small && !old) return null;
  return (
    <FlexWidget style={{ flexDirection: "row", alignItems: "center", marginTop: 8 }}>
      {old ? <Symbol name="warn" color={theme.warn} size={12} style={{ marginRight: 4 }} /> : null}
      <TextWidget text={old ? fresh.asOf : fresh.updatedAt} maxLines={1} style={{ fontSize: 11, color: hex(theme.muted) }} />
    </FlexWidget>
  );
}

function TasksView({ props, theme, rows }: { props: TasksWidgetProps; theme: Theme; rows: number }) {
  const items = props.items.slice(0, rows);
  return (
    <FlexWidget
      clickAction="OPEN_URI"
      clickActionData={{ uri: props.url }}
      style={{
        height: "match_parent",
        width: "match_parent",
        flexDirection: "column",
        padding: 16,
        backgroundColor: hex(theme.background),
        borderRadius: radius(),
      }}
    >
      <FlexWidget style={{ flexDirection: "row", width: "match_parent", alignItems: "center" }}>
        <Title icon="checklist" title={props.title} theme={theme} />
        <FlexWidget style={{ flex: 1 }} />
        {props.signedIn ? (
          <TextWidget
            text={props.unreadLabel}
            clickAction="OPEN_URI"
            clickActionData={{ uri: props.inboxUrl }}
            style={{ fontSize: 12, color: hex(theme.muted) }}
          />
        ) : null}
      </FlexWidget>
      <TextWidget text={props.headline} maxLines={1} truncate="END" style={{ fontSize: 18, fontWeight: "700", color: hex(theme.text), marginTop: 4 }} />
      {props.detail ? <TextWidget text={props.detail} style={{ fontSize: 12, fontWeight: "500", color: hex(theme.late) }} /> : null}
      {props.signedIn && !items.length ? (
        <TextWidget text={props.empty} style={{ fontSize: 13, color: hex(theme.muted), marginTop: 6 }} />
      ) : null}
      {items.map((item, index) => (
        <FlexWidget
          key={index}
          clickAction="OPEN_URI"
          clickActionData={{ uri: item.url }}
          style={{ flexDirection: "row", width: "match_parent", alignItems: "center", marginTop: 6 }}
        >
          <Symbol name="circle" color={theme.muted} size={14} style={{ marginRight: 8 }} />
          <FlexWidget style={{ flex: 1 }}>
            <TextWidget text={item.text} maxLines={1} truncate="END" style={{ fontSize: 13, color: hex(theme.text) }} />
          </FlexWidget>
          {item.due ? (
            <TextWidget text={item.due} style={{ fontSize: 11, fontWeight: "500", color: hex(item.late ? theme.late : theme.muted), marginLeft: 6 }} />
          ) : null}
        </FlexWidget>
      ))}
      <FlexWidget style={{ flex: 1 }} />
      {props.timer ? (
        <FlexWidget
          clickAction="OPEN_URI"
          clickActionData={{ uri: props.timer.url }}
          style={{ flexDirection: "row", width: "match_parent", alignItems: "center", borderTopWidth: 1, borderColor: hex(theme.line), paddingTop: 6 }}
        >
          <Symbol name="timer" color={theme.brand} size={14} style={{ marginRight: 8 }} />
          <FlexWidget style={{ flex: 1 }}>
            <TextWidget text={props.timer.title} maxLines={1} truncate="END" style={{ fontSize: 12, color: hex(theme.text) }} />
          </FlexWidget>
        </FlexWidget>
      ) : null}
      {props.signedIn ? freshness(props.fresh, theme) : null}
    </FlexWidget>
  );
}

function InboxView({ props, theme }: { props: InboxWidgetProps; theme: Theme }) {
  return (
    <FlexWidget
      clickAction="OPEN_URI"
      clickActionData={{ uri: props.url }}
      style={{
        height: "match_parent",
        width: "match_parent",
        flexDirection: "column",
        padding: 16,
        backgroundColor: hex(theme.background),
        borderRadius: radius(),
      }}
    >
      <Title icon="tray" title={props.title} theme={theme} />
      <FlexWidget style={{ flex: 1 }} />
      {props.signedIn ? <TextWidget text={String(props.count)} style={{ fontSize: 40, fontWeight: "700", color: hex(theme.text) }} /> : null}
      <TextWidget text={props.label} maxLines={2} style={{ fontSize: 13, color: hex(theme.muted) }} />
    </FlexWidget>
  );
}

// ---- Administrators' widgets (admin.ts): simpler than on iOS ----

const frame = (theme: Theme) =>
  ({ height: "match_parent", width: "match_parent", flexDirection: "column", padding: 16, backgroundColor: hex(theme.background), borderRadius: 22 }) as const;

function Closed({ title, message, url, theme }: { title: string; message: string; url: string; theme: Theme }) {
  return (
    <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: url }} style={frame(theme)}>
      <Title icon="server" title={title} theme={theme} />
      <FlexWidget style={{ flex: 1 }} />
      <TextWidget text={message} maxLines={2} style={{ fontSize: 14, color: hex(theme.muted) }} />
    </FlexWidget>
  );
}

// A bar from 0 to 1 (two parts that share the width).
function Meter({ share, color, theme }: { share: number; color: string; theme: Theme }) {
  const filled = Math.round(Math.min(1, Math.max(0, share)) * 100);
  return (
    <FlexWidget style={{ flexDirection: "row", width: "match_parent", height: 6, borderRadius: 3, backgroundColor: hex(theme.line), marginTop: 4 }}>
      {filled > 0 ? <FlexWidget style={{ flex: filled, height: 6, borderRadius: 3, backgroundColor: hex(color) }} /> : null}
      {filled < 100 ? <FlexWidget style={{ flex: 100 - filled, height: 6 }} /> : null}
    </FlexWidget>
  );
}

// "Admin status": the traffic light and its words, then the four rows
// (health, errors in the last hour, backup age, free disk) as far as there
// is room – what needs attention first –, tall ones the first issue below.
function StatusView({ props, theme, rows, detail, small }: { props: AdminStatusProps; theme: Theme; rows: number; detail: boolean; small: boolean }) {
  if (props.state === "signedOut" || props.state === "notAdmin" || props.state === "pending") return <Closed {...props} theme={theme} />;
  const toneOf = (tone: string) => (tone === "problem" ? theme.late : tone === "notice" ? theme.warn : theme.ok);
  const list = props.rows ?? [];
  const attention = list.filter((row) => row.tone !== "ok");
  // Little room: what needs attention first.
  const shown = rows >= list.length ? list : [...attention, ...list.filter((row) => row.tone === "ok" && row.id !== "health")].slice(0, rows);
  return (
    <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: props.url }} style={frame(theme)} accessibilityLabel={`${props.title}: ${props.lightLabel}`}>
      <FlexWidget style={{ flexDirection: "row", width: "match_parent", alignItems: "center" }}>
        <Title icon="server" title={props.title} theme={theme} />
        <FlexWidget style={{ flex: 1 }} />
        <TextWidget text={props.version} style={{ fontSize: 11, color: hex(theme.muted) }} />
      </FlexWidget>
      <FlexWidget style={{ flexDirection: "row", alignItems: "center", marginTop: 6 }}>
        <Symbol name="dot" color={toneOf(props.light || props.state)} size={10} style={{ marginRight: 6 }} />
        <TextWidget text={props.lightLabel || props.headline} maxLines={1} style={{ fontSize: 17, fontWeight: "700", color: hex(toneOf(props.light || props.state)) }} />
      </FlexWidget>
      {shown.map((row) => (
        <FlexWidget key={row.id} style={{ flexDirection: "row", width: "match_parent", alignItems: "center", marginTop: 3 }}>
          <Symbol name="dot" color={toneOf(row.tone)} size={8} style={{ marginRight: 6 }} />
          <FlexWidget style={{ flex: 1 }}>
            <TextWidget text={row.label} maxLines={1} truncate="END" style={{ fontSize: 12, color: hex(theme.muted) }} />
          </FlexWidget>
          <TextWidget text={row.value} maxLines={1} style={{ fontSize: 12, fontWeight: "600", color: hex(theme.text), marginLeft: 6 }} />
        </FlexWidget>
      ))}
      {detail && props.detail ? (
        <TextWidget text={props.more ? `${props.detail} · ${props.more}` : props.detail} maxLines={2} truncate="END" style={{ fontSize: 11, color: hex(theme.muted), marginTop: 6 }} />
      ) : null}
      <FlexWidget style={{ flex: 1 }} />
      {props.update ? <TextWidget text={props.update} maxLines={1} style={{ fontSize: 11, fontWeight: "600", color: hex(theme.brand) }} /> : null}
      {freshness(props.fresh, theme, small)}
    </FlexWidget>
  );
}

// One number big (active now, or the error rate when it is high), the
// others small and muted; the requests of the last 24 hours as bars when
// there is room.
function LiveView({ props, theme, chart }: { props: AdminLiveProps; theme: Theme; chart: boolean }) {
  if (props.state !== "data") return <Closed {...props} theme={theme} />;
  const main = props.tiles.find((tile) => tile.alert) ?? props.tiles[0];
  const others = props.tiles.filter((tile) => tile !== main);
  const max = Math.max(1, ...props.spark);
  return (
    <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: props.url }} style={frame(theme)} accessibilityLabel={`${props.title}: ${main.value} ${main.label}`}>
      <Title icon="pulse" title={props.title} theme={theme} />
      <FlexWidget style={{ flex: 1 }} />
      <TextWidget text={main.value} maxLines={1} style={{ fontSize: 34, fontWeight: "700", color: hex(theme.text) }} />
      <FlexWidget style={{ flexDirection: "row", alignItems: "center" }}>
        {main.alert ? <Symbol name="warn" color={theme.late} size={12} style={{ marginRight: 4 }} /> : null}
        <TextWidget text={main.label} maxLines={1} style={{ fontSize: 12, color: hex(main.alert ? theme.late : theme.muted) }} />
      </FlexWidget>
      {chart && props.spark.length ? (
        <FlexWidget style={{ flexDirection: "row", width: "match_parent", height: 30, alignItems: "flex-end", marginTop: 6 }}>
          {props.spark.map((value, index) => (
            <FlexWidget key={index} style={{ flex: 1, height: Math.max(2, Math.round((value / max) * 30)), marginLeft: 1, borderRadius: 1, backgroundColor: hex(theme.brand) }} />
          ))}
        </FlexWidget>
      ) : null}
      {chart ? (
        <TextWidget text={others.map((tile) => `${tile.value} ${tile.label}`).join(" · ")} maxLines={1} truncate="END" style={{ fontSize: 10, color: hex(theme.muted), marginTop: 4 }} />
      ) : null}
      {chart ? freshness(props.fresh, theme) : null}
    </FlexWidget>
  );
}

// The disk (or the fullest quota) big with its bar; the rest small.
function StorageView({ props, theme }: { props: AdminStorageProps; theme: Theme }) {
  if (props.state !== "data") return <Closed {...props} theme={theme} />;
  const disk = props.disk >= 0;
  const share = disk ? props.disk : props.quota;
  return (
    <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: props.url }} style={frame(theme)}>
      <Title icon="disk" title={props.title} theme={theme} />
      <FlexWidget style={{ flex: 1 }} />
      <TextWidget text={disk ? props.diskValue : share >= 0 ? props.quotaValue : props.used} maxLines={1} style={{ fontSize: 30, fontWeight: "700", color: hex(theme.text) }} />
      <TextWidget text={disk ? props.diskShort : share >= 0 ? props.quotaShort : props.usedLabel} maxLines={1} style={{ fontSize: 12, color: hex(theme.muted) }} />
      {share >= 0 ? <Meter share={share} color={share >= 0.9 ? theme.late : theme.brand} theme={theme} /> : null}
      <TextWidget text={`${props.used} · ${props.usedLabel}`} maxLines={1} truncate="END" style={{ fontSize: 10, color: hex(theme.muted), marginTop: 6 }} />
      {freshness(props.fresh, theme)}
    </FlexWidget>
  );
}

export function renderAdminStatus(props: AdminStatusProps, height = 180, width = 180, accent?: Accent | null) {
  const themes = legacyThemes(accent);
  const { rows, detail } = adminStatusLayout(height, !!props.update);
  const small = width < 200;
  return {
    light: <StatusView props={props} theme={themes.light} rows={rows} detail={detail} small={small} />,
    dark: <StatusView props={props} theme={themes.dark} rows={rows} detail={detail} small={small} />,
  };
}

export function renderAdminLive(props: AdminLiveProps, height = 180, accent?: Accent | null) {
  const themes = legacyThemes(accent);
  const chart = height >= 150;
  return { light: <LiveView props={props} theme={themes.light} chart={chart} />, dark: <LiveView props={props} theme={themes.dark} chart={chart} /> };
}
export function renderAdminStorage(props: AdminStorageProps, accent?: Accent | null) {
  const themes = legacyThemes(accent);
  return { light: <StorageView props={props} theme={themes.light} />, dark: <StorageView props={props} theme={themes.dark} /> };
}

export function renderTasks(props: TasksWidgetProps, height = 180, accent?: Accent | null) {
  const themes = legacyThemes(accent);
  const rows = Math.max(1, Math.min(10, Math.floor((height - 104) / 22)));
  return { light: <TasksView props={props} theme={themes.light} rows={rows} />, dark: <TasksView props={props} theme={themes.dark} rows={rows} /> };
}

export function renderInbox(props: InboxWidgetProps, accent?: Accent | null) {
  const themes = legacyThemes(accent);
  return { light: <InboxView props={props} theme={themes.light} />, dark: <InboxView props={props} theme={themes.dark} /> };
}

export type { WidgetTaskHandlerProps };
