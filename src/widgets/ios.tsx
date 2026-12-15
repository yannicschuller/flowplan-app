// iOS: the home screen and lock screen widgets and the running timer as Live
// Activity (lock screen, Dynamic Island), written with Expo UI (SwiftUI) and
// rendered by expo-widgets. The functions marked 'widget' are stored as text
// and run in the widget's own small runtime: they may only use their props,
// the environment and Expo UI – no other code of the app. The texts come
// finished from summary.ts.
import { Button, Chart, Gauge, HStack, Image, Link, ProgressView, Spacer, Text, VStack } from "@expo/ui/swift-ui";
import {
  accessibilityHidden,
  accessibilityLabel,
  containerBackground,
  font,
  foregroundStyle,
  frame,
  gaugeStyle,
  lineLimit,
  minimumScaleFactor,
  monospacedDigit,
  padding,
  tint,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import { createLiveActivity, createWidget, type LiveActivityEnvironment, type WidgetEnvironment } from "expo-widgets";
import type { Locale } from "../i18n";
import {
  adminLiveWidget as liveProps,
  adminStatusWidget as statusProps,
  adminStorageWidget as storageProps,
  sampleAdminSummary,
  type AdminLiveProps,
  type AdminStatusProps,
  type AdminStorageProps,
} from "../admin";
import type { FocusProps, IncidentProps, JobsProps, MeetingProps, RecordingProps } from "../activities";
import { inboxWidget as inboxProps, sampleSummary, tasksWidget as tasksProps, widgetProps, type InboxWidgetProps, type TasksWidgetProps, type TimerProps } from "../summary";

// Settings of the widgets below (iOS 17: long press → Edit Widget; the
// values come in environment.configuration, app.config.ts declares them).
export type TasksConfig = { show?: string; timer?: boolean };
export type InstanceConfig = { show?: string };
export type LiveConfig = { metric?: string };
export type StorageConfig = { metric?: string };
// The instance's colour (flowplan#1147: its branding, else the workspace's
// accent) as the summary's theme brings it (native/sync.ts); none: Flowplan's.
export type Branded = { accent?: { light: string; dark: string } };
// The overview ("Übersicht"; kind FlowplanTasks so placed widgets stay): tasks
// due – and, if chosen, the inbox and the running timer. Checking off is the
// suite's "Tasks" widget (plugins/widget-suite/ios).
function FlowplanTasks(props: TasksWidgetProps & Branded, environment: WidgetEnvironment<TasksConfig>) {
  "widget";
  const family = environment.widgetFamily || "systemMedium";
  const dark = environment.colorScheme === "dark";
  const accented = environment.widgetRenderingMode === "accented";
  const brand = accented ? { type: "hierarchical" as const, style: "primary" as const } : props?.accent ? (dark ? props.accent.dark : props.accent.light) : dark ? "#8f93ff" : "#4146e6";
  const late = accented ? { type: "hierarchical" as const, style: "primary" as const } : "#c23b3b";
  const secondary = { type: "hierarchical" as const, style: "secondary" as const };
  const background = dark ? "#16151b" : "#fcfbf8";
  const inbox = environment.configuration?.show !== "tasks";
  const timer = environment.configuration?.timer !== false;
  if (!props || !props.title)
    return (
      <VStack alignment="leading" spacing={6} modifiers={[containerBackground(background, "widget")]}>
        <Image systemName="rectangle.grid.1x2" modifiers={[foregroundStyle(brand), font({ textStyle: "subheadline", weight: "semibold" })]} />
        <Text modifiers={[font({ textStyle: "subheadline", weight: "semibold" })]}>Flowplan</Text>
      </VStack>
    );
  if (family === "accessoryInline")
    return <Text modifiers={[widgetURL(props.url)]}>{props.signedIn && inbox ? `${props.headline} · ${props.unreadLabel}` : props.headline}</Text>;
  if (family === "accessoryRectangular")
    return (
      <VStack alignment="leading" spacing={1} modifiers={[widgetURL(props.url), containerBackground({ type: "material", material: "thin" }, "widget")]}>
        <Text modifiers={[font({ textStyle: "headline" }), lineLimit(1)]}>{props.headline}</Text>
        {props.items.slice(0, 2).map((item, index) => (
          <Text key={index} modifiers={[font({ textStyle: "caption" }), lineLimit(1)]}>
            {item.text}
          </Text>
        ))}
      </VStack>
    );
  // Signed out (or the session ended): say so, and where to go.
  if (!props.signedIn)
    return (
      <VStack alignment="leading" spacing={6} modifiers={[widgetURL(props.url), containerBackground(background, "widget")]}>
        <HStack spacing={5}>
          <Image systemName="rectangle.grid.1x2" modifiers={[foregroundStyle(brand), font({ textStyle: "caption", weight: "semibold" })]} />
          <Text modifiers={[font({ textStyle: "caption", weight: "semibold" }), foregroundStyle(brand)]}>{props.title}</Text>
        </HStack>
        <Spacer />
        <Image systemName="person.crop.circle.badge.exclamationmark" modifiers={[font({ textStyle: "title2" }), foregroundStyle(secondary)]} />
        <Text modifiers={[font({ textStyle: "subheadline", weight: "medium" }), foregroundStyle(secondary), lineLimit(3)]}>{props.headline}</Text>
      </VStack>
    );
  // Each row starts with a dot, not a circle: the rows open their task's
  // page, they do not check off (the suite's "Tasks" widget does). Links per
  // row from medium up; a small widget opens only its one link.
  const rows = family === "systemExtraLarge" ? 10 : family === "systemLarge" ? 9 : family === "systemMedium" ? 3 : 2;
  const items = props.items.slice(0, rows);
  const small = family === "systemSmall";
  // The quiet footer: "12 min ago" as a live text, older than an hour a
  // warning and "As of 01:10" (small widgets: only the warning).
  const fresh = props.fresh;
  const old = !!fresh && Date.now() - fresh.at > 3_600_000;
  const footer = !fresh ? null : old ? (
    <HStack spacing={3}>
      <Image systemName="exclamationmark.triangle.fill" modifiers={[font({ textStyle: "caption2" }), foregroundStyle("#b7791f")]} />
      <Text modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary), lineLimit(1)]}>{fresh.asOf}</Text>
    </HStack>
  ) : (
    <HStack spacing={3}>
      <Text modifiers={[font({ textStyle: "caption2" }), foregroundStyle({ type: "hierarchical", style: "secondary" }), lineLimit(1)]}>{fresh.updatedAt}</Text>
    </HStack>
  );

  // Explicit colours: a link would tint its text otherwise.
  const row = (item: TasksWidgetProps["items"][number], index: number) => (
    <HStack key={index} spacing={6}>
      <Image systemName="circle.fill" modifiers={[font({ textStyle: "caption2" }), foregroundStyle({ type: "hierarchical", style: "tertiary" })]} />
      <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle({ type: "hierarchical", style: "primary" }), lineLimit(1)]}>{item.text}</Text>
      <Spacer />
      {item.due && !small ? (
        <Text modifiers={[font({ textStyle: "caption2", weight: "medium" }), foregroundStyle(item.late ? late : secondary), lineLimit(1)]}>{item.due}</Text>
      ) : null}
    </HStack>
  );
  return (
    <VStack alignment="leading" spacing={6} modifiers={[widgetURL(props.url), containerBackground(background, "widget")]}>
      <HStack spacing={5}>
        <Image systemName="rectangle.grid.1x2" modifiers={[foregroundStyle(brand), font({ textStyle: "caption", weight: "semibold" })]} />
        <Text modifiers={[font({ textStyle: "caption", weight: "semibold" }), foregroundStyle(brand), lineLimit(1)]}>{props.title}</Text>
        <Spacer />
        {inbox && !small ? (
          <HStack spacing={3}>
            <Image systemName="tray" modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary)]} />
            <Text modifiers={[font({ textStyle: "caption2", weight: "medium" }), foregroundStyle(secondary), monospacedDigit()]}>{String(props.unread)}</Text>
          </HStack>
        ) : null}
      </HStack>
      <Text modifiers={[font({ textStyle: small ? "title2" : "title3", weight: "bold", design: "rounded" }), lineLimit(1), minimumScaleFactor(0.7)]}>{props.headline}</Text>
      {props.detail ? <Text modifiers={[font({ textStyle: "caption2", weight: "medium" }), foregroundStyle(late), lineLimit(1)]}>{props.detail}</Text> : null}
      {!items.length ? <Text modifiers={[font({ textStyle: "footnote" }), foregroundStyle(secondary)]}>{props.empty}</Text> : null}
      {items.map((item, index) =>
        !small && item.url ? (
          <Link key={index} destination={item.url}>
            {row(item, index)}
          </Link>
        ) : (
          row(item, index)
        ),
      )}
      <Spacer />
      {timer && props.timer && !small ? (
        <HStack spacing={6}>
          <Image systemName="timer" modifiers={[foregroundStyle(brand), font({ textStyle: "caption" })]} />
          <Text modifiers={[font({ textStyle: "caption" }), lineLimit(1)]}>{props.timer.title}</Text>
          <Spacer />
          <Text date={new Date(props.timer.start)} dateStyle="timer" modifiers={[font({ textStyle: "caption", weight: "semibold" }), monospacedDigit(), foregroundStyle(brand)]} />
        </HStack>
      ) : null}
      {footer && (!small || old) ? footer : null}
    </VStack>
  );
}

// Unread notifications: one number.
function FlowplanInbox(props: InboxWidgetProps & Branded, environment: WidgetEnvironment) {
  "widget";
  const family = environment.widgetFamily || "systemSmall";
  const dark = environment.colorScheme === "dark";
  const brand = environment.widgetRenderingMode === "accented" ? { type: "hierarchical" as const, style: "primary" as const } : props?.accent ? (dark ? props.accent.dark : props.accent.light) : dark ? "#8f93ff" : "#4146e6";
  const secondary = { type: "hierarchical" as const, style: "secondary" as const };
  const background = dark ? "#16151b" : "#fcfbf8";
  if (!props || !props.title)
    return (
      <VStack alignment="leading" spacing={6} modifiers={[containerBackground(background, "widget")]}>
        <Image systemName="tray.fill" modifiers={[foregroundStyle(brand), font({ textStyle: "subheadline" })]} />
        <Text modifiers={[font({ textStyle: "subheadline", weight: "semibold" })]}>Flowplan</Text>
      </VStack>
    );
  if (family === "accessoryInline") return <Text modifiers={[widgetURL(props.url)]}>{props.label}</Text>;
  if (family === "accessoryCircular")
    return (
      <VStack spacing={0} modifiers={[widgetURL(props.url), containerBackground({ type: "material", material: "thin" }, "widget"), accessibilityLabel(props.label)]}>
        <Image systemName={props.signedIn ? "tray" : "person.crop.circle.badge.exclamationmark"} modifiers={[font({ textStyle: "caption" })]} />
        {props.signedIn ? <Text modifiers={[font({ textStyle: "title3", weight: "bold" }), monospacedDigit()]}>{String(props.count)}</Text> : null}
      </VStack>
    );
  return (
    <VStack alignment="leading" spacing={4} modifiers={[widgetURL(props.url), containerBackground(background, "widget")]}>
      <HStack spacing={5}>
        <Image systemName="tray.fill" modifiers={[foregroundStyle(brand), font({ textStyle: "caption", weight: "semibold" })]} />
        <Text modifiers={[font({ textStyle: "caption", weight: "semibold" }), foregroundStyle(brand)]}>{props.title}</Text>
      </HStack>
      <Spacer />
      {props.signedIn ? (
        <Text modifiers={[font({ textStyle: "largeTitle", weight: "bold", design: "rounded" }), monospacedDigit(), lineLimit(1), minimumScaleFactor(0.5)]}>{String(props.count)}</Text>
      ) : (
        <Image systemName="person.crop.circle.badge.exclamationmark" modifiers={[font({ textStyle: "title2" }), foregroundStyle(secondary)]} />
      )}
      <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle(secondary), lineLimit(2)]}>{props.label}</Text>
      {props.fresh && Date.now() - props.fresh.at > 3_600_000 ? (
        <HStack spacing={3}>
          <Image systemName="exclamationmark.triangle.fill" modifiers={[font({ textStyle: "caption2" }), foregroundStyle("#b7791f")]} />
          <Text modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary), lineLimit(1)]}>{props.fresh.asOf}</Text>
        </HStack>
      ) : null}
    </VStack>
  );
}

// ---- Administrators (admin.ts): the instance's state, a live number and
// storage – one thing each, chosen in the widget's settings. Everyone else
// sees "Administrators only". Status colours only as accents.

// "Admin status" (kind FlowplanInstance, so placed widgets stay): a traffic
// light and the instance's health, the errors of the last hour, the age of
// the last backup and the free disk (setting "Show": State); or the last
// backup, or the version and update, big.
function FlowplanInstance(props: AdminStatusProps & Branded, environment: WidgetEnvironment<InstanceConfig>) {
  "widget";
  const family = environment.widgetFamily || "systemSmall";
  const dark = environment.colorScheme === "dark";
  const accented = environment.widgetRenderingMode === "accented";
  const brand = accented ? { type: "hierarchical" as const, style: "primary" as const } : props?.accent ? (dark ? props.accent.dark : props.accent.light) : dark ? "#8f93ff" : "#4146e6";
  const secondary = { type: "hierarchical" as const, style: "secondary" as const };
  const background = dark ? "#16151b" : "#fcfbf8";
  const show = environment.configuration?.show || "state";
  if (!props || !props.title)
    return (
      <VStack alignment="leading" spacing={6} modifiers={[containerBackground(background, "widget")]}>
        <Image systemName="server.rack" modifiers={[foregroundStyle(brand), font({ textStyle: "subheadline" })]} />
        <Text modifiers={[font({ textStyle: "subheadline", weight: "semibold" })]}>Flowplan</Text>
      </VStack>
    );
  const closed = props.state === "signedOut" || props.state === "notAdmin" || props.state === "pending";
  // The traffic light: green, amber, red (in the tinted look: the tint).
  const toneOf = (tone: string) => (accented ? brand : tone === "problem" ? "#c23b3b" : tone === "notice" ? "#b7791f" : tone === "ok" ? "#2f855a" : brand);
  const light = props.light || props.state;
  const tone = toneOf(light);
  const icon =
    light === "problem"
      ? "xmark.octagon.fill"
      : light === "notice"
        ? "exclamationmark.triangle.fill"
        : light === "ok"
          ? "checkmark.seal.fill"
          : props.state === "notAdmin"
            ? "lock.fill"
            : props.state === "pending"
              ? "arrow.clockwise"
              : "person.crop.circle.badge.exclamationmark";
  const rows = props.rows || [];
  const attention = rows.filter((row) => row.tone !== "ok");
  if (family === "accessoryInline")
    return <Text modifiers={[widgetURL(props.url)]}>{closed ? props.message : attention.length ? `${props.lightLabel} · ${attention[0].label}` : props.lightLabel}</Text>;
  if (family === "accessoryCircular")
    return (
      <VStack spacing={0} modifiers={[widgetURL(props.url), containerBackground({ type: "material", material: "thin" }, "widget"), accessibilityLabel(closed ? props.message : props.lightLabel)]}>
        <Image systemName={icon} modifiers={[font({ textStyle: "title2" })]} />
      </VStack>
    );
  if (family === "accessoryRectangular")
    return (
      <VStack alignment="leading" spacing={1} modifiers={[widgetURL(props.url), containerBackground({ type: "material", material: "thin" }, "widget")]}>
        <HStack spacing={4}>
          <Image systemName={icon} modifiers={[font({ textStyle: "caption" })]} />
          <Text modifiers={[font({ textStyle: "caption" }), lineLimit(1)]}>{props.title}</Text>
        </HStack>
        <Text modifiers={[font({ textStyle: "headline" }), lineLimit(1)]}>{closed ? props.message : props.lightLabel}</Text>
        {!closed ? <Text modifiers={[font({ textStyle: "caption" }), lineLimit(1)]}>{attention.length ? `${attention[0].label}: ${attention[0].value}` : props.detail || props.backup}</Text> : null}
      </VStack>
    );
  const small = family === "systemSmall";
  // The quiet footer: "12 min ago" as a live text, older than an hour a
  // warning and "As of 01:10" (small widgets: only the warning).
  const fresh = props.fresh;
  const old = !!fresh && Date.now() - fresh.at > 3_600_000;
  const footer = !fresh ? null : old ? (
    <HStack spacing={3}>
      <Image systemName="exclamationmark.triangle.fill" modifiers={[font({ textStyle: "caption2" }), foregroundStyle("#b7791f")]} />
      <Text modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary), lineLimit(1)]}>{fresh.asOf}</Text>
    </HStack>
  ) : (
    <HStack spacing={3}>
      <Text modifiers={[font({ textStyle: "caption2" }), foregroundStyle({ type: "hierarchical", style: "secondary" }), lineLimit(1)]}>{fresh.updatedAt}</Text>
    </HStack>
  );
  const header = (
    <HStack spacing={5}>
      <Image systemName="server.rack" modifiers={[foregroundStyle(brand), font({ textStyle: "caption", weight: "semibold" })]} />
      <Text modifiers={[font({ textStyle: "caption", weight: "semibold" }), foregroundStyle(brand), lineLimit(1)]}>{props.title}</Text>
      <Spacer />
      {!closed && !small && show === "state" ? <Text modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary)]}>{props.version}</Text> : null}
    </HStack>
  );
  if (closed)
    return (
      <VStack alignment="leading" spacing={6} modifiers={[widgetURL(props.url), containerBackground(background, "widget")]}>
        {header}
        <Spacer />
        <Image systemName={icon} modifiers={[font({ textStyle: "title2" }), foregroundStyle(secondary)]} />
        <Text modifiers={[font({ textStyle: "subheadline", weight: "medium" }), foregroundStyle(secondary), lineLimit(3)]}>{props.message}</Text>
      </VStack>
    );
  // One row of the four: its dot in its tone, the label, the value.
  const row = (item: AdminStatusProps["rows"][number], index: number) => (
    <HStack key={index} spacing={6}>
      <Image systemName="circle.fill" modifiers={[font({ textStyle: "caption2" }), foregroundStyle(toneOf(item.tone))]} />
      <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle(secondary), lineLimit(1)]}>{item.label}</Text>
      <Spacer />
      <Text modifiers={[font({ textStyle: "caption", weight: "semibold" }), monospacedDigit(), lineLimit(1), minimumScaleFactor(0.7)]}>{item.value}</Text>
    </HStack>
  );
  if (show === "state")
    return (
      <VStack alignment="leading" spacing={small ? 4 : 6} modifiers={[widgetURL(props.url), containerBackground(background, "widget")]}>
        {header}
        {small ? <Spacer /> : null}
        <HStack spacing={6}>
          <Image systemName={icon} modifiers={[foregroundStyle(tone), font({ textStyle: small ? "title3" : "title2", weight: "semibold" })]} />
          <Text modifiers={[font({ textStyle: small ? "headline" : "title2", weight: "bold", design: "rounded" }), lineLimit(1), minimumScaleFactor(0.6)]}>{props.lightLabel}</Text>
        </HStack>
        {/* Small: what needs attention (or the backup and errors); wider: all four. */}
        {(small ? (attention.length ? attention : rows.slice(1, 3)).slice(0, 2) : rows).map((item, index) => row(item, index))}
        {!small && props.detail && family === "systemLarge" ? <Text modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary), lineLimit(2)]}>{props.more ? `${props.detail} · ${props.more}` : props.detail}</Text> : null}
        {!small ? <Spacer /> : null}
        {!small && props.update ? <Text modifiers={[font({ textStyle: "caption2" }), foregroundStyle(brand), lineLimit(1)]}>{props.update}</Text> : null}
        {footer && (!small || old) ? footer : null}
      </VStack>
    );
  // One big value with its label; the rest small and muted.
  const big = show === "backup" ? props.backupTime : props.version;
  const label = show === "backup" ? props.backupShort : props.update || props.headline;
  return (
    <VStack alignment="leading" spacing={4} modifiers={[widgetURL(props.url), containerBackground(background, "widget")]}>
      {header}
      <Spacer />
      <Text modifiers={[font({ textStyle: "title", weight: "bold", design: "rounded" }), lineLimit(1), minimumScaleFactor(0.6)]}>{big}</Text>
      {label ? (
        <HStack spacing={4}>
          {show === "backup" && props.backupLate ? <Image systemName="exclamationmark.triangle.fill" modifiers={[font({ textStyle: "caption2" }), foregroundStyle(tone)]} /> : null}
          <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle(secondary), lineLimit(small ? 2 : 1)]}>{label}</Text>
        </HStack>
      ) : null}
      {!small ? <Text modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary), lineLimit(1)]}>{props.lightLabel}</Text> : null}
      {footer && (!small || old) ? footer : null}
    </VStack>
  );
}

// One live number (setting "Metric": active people, requests per minute,
// error rate, sign-ins today) big; from medium up the requests of the last
// 24 hours as a clean line and the other numbers small.
function FlowplanLive(props: AdminLiveProps & Branded, environment: WidgetEnvironment<LiveConfig>) {
  "widget";
  const family = environment.widgetFamily || "systemMedium";
  const dark = environment.colorScheme === "dark";
  const accented = environment.widgetRenderingMode === "accented";
  const brand = accented ? { type: "hierarchical" as const, style: "primary" as const } : props?.accent ? (dark ? props.accent.dark : props.accent.light) : dark ? "#8f93ff" : "#4146e6";
  const secondary = { type: "hierarchical" as const, style: "secondary" as const };
  const background = dark ? "#16151b" : "#fcfbf8";
  if (!props || !props.title)
    return (
      <VStack alignment="leading" spacing={6} modifiers={[containerBackground(background, "widget")]}>
        <Image systemName="waveform.path.ecg" modifiers={[foregroundStyle(brand), font({ textStyle: "subheadline" })]} />
        <Text modifiers={[font({ textStyle: "subheadline", weight: "semibold" })]}>Flowplan</Text>
      </VStack>
    );
  const open = props.state === "data";
  const metric = environment.configuration?.metric || "active";
  const main = (open && (props.tiles.find((tile) => tile.id === metric) || props.tiles[0])) || null;
  const others = open ? props.tiles.filter((tile) => tile !== main) : [];
  const icon =
    !main ? "waveform.path.ecg" : main.id === "requests" ? "arrow.left.arrow.right" : main.id === "errors" ? "exclamationmark.triangle" : main.id === "signins" ? "person.badge.key.fill" : "person.2.fill";
  const alert = accented ? brand : "#c23b3b";
  if (family === "accessoryInline")
    return <Text modifiers={[widgetURL(props.url)]}>{main ? `${main.value} ${main.label}` : props.message}</Text>;
  if (family === "accessoryCircular")
    return main && main.id === "errors" ? (
      <Gauge
        value={Math.min(props.errorRate, 0.1)}
        max={0.1}
        currentValueLabel={<Text modifiers={[monospacedDigit()]}>{main.value.replace(/\s?%/, "")}</Text>}
        modifiers={[widgetURL(props.url), gaugeStyle("circularCapacity"), containerBackground({ type: "material", material: "thin" }, "widget"), accessibilityLabel(`${main.label}: ${main.value}`)]}
      >
        <Image systemName="exclamationmark.triangle" />
      </Gauge>
    ) : (
      <VStack spacing={0} modifiers={[widgetURL(props.url), containerBackground({ type: "material", material: "thin" }, "widget"), accessibilityLabel(main ? `${main.label}: ${main.value}` : props.message)]}>
        <Image systemName={main ? icon : props.state === "pending" ? "arrow.clockwise" : "lock.fill"} modifiers={[font({ textStyle: "caption" })]} />
        {main ? <Text modifiers={[font({ textStyle: "title3", weight: "bold" }), monospacedDigit(), minimumScaleFactor(0.5), lineLimit(1)]}>{main.value}</Text> : null}
      </VStack>
    );
  if (family === "accessoryRectangular")
    return (
      <VStack alignment="leading" spacing={1} modifiers={[widgetURL(props.url), containerBackground({ type: "material", material: "thin" }, "widget")]}>
        <Text modifiers={[font({ textStyle: "caption" }), lineLimit(1)]}>{props.title}</Text>
        <Text modifiers={[font({ textStyle: "title2", weight: "bold" }), monospacedDigit(), lineLimit(1)]}>{main ? main.value : props.message}</Text>
        {main ? <Text modifiers={[font({ textStyle: "caption" }), lineLimit(1)]}>{main.label}</Text> : null}
      </VStack>
    );
  const small = family === "systemSmall";
  const large = family === "systemLarge";
  const chart = open && !small && props.spark.length > 0;
  // The quiet footer: "12 min ago" as a live text, older than an hour a
  // warning and "As of 01:10" (small widgets: only the warning).
  const fresh = props.fresh;
  const old = !!fresh && Date.now() - fresh.at > 3_600_000;
  const footer = !fresh ? null : old ? (
    <HStack spacing={3}>
      <Image systemName="exclamationmark.triangle.fill" modifiers={[font({ textStyle: "caption2" }), foregroundStyle("#b7791f")]} />
      <Text modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary), lineLimit(1)]}>{fresh.asOf}</Text>
    </HStack>
  ) : (
    <HStack spacing={3}>
      <Text modifiers={[font({ textStyle: "caption2" }), foregroundStyle({ type: "hierarchical", style: "secondary" }), lineLimit(1)]}>{fresh.updatedAt}</Text>
    </HStack>
  );

  return (
    <VStack alignment="leading" spacing={6} modifiers={[widgetURL(props.url), containerBackground(background, "widget")]}>
      <HStack spacing={5}>
        <Image systemName="waveform.path.ecg" modifiers={[foregroundStyle(brand), font({ textStyle: "caption", weight: "semibold" })]} />
        <Text modifiers={[font({ textStyle: "caption", weight: "semibold" }), foregroundStyle(brand), lineLimit(1)]}>{props.title}</Text>
      </HStack>
      {!main ? <Spacer /> : null}
      {!main ? <Image systemName={props.state === "off" ? "chart.line.downtrend.xyaxis" : props.state === "pending" ? "arrow.clockwise" : "lock.fill"} modifiers={[font({ textStyle: "title2" }), foregroundStyle(secondary)]} /> : null}
      {!main ? <Text modifiers={[font({ textStyle: "subheadline", weight: "medium" }), foregroundStyle(secondary), lineLimit(3)]}>{props.message}</Text> : null}
      {main && small ? <Spacer /> : null}
      {main ? (
        <HStack spacing={12}>
          <VStack alignment="leading" spacing={0}>
            <Text modifiers={[font({ textStyle: "largeTitle", weight: "bold", design: "rounded" }), monospacedDigit(), lineLimit(1), minimumScaleFactor(0.5)]}>{main.value}</Text>
            <HStack spacing={4}>
              {main.alert ? <Image systemName="exclamationmark.triangle.fill" modifiers={[font({ textStyle: "caption2" }), foregroundStyle(alert)]} /> : null}
              <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle(secondary), lineLimit(small ? 2 : 1)]}>{main.label}</Text>
            </HStack>
          </VStack>
          {chart && !large ? (
            <Chart
              type="line"
              data={props.spark.map((y, x) => ({ x, y }))}
              showGrid={false}
              animate={false}
              lineStyle={{ color: props.accent ? (dark ? props.accent.dark : props.accent.light) : dark ? "#8f93ff" : "#4146e6", width: 2 }}
              modifiers={[frame({ height: 52 }), accessibilityHidden(true)]}
            />
          ) : null}
        </HStack>
      ) : null}
      {chart && large ? (
        <Chart
          type="area"
          data={props.spark.map((y, x) => ({ x, y }))}
          showGrid={false}
          animate={false}
          areaStyle={{ color: props.accent ? (dark ? props.accent.dark : props.accent.light) : dark ? "#8f93ff" : "#4146e6" }}
          modifiers={[frame({ height: 120 }), accessibilityHidden(true)]}
        />
      ) : null}
      {chart && large ? <Text modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary)]}>{props.sparkLabel}</Text> : null}
      {main && !small ? <Spacer /> : null}
      {main && !small
        ? (large ? others : others.slice(0, 2)).map((tile, index) => (
            <HStack key={index} spacing={6}>
              <Text modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary), lineLimit(1)]}>{tile.label}</Text>
              <Spacer />
              {tile.alert ? <Image systemName="exclamationmark.triangle.fill" modifiers={[font({ textStyle: "caption2" }), foregroundStyle(alert)]} /> : null}
              <Text modifiers={[font({ textStyle: "caption2", weight: "semibold" }), monospacedDigit()]}>{tile.value}</Text>
            </HStack>
          ))
        : null}
      {open && footer && (!small || old) ? footer : null}
    </VStack>
  );
}

// Storage (setting "Metric"): the disk, database and files, or the fullest
// workspace's quota – one value big, a bar where it is a share.
function FlowplanStorage(props: AdminStorageProps & Branded, environment: WidgetEnvironment<StorageConfig>) {
  "widget";
  const family = environment.widgetFamily || "systemSmall";
  const dark = environment.colorScheme === "dark";
  const accented = environment.widgetRenderingMode === "accented";
  const brand = accented ? { type: "hierarchical" as const, style: "primary" as const } : props?.accent ? (dark ? props.accent.dark : props.accent.light) : dark ? "#8f93ff" : "#4146e6";
  const secondary = { type: "hierarchical" as const, style: "secondary" as const };
  const background = dark ? "#16151b" : "#fcfbf8";
  if (!props || !props.title)
    return (
      <VStack alignment="leading" spacing={6} modifiers={[containerBackground(background, "widget")]}>
        <Image systemName="internaldrive" modifiers={[foregroundStyle(brand), font({ textStyle: "subheadline" })]} />
        <Text modifiers={[font({ textStyle: "subheadline", weight: "semibold" })]}>Flowplan</Text>
      </VStack>
    );
  const open = props.state === "data";
  const metric = environment.configuration?.metric || (props.disk >= 0 ? "disk" : "database");
  const share = metric === "disk" ? props.disk : metric === "quota" ? props.quota : -1;
  const value = metric === "disk" ? props.diskValue : metric === "quota" ? props.quotaValue : props.used;
  const label = metric === "disk" ? props.diskShort : metric === "quota" ? props.quotaShort : props.usedLabel;
  const full = share >= 0.9;
  const barTint = accented ? "#ffffff" : full ? "#c23b3b" : props.accent ? (dark ? props.accent.dark : props.accent.light) : dark ? "#8f93ff" : "#4146e6";
  if (family === "accessoryCircular")
    return open && share >= 0 ? (
      <Gauge
        value={share}
        currentValueLabel={<Text modifiers={[monospacedDigit()]}>{String(Math.round(share * 100))}</Text>}
        modifiers={[widgetURL(props.url), gaugeStyle("circularCapacity"), containerBackground({ type: "material", material: "thin" }, "widget"), accessibilityLabel(`${label}: ${value}`)]}
      >
        <Image systemName="internaldrive" />
      </Gauge>
    ) : (
      <VStack spacing={0} modifiers={[widgetURL(props.url), containerBackground({ type: "material", material: "thin" }, "widget")]}>
        <Image systemName={open ? "internaldrive" : props.state === "pending" ? "arrow.clockwise" : "lock.fill"} modifiers={[font({ textStyle: "title3" })]} />
      </VStack>
    );
  if (family === "accessoryRectangular")
    return (
      <VStack alignment="leading" spacing={1} modifiers={[widgetURL(props.url), containerBackground({ type: "material", material: "thin" }, "widget")]}>
        <Text modifiers={[font({ textStyle: "caption" }), lineLimit(1)]}>{props.title}</Text>
        <Text modifiers={[font({ textStyle: "title2", weight: "bold" }), lineLimit(1)]}>{open ? value : props.message}</Text>
        {open ? <Text modifiers={[font({ textStyle: "caption" }), lineLimit(1)]}>{label}</Text> : null}
      </VStack>
    );
  const small = family === "systemSmall";
  // The quiet footer: "12 min ago" as a live text, older than an hour a
  // warning and "As of 01:10" (small widgets: only the warning).
  const fresh = props.fresh;
  const old = !!fresh && Date.now() - fresh.at > 3_600_000;
  const footer = !fresh ? null : old ? (
    <HStack spacing={3}>
      <Image systemName="exclamationmark.triangle.fill" modifiers={[font({ textStyle: "caption2" }), foregroundStyle("#b7791f")]} />
      <Text modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary), lineLimit(1)]}>{fresh.asOf}</Text>
    </HStack>
  ) : (
    <HStack spacing={3}>
      <Text modifiers={[font({ textStyle: "caption2" }), foregroundStyle({ type: "hierarchical", style: "secondary" }), lineLimit(1)]}>{fresh.updatedAt}</Text>
    </HStack>
  );
  return (
    <VStack alignment="leading" spacing={4} modifiers={[widgetURL(props.url), containerBackground(background, "widget")]}>
      <HStack spacing={5}>
        <Image systemName="internaldrive" modifiers={[foregroundStyle(brand), font({ textStyle: "caption", weight: "semibold" })]} />
        <Text modifiers={[font({ textStyle: "caption", weight: "semibold" }), foregroundStyle(brand), lineLimit(1)]}>{props.title}</Text>
      </HStack>
      <Spacer />
      {!open ? <Image systemName={props.state === "pending" ? "arrow.clockwise" : "lock.fill"} modifiers={[font({ textStyle: "title2" }), foregroundStyle(secondary)]} /> : null}
      {!open ? <Text modifiers={[font({ textStyle: "subheadline", weight: "medium" }), foregroundStyle(secondary), lineLimit(3)]}>{props.message}</Text> : null}
      {open ? <Text modifiers={[font({ textStyle: "largeTitle", weight: "bold", design: "rounded" }), monospacedDigit(), lineLimit(1), minimumScaleFactor(0.5)]}>{value}</Text> : null}
      {open ? (
        <HStack spacing={4}>
          {full ? <Image systemName="exclamationmark.triangle.fill" modifiers={[font({ textStyle: "caption2" }), foregroundStyle(accented ? brand : "#c23b3b")]} /> : null}
          <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle(secondary), lineLimit(small ? 2 : 1)]}>{label}</Text>
        </HStack>
      ) : null}
      {open && share >= 0 ? <ProgressView value={share} modifiers={[tint(barTint)]} /> : null}
      {open && !small ? (
        <Text modifiers={[font({ textStyle: "caption2" }), foregroundStyle(secondary), lineLimit(1)]}>
          {metric === "database" ? props.diskLabel || props.quotaLabel : `${props.used} · ${props.usedLabel}`}
        </Text>
      ) : null}
      {open && footer && (!small || old) ? footer : null}
    </VStack>
  );
}

// The running timer on the lock screen and in the Dynamic Island.
function FlowplanTimer(props: TimerProps, environment: LiveActivityEnvironment) {
  "widget";
  // One Flowplan accent and status palette with the widgets (flowplan#1147).
  const dark = environment?.colorScheme === "dark";
  const brand = dark ? "#8f93ff" : "#4146e6";
  const since = new Date(props.start);
  const clock = (textStyle: "title" | "title2" | "title3" | "caption") => (
    <Text
      date={since}
      dateStyle="timer"
      modifiers={[font({ textStyle, weight: "semibold" }), monospacedDigit(), foregroundStyle(brand), frame({ maxWidth: 76 })]}
    />
  );
  // "Stop" without opening the app (flowplan#1165): the tap reaches the app's
  // process, which stops the timer itself (FlowplanTimerStop.swift). The
  // text is the app's own; after an instance's push (which has none) the
  // icon alone.
  const stop = props.stopLabel ? (
    <Button label={props.stopLabel} systemImage="stop.fill" target="stop" modifiers={[tint(brand), accessibilityLabel(props.stopLabel)]} />
  ) : (
    <Button target="stop" modifiers={[tint(brand)]}>
      <Image systemName="stop.fill" />
    </Button>
  );
  return {
    banner: (
      <HStack spacing={12} modifiers={[padding({ all: 16 })]}>
        <Image systemName="timer" modifiers={[font({ textStyle: "title2" }), foregroundStyle(brand)]} />
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={[font({ textStyle: "subheadline", weight: "semibold" }), lineLimit(1)]}>{props.title}</Text>
          <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle({ type: "hierarchical", style: "secondary" }), lineLimit(1)]}>
            {props.database || props.label}
          </Text>
        </VStack>
        <Spacer />
        {clock("title")}
        {stop}
      </HStack>
    ),
    compactLeading: <Image systemName="timer" modifiers={[foregroundStyle(brand)]} />,
    compactTrailing: clock("caption"),
    minimal: <Image systemName="timer" modifiers={[foregroundStyle(brand)]} />,
    expandedLeading: (
      <HStack spacing={6}>
        <Image systemName="timer" modifiers={[foregroundStyle(brand)]} />
        <Text modifiers={[font({ textStyle: "footnote", weight: "medium" })]}>{props.label}</Text>
      </HStack>
    ),
    expandedTrailing: clock("title3"),
    expandedBottom: (
      <HStack spacing={10}>
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={[font({ textStyle: "subheadline", weight: "semibold" }), lineLimit(1)]}>{props.title}</Text>
          {props.database ? (
            <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle({ type: "hierarchical", style: "secondary" }), lineLimit(1)]}>{props.database}</Text>
          ) : null}
        </VStack>
        <Spacer />
        {stop}
      </HStack>
    ),
  };
}

// ---- Live Activities of what runs now (activities.ts): focus, the meeting
// now, imports and exports, an incident, a voice memo being recorded. The
// buttons ("End", "Stop") reach the app (native/activities.ts); links open it.

// Focus or break, counting down; "End" stops focus and its timer.
function FlowplanFocus(props: FocusProps, environment: LiveActivityEnvironment) {
  "widget";
  // One Flowplan accent and status palette with the widgets (flowplan#1147).
  const dark = environment?.colorScheme === "dark";
  const accent = props.phase === "break" ? (dark ? "#68d391" : "#2f855a") : dark ? "#8f93ff" : "#4146e6";
  const icon = props.phase === "break" ? "cup.and.saucer.fill" : "scope";
  const ends = new Date(props.endsAt);
  const countdown = (textStyle: "title" | "title2" | "title3" | "caption") => (
    <Text date={ends} dateStyle="timer" modifiers={[font({ textStyle, weight: "semibold" }), monospacedDigit(), foregroundStyle(accent), frame({ maxWidth: 80 })]} />
  );
  const stop = <Button label={props.stopLabel} systemImage="stop.fill" target="stop" modifiers={[tint(accent), accessibilityLabel(props.stopLabel)]} />;
  return {
    banner: (
      <VStack alignment="leading" spacing={10} modifiers={[padding({ all: 16 }), widgetURL(props.url)]}>
        <HStack spacing={12}>
          <Image systemName={icon} modifiers={[font({ textStyle: "title2" }), foregroundStyle(accent), accessibilityHidden(true)]} />
          <VStack alignment="leading" spacing={2}>
            <Text modifiers={[font({ textStyle: "subheadline", weight: "semibold" }), lineLimit(1)]}>{props.title}</Text>
            <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle({ type: "hierarchical", style: "secondary" }), lineLimit(1)]}>{`${props.label} · ${props.untilLabel}`}</Text>
          </VStack>
          <Spacer />
          {countdown("title")}
        </HStack>
        <HStack spacing={10}>
          <ProgressView timerInterval={{ lower: new Date(props.startedAt), upper: ends }} countsDown={false} modifiers={[tint(accent)]} />
          {stop}
        </HStack>
      </VStack>
    ),
    compactLeading: <Image systemName={icon} modifiers={[foregroundStyle(accent)]} />,
    compactTrailing: countdown("caption"),
    minimal: <Image systemName={icon} modifiers={[foregroundStyle(accent)]} />,
    expandedLeading: (
      <HStack spacing={6}>
        <Image systemName={icon} modifiers={[foregroundStyle(accent)]} />
        <Text modifiers={[font({ textStyle: "footnote", weight: "medium" })]}>{props.label}</Text>
      </HStack>
    ),
    expandedTrailing: countdown("title3"),
    expandedBottom: (
      <HStack spacing={10}>
        <Text modifiers={[font({ textStyle: "subheadline", weight: "semibold" }), lineLimit(1)]}>{props.title}</Text>
        <Spacer />
        {stop}
      </HStack>
    ),
  };
}

// The meeting now: its title, the time left, "Open notes".
function FlowplanMeeting(props: MeetingProps, environment: LiveActivityEnvironment) {
  "widget";
  // One Flowplan accent and status palette with the widgets (flowplan#1147).
  const dark = environment?.colorScheme === "dark";
  const accent = dark ? "#8f93ff" : "#4146e6";
  const ends = new Date(props.end);
  const left = (textStyle: "title" | "title2" | "title3" | "caption") => (
    <Text date={ends} dateStyle="timer" modifiers={[font({ textStyle, weight: "semibold" }), monospacedDigit(), foregroundStyle(accent), frame({ maxWidth: 80 })]} />
  );
  const notes = (
    <Link destination={props.notesUrl} modifiers={[accessibilityLabel(props.notesLabel)]}>
      <HStack spacing={4}>
        <Image systemName="note.text" modifiers={[font({ textStyle: "footnote" }), foregroundStyle(accent)]} />
        <Text modifiers={[font({ textStyle: "footnote", weight: "semibold" }), foregroundStyle(accent)]}>{props.notesLabel}</Text>
      </HStack>
    </Link>
  );
  return {
    banner: (
      <VStack alignment="leading" spacing={10} modifiers={[padding({ all: 16 }), widgetURL(props.url)]}>
        <HStack spacing={12}>
          <Image systemName="person.2.fill" modifiers={[font({ textStyle: "title3" }), foregroundStyle(accent), accessibilityHidden(true)]} />
          <VStack alignment="leading" spacing={2}>
            <Text modifiers={[font({ textStyle: "subheadline", weight: "semibold" }), lineLimit(1)]}>{props.title}</Text>
            <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle({ type: "hierarchical", style: "secondary" }), lineLimit(1)]}>
              {props.calendar ? `${props.endsLabel} · ${props.calendar}` : props.endsLabel}
            </Text>
          </VStack>
          <Spacer />
          {left("title")}
        </HStack>
        <HStack>
          <ProgressView timerInterval={{ lower: new Date(props.start), upper: ends }} countsDown={false} modifiers={[tint(accent)]} />
        </HStack>
        {notes}
      </VStack>
    ),
    compactLeading: <Image systemName="person.2.fill" modifiers={[foregroundStyle(accent)]} />,
    compactTrailing: left("caption"),
    minimal: <Image systemName="person.2.fill" modifiers={[foregroundStyle(accent)]} />,
    expandedLeading: (
      <HStack spacing={6}>
        <Image systemName="person.2.fill" modifiers={[foregroundStyle(accent)]} />
        <Text modifiers={[font({ textStyle: "footnote", weight: "medium" })]}>{props.label}</Text>
      </HStack>
    ),
    expandedTrailing: left("title3"),
    expandedBottom: (
      <VStack alignment="leading" spacing={6}>
        <Text modifiers={[font({ textStyle: "subheadline", weight: "semibold" }), lineLimit(1)]}>{props.title}</Text>
        {notes}
      </VStack>
    ),
  };
}

// An import or export: name, what, a bar (moving stripes without an estimate).
function FlowplanJobs(props: JobsProps, environment: LiveActivityEnvironment) {
  "widget";
  // One Flowplan accent and status palette with the widgets (flowplan#1147).
  const dark = environment?.colorScheme === "dark";
  const accent = props.status === "failed" || props.status === "interrupted" ? (dark ? "#ff7a7a" : "#c23b3b") : props.status === "done" ? (dark ? "#68d391" : "#2f855a") : dark ? "#8f93ff" : "#4146e6";
  const icon = props.status === "done" ? "checkmark.circle.fill" : props.status === "running" ? "arrow.triangle.2.circlepath" : "exclamationmark.triangle.fill";
  const bar = props.progress >= 0 ? <ProgressView value={props.progress} modifiers={[tint(accent)]} /> : <ProgressView modifiers={[tint(accent)]} />;
  const percent = props.progress >= 0 ? `${Math.round(props.progress * 100)} %` : props.statusLabel;
  return {
    banner: (
      <VStack alignment="leading" spacing={10} modifiers={[padding({ all: 16 }), widgetURL(props.url)]}>
        <HStack spacing={12}>
          <Image systemName={icon} modifiers={[font({ textStyle: "title3" }), foregroundStyle(accent), accessibilityHidden(true)]} />
          <VStack alignment="leading" spacing={2}>
            <Text modifiers={[font({ textStyle: "subheadline", weight: "semibold" }), lineLimit(1)]}>{props.label ? `${props.name}: ${props.label}` : props.name}</Text>
            <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle({ type: "hierarchical", style: "secondary" }), lineLimit(1)]}>
              {props.more ? `${props.statusLabel} · +${props.more}` : props.statusLabel}
            </Text>
          </VStack>
          <Spacer />
          <Text modifiers={[font({ textStyle: "subheadline", weight: "semibold" }), monospacedDigit(), foregroundStyle(accent)]}>{percent}</Text>
        </HStack>
        {props.status === "running" ? bar : null}
      </VStack>
    ),
    compactLeading: <Image systemName={icon} modifiers={[foregroundStyle(accent)]} />,
    compactTrailing: <Text modifiers={[font({ textStyle: "footnote", weight: "semibold" }), monospacedDigit(), foregroundStyle(accent)]}>{props.progress >= 0 ? `${Math.round(props.progress * 100)}%` : "…"}</Text>,
    minimal: <Image systemName={icon} modifiers={[foregroundStyle(accent)]} />,
    expandedLeading: (
      <HStack spacing={6}>
        <Image systemName={icon} modifiers={[foregroundStyle(accent)]} />
        <Text modifiers={[font({ textStyle: "footnote", weight: "medium" })]}>{props.name}</Text>
      </HStack>
    ),
    expandedTrailing: <Text modifiers={[font({ textStyle: "subheadline", weight: "semibold" }), monospacedDigit(), foregroundStyle(accent)]}>{percent}</Text>,
    expandedBottom: (
      <VStack alignment="leading" spacing={6}>
        <Text modifiers={[font({ textStyle: "subheadline" }), lineLimit(1)]}>{props.label || props.title}</Text>
        {props.status === "running" ? bar : null}
      </VStack>
    ),
  };
}

// An incident of the instance (administrators), only while it lasts.
function FlowplanIncident(props: IncidentProps, environment: LiveActivityEnvironment) {
  "widget";
  // One Flowplan accent and status palette with the widgets (flowplan#1147).
  const dark = environment?.colorScheme === "dark";
  const accent = props.level === "critical" ? (dark ? "#ff7a7a" : "#c23b3b") : dark ? "#f6c25b" : "#b7791f";
  const icon = props.level === "critical" ? "xmark.octagon.fill" : "exclamationmark.triangle.fill";
  return {
    banner: (
      <HStack spacing={12} modifiers={[padding({ all: 16 }), widgetURL(props.url)]}>
        <Image systemName={icon} modifiers={[font({ textStyle: "title2" }), foregroundStyle(accent), accessibilityHidden(true)]} />
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={[font({ textStyle: "caption", weight: "semibold" }), foregroundStyle(accent)]}>{`${props.title} · ${props.levelLabel}`}</Text>
          <Text modifiers={[font({ textStyle: "subheadline", weight: "semibold" }), lineLimit(2)]}>{props.headline}</Text>
          {props.detail ? <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle({ type: "hierarchical", style: "secondary" })]}>{props.detail}</Text> : null}
        </VStack>
        <Spacer />
      </HStack>
    ),
    compactLeading: <Image systemName={icon} modifiers={[foregroundStyle(accent)]} />,
    compactTrailing: <Text modifiers={[font({ textStyle: "caption", weight: "semibold" }), foregroundStyle(accent)]}>{props.levelLabel}</Text>,
    minimal: <Image systemName={icon} modifiers={[foregroundStyle(accent)]} />,
    expandedLeading: <Image systemName={icon} modifiers={[font({ textStyle: "title3" }), foregroundStyle(accent)]} />,
    expandedTrailing: <Text modifiers={[font({ textStyle: "footnote", weight: "semibold" }), foregroundStyle(accent)]}>{props.levelLabel}</Text>,
    expandedBottom: (
      <VStack alignment="leading" spacing={2}>
        <Text modifiers={[font({ textStyle: "subheadline", weight: "semibold" }), lineLimit(2)]}>{props.headline}</Text>
        {props.detail ? <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle({ type: "hierarchical", style: "secondary" })]}>{props.detail}</Text> : null}
      </VStack>
    ),
  };
}

// A voice memo being recorded in the app: the running time, "Stop".
function FlowplanRecording(props: RecordingProps) {
  "widget";
  const accent = "#e5484d";
  const since = new Date(props.start);
  const clockView = (textStyle: "title" | "title2" | "title3" | "caption") => (
    <Text date={since} dateStyle="timer" modifiers={[font({ textStyle, weight: "semibold" }), monospacedDigit(), foregroundStyle(accent), frame({ maxWidth: 80 })]} />
  );
  const stop = <Button label={props.stopLabel} systemImage="stop.fill" target="stop" modifiers={[tint(accent), accessibilityLabel(props.stopLabel)]} />;
  return {
    banner: (
      <HStack spacing={12} modifiers={[padding({ all: 16 }), widgetURL(props.url)]}>
        <Image systemName="mic.fill" modifiers={[font({ textStyle: "title2" }), foregroundStyle(accent), accessibilityHidden(true)]} />
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={[font({ textStyle: "subheadline", weight: "semibold" })]}>{props.title}</Text>
          <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle({ type: "hierarchical", style: "secondary" })]}>{props.label}</Text>
        </VStack>
        <Spacer />
        {clockView("title")}
        {stop}
      </HStack>
    ),
    compactLeading: <Image systemName="mic.fill" modifiers={[foregroundStyle(accent)]} />,
    compactTrailing: clockView("caption"),
    minimal: <Image systemName="mic.fill" modifiers={[foregroundStyle(accent)]} />,
    expandedLeading: (
      <HStack spacing={6}>
        <Image systemName="mic.fill" modifiers={[foregroundStyle(accent)]} />
        <Text modifiers={[font({ textStyle: "footnote", weight: "medium" })]}>{props.label}</Text>
      </HStack>
    ),
    expandedTrailing: clockView("title3"),
    expandedBottom: (
      <HStack>
        <Text modifiers={[font({ textStyle: "subheadline", weight: "semibold" })]}>{props.title}</Text>
        <Spacer />
        {stop}
      </HStack>
    ),
  };
}

// The widget gallery and the placeholder show made-up tasks (initial props;
// the real timeline replaces them once the app has written one). Created
// again in the person's language once the app knows it (samples below).
const samples = (lang: Locale) => {
  const summary = sampleSummary(lang);
  const admin = { kind: "data" as const, data: sampleAdminSummary() };
  return {
    tasks: widgetProps(tasksProps(summary, lang)),
    inbox: widgetProps(inboxProps(summary, lang)),
    status: widgetProps(statusProps(admin, lang)),
    live: widgetProps(liveProps(admin, lang)),
    storage: widgetProps(storageProps(admin, lang)),
  };
};
const english = samples("en");
export let tasksWidget = createWidget<TasksWidgetProps, TasksConfig>("FlowplanTasks", FlowplanTasks, english.tasks);
export let inboxWidget = createWidget<InboxWidgetProps>("FlowplanInbox", FlowplanInbox, english.inbox);
export let adminStatusWidget = createWidget<AdminStatusProps, InstanceConfig>("FlowplanInstance", FlowplanInstance, english.status);
export let adminLiveWidget = createWidget<AdminLiveProps, LiveConfig>("FlowplanLive", FlowplanLive, english.live);
export let adminStorageWidget = createWidget<AdminStorageProps, StorageConfig>("FlowplanStorage", FlowplanStorage, english.storage);
let samplesLocale: Locale = "en";
export function localizeSamples(lang: Locale) {
  if (lang === samplesLocale) return;
  samplesLocale = lang;
  const sample = samples(lang);
  tasksWidget = createWidget<TasksWidgetProps, TasksConfig>("FlowplanTasks", FlowplanTasks, sample.tasks);
  inboxWidget = createWidget<InboxWidgetProps>("FlowplanInbox", FlowplanInbox, sample.inbox);
  adminStatusWidget = createWidget<AdminStatusProps, InstanceConfig>("FlowplanInstance", FlowplanInstance, sample.status);
  adminLiveWidget = createWidget<AdminLiveProps, LiveConfig>("FlowplanLive", FlowplanLive, sample.live);
  adminStorageWidget = createWidget<AdminStorageProps, StorageConfig>("FlowplanStorage", FlowplanStorage, sample.storage);
}
export const timerActivity = createLiveActivity<TimerProps>("FlowplanTimer", FlowplanTimer);
export const liveActivities = {
  focus: createLiveActivity<FocusProps>("FlowplanFocus", FlowplanFocus),
  meeting: createLiveActivity<MeetingProps>("FlowplanMeeting", FlowplanMeeting),
  jobs: createLiveActivity<JobsProps>("FlowplanJobs", FlowplanJobs),
  incident: createLiveActivity<IncidentProps>("FlowplanIncident", FlowplanIncident),
  recording: createLiveActivity<RecordingProps>("FlowplanRecording", FlowplanRecording),
};
