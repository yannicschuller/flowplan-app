// Android: the configurable widgets, drawn from React into RemoteViews
// (react-native-android-widget). Same content as on iOS (present.ts makes
// the texts); small widgets show less. Taps on a checkbox, "read", "Done" or
// the timer run the action in the background (widget-task.ts →
// native/suite.ts), everything else opens the page in the app – in the
// widget's own profile ("Join" opens the video call).
//
// One look with iOS (flowplan#1147, "calm with accent"): a neutral light or
// dark surface, the header's symbol and title in the accent, the accent only
// for what stands out (numbers, check marks, buttons, bars); the same
// spacing (16 dp inside, 8 dp between header, body and footer), type scale
// (sp: 13 header, 14 rows, 12 details, 11 footer and headings), the
// launcher's corner radii (Android 12+, widgetRadii), footer, empty and
// closed states as the Swift widgets (plugins/widget-suite/ios). Symbols are
// vector drawings (android-icons.ts), not glyphs of a font. Rows with a
// button (a checkbox, "read") are 40 dp high – a tap target; rows that only
// open a page are denser (32 dp), as on iOS.
import { FlexWidget, SvgWidget, TextWidget } from "react-native-android-widget";
import { DARK, hex, LIGHT, widgetThemes, type Theme } from "./android";
import { accentThemes, type Themes } from "../android/theme";
import { widgetRadii } from "../../modules/flowplan-android/src";
import { CLOSED_ICONS, iconSvg, KIND_ICONS, pageIcon, type IconName } from "./android-icons";
import { groupedRows, myDayRows, MYDAY_TALL, taskRows, type CockpitTile, type HabitsView, type ProfileBadge, type SuiteView, type TaskRow } from "./present";
import type { Accent } from "./suite";

// What a tap does (clickAction); the data is what the action needs.
export const SUITE_CLICKS = {
  complete: "SUITE_COMPLETE",
  habit: "SUITE_HABIT",
  read: "SUITE_READ",
  readAll: "SUITE_READ_ALL",
  timerStart: "SUITE_TIMER_START",
  timerStop: "SUITE_TIMER_STOP",
  inboxRead: "SUITE_INBOX_READ",
  inboxReadAll: "SUITE_INBOX_READ_ALL",
  deadlineDone: "SUITE_DEADLINE_DONE",
} as const;

// The grid (dp) and type scale (sp), the same steps as iOS's FPGrid and
// text styles.
export const GRID = { pad: 16, section: 8, header: 20, row: 32, tapRow: 40, heading: 20, footer: 16 } as const;
export const TYPE = { header: 13, body: 14, detail: 12, caption: 11, big: 34, bigSmall: 28 } as const;

type Size = { width: number; height: number };
// The corner radii: the launcher's, Material 3's defaults before Android 12.
export type Radii = { background: number; inner: number };
const DEFAULT_RADII: Radii = { background: 24, inner: 12 };
export function suiteRadii(): Radii {
  const radii = widgetRadii();
  return radii && radii.background > 0 ? { background: Math.min(40, radii.background), inner: Math.min(28, Math.max(4, radii.inner)) } : DEFAULT_RADII;
}
type Look = { theme: Theme; radii: Radii; dark: boolean };

const frame = ({ theme, radii }: Look) =>
  ({ height: "match_parent", width: "match_parent", flexDirection: "column", padding: GRID.pad, backgroundColor: hex(theme.background), borderRadius: radii.background }) as const;

function Icon({ name, color, size = 16, on, style }: { name: IconName; color: string; size?: number; on?: string; style?: Record<string, unknown> }) {
  return <SvgWidget svg={iconSvg(name, color, on)} style={{ width: size, height: size, ...(style ?? {}) }} />;
}

// The header of every widget: symbol and title in the accent, the
// profile's dot (more than one profile), a quiet counter on the right.
function Header({ icon, title, trailing, theme, profile, dark, late }: { icon: IconName; title: string; trailing?: string; theme: Theme; profile?: ProfileBadge; dark: boolean; late?: boolean }) {
  return (
    <FlexWidget style={{ flexDirection: "row", width: "match_parent", alignItems: "center", height: GRID.header, marginBottom: GRID.section }}>
      <Icon name={icon} color={theme.brand} size={16} style={{ marginRight: 6 }} />
      <FlexWidget style={{ flex: 1, flexDirection: "row", alignItems: "center" }}>
        <TextWidget text={title} maxLines={1} truncate="END" style={{ fontSize: TYPE.header, fontWeight: "600", color: hex(theme.brand) }} />
        {profile ? <Icon name="dot" color={dark ? profile.dark : profile.light} size={8} style={{ marginLeft: 6 }} /> : null}
      </FlexWidget>
      {trailing ? <TextWidget text={trailing} maxLines={1} style={{ fontSize: TYPE.detail, fontWeight: "500", color: hex(late ? theme.late : theme.muted), marginLeft: 8 }} /> : null}
    </FlexWidget>
  );
}

function Row({
  text,
  detail,
  right,
  url,
  theme,
  late,
  done,
  alert,
  spoken,
}: {
  text: string;
  detail?: string;
  right?: string;
  url: string;
  theme: Theme;
  late?: boolean;
  done?: boolean;
  alert?: boolean;
  // Said instead of the text (a task just checked off).
  spoken?: string;
}) {
  return (
    <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: url }} style={{ flex: 1, flexDirection: "row", alignItems: "center", height: "match_parent" }} accessibilityLabel={[spoken ?? text, detail, right].filter(Boolean).join(", ")}>
      <FlexWidget style={{ flex: 1, flexDirection: "column" }}>
        <TextWidget text={text} maxLines={1} truncate="END" style={{ fontSize: TYPE.body, color: hex(done ? theme.muted : theme.text) }} />
        {detail ? <TextWidget text={detail} maxLines={1} truncate="END" style={{ fontSize: TYPE.detail, fontWeight: alert ? "500" : "400", color: hex(alert ? theme.late : theme.muted) }} /> : null}
      </FlexWidget>
      {right ? <TextWidget text={right} maxLines={1} style={{ fontSize: TYPE.detail, fontWeight: "500", color: hex(late ? theme.late : theme.muted), marginLeft: 8 }} /> : null}
    </FlexWidget>
  );
}

// A round tap target with a symbol (checkbox, read, play, stop): 40 dp.
function Tap({ icon, action, data, label, theme, filled }: { icon: IconName; action: string; data: Record<string, unknown>; label: string; theme: Theme; filled?: boolean }) {
  return (
    <FlexWidget
      clickAction={action}
      clickActionData={data}
      accessibilityLabel={label}
      style={{ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", marginRight: 4, ...(filled ? { backgroundColor: hex(theme.line) } : {}) }}
    >
      <Icon name={icon} color={filled ? theme.brand : theme.muted} size={filled ? 16 : 22} />
    </FlexWidget>
  );
}

// Drawn done: a checked circle in the accent that is no longer a tap target.
function Checked({ theme }: { theme: Theme }) {
  return (
    <FlexWidget style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center", marginRight: 4 }}>
      <Icon name="checkCircle" color={theme.brand} on={theme.background} size={22} />
    </FlexWidget>
  );
}

// react-native-android-widget calls each component and builds what it returns:
// one that returns null breaks the whole widget (flowplan#1634). A part that
// may be missing is therefore no component but a function called in braces,
// {notice(…)} – a null child is left out (test/widgets-android-tree.test.ts).

// Why the last tap did not work (until the next refresh).
function notice(text: string | undefined, theme: Theme) {
  return text ? <TextWidget text={text} maxLines={1} truncate="END" style={{ fontSize: TYPE.detail, fontWeight: "500", color: hex(theme.late) }} /> : null;
}

// The last update, quiet at the bottom ("Updated 14:05"); older than an
// hour the warning symbol and "As of 01:10" – the same words and look as iOS
// (FPFooter). With more than one profile, the profile's name after it.
// Small widgets: only the warning.
function footer(view: SuiteView, theme: Theme, small: boolean) {
  if (!view.updated || (small && !view.old)) return null;
  const text = view.profile && !small ? `${view.updated} · ${view.profile.name}` : view.updated;
  return (
    <FlexWidget style={{ width: "match_parent", flexDirection: "row", alignItems: "center", marginTop: GRID.section, height: 14 }}>
      {view.old ? <Icon name="warn" color={theme.warn} size={12} style={{ marginRight: 4 }} /> : null}
      <TextWidget text={text} maxLines={1} truncate="END" style={{ fontSize: TYPE.caption, color: hex(theme.muted) }} />
    </FlexWidget>
  );
}

// The heading of a group in a list (Overdue, Today, Later).
function Heading({ text, theme, late }: { text: string; theme: Theme; late?: boolean }) {
  return <TextWidget text={text.toUpperCase()} maxLines={1} style={{ fontSize: TYPE.caption, fontWeight: "600", color: hex(late ? theme.late : theme.muted), marginTop: 4 }} />;
}

// An empty list with a purpose: its symbol, what it means, and – where
// there is one – what to do next in the accent ("New task").
function Empty({ icon, text, add, theme }: { icon: IconName; text: string; add?: { label: string; url: string }; theme: Theme }) {
  return (
    <FlexWidget style={{ flex: 1, justifyContent: "center", width: "match_parent", flexDirection: "column" }}>
      <FlexWidget style={{ flexDirection: "row", alignItems: "center", width: "match_parent" }}>
        <Icon name={icon} color={theme.muted} size={20} style={{ marginRight: 8 }} />
        <FlexWidget style={{ flex: 1 }}>
          <TextWidget text={text} maxLines={2} style={{ fontSize: TYPE.body, fontWeight: "500", color: hex(theme.muted) }} />
        </FlexWidget>
      </FlexWidget>
      {add ? <AddButton add={add} theme={theme} /> : null}
    </FlexWidget>
  );
}

// The quick add of an empty list ("New task": quick capture for a task).
function AddButton({ add, theme }: { add: { label: string; url: string }; theme: Theme }) {
  return (
    <FlexWidget
      clickAction="OPEN_URI"
      clickActionData={{ uri: add.url }}
      accessibilityLabel={add.label}
      style={{ height: 40, paddingHorizontal: 16, borderRadius: 20, backgroundColor: hex(theme.line), alignItems: "center", justifyContent: "center", flexDirection: "row", marginTop: GRID.section }}
    >
      <Icon name="plus" color={theme.brand} size={16} style={{ marginRight: 6 }} />
      <TextWidget text={add.label} maxLines={1} style={{ fontSize: TYPE.body, fontWeight: "600", color: hex(theme.brand) }} />
    </FlexWidget>
  );
}

// A filled button in the accent ("Join", "Done").
function Filled({ label, icon, theme, click }: { label: string; icon: IconName; theme: Theme; click: { clickAction: string; clickActionData: Record<string, unknown> } }) {
  return (
    <FlexWidget
      {...click}
      accessibilityLabel={label}
      style={{ height: 40, paddingHorizontal: 16, borderRadius: 20, backgroundColor: hex(theme.brand), alignItems: "center", justifyContent: "center", flexDirection: "row", marginTop: GRID.section }}
    >
      <Icon name={icon} color={theme.background} size={16} style={{ marginRight: 6 }} />
      <TextWidget text={label} maxLines={1} style={{ fontSize: TYPE.body, fontWeight: "600", color: hex(theme.background) }} />
    </FlexWidget>
  );
}

// One task in one 40 dp row: its checkbox (or drawn done), text and due day.
function TaskLine({ item, widgetId, theme, detail, due }: { item: TaskRow; widgetId: number; theme: Theme; detail: boolean; due: boolean }) {
  return (
    <FlexWidget style={{ flexDirection: "row", width: "match_parent", alignItems: "center", height: GRID.tapRow }}>
      {item.done ? (
        <Checked theme={theme} />
      ) : item.complete ? (
        <Tap icon="circle" action={SUITE_CLICKS.complete} data={{ widgetId, ...item.complete }} label={item.spoken ?? item.text} theme={theme} />
      ) : (
        <FlexWidget style={{ width: 44 }} />
      )}
      <Row text={item.text} detail={item.hint || (detail ? item.detail : "")} alert={!!item.hint} done={item.done} spoken={item.done && item.spoken} right={due ? item.due : ""} late={item.late} url={item.url} theme={theme} />
    </FlexWidget>
  );
}

// The habits side by side, each a checkbox with its name (40 dp high).
function HabitTaps({ habits, max, today, widgetId, theme }: { habits: HabitsView; max: number; today: string; widgetId: number; theme: Theme }) {
  return (
    <FlexWidget style={{ flexDirection: "row", width: "match_parent", height: GRID.tapRow, alignItems: "center" }}>
      {habits.items.slice(0, max).map((habit) => (
        <FlexWidget key={habit.fieldId} style={{ flex: 1, width: 0, flexDirection: "row", alignItems: "center", height: GRID.tapRow }}>
          {habit.canWrite ? (
            habit.done ? (
              <FlexWidget clickAction={SUITE_CLICKS.habit} clickActionData={{ widgetId, pageId: habit.pageId, fieldId: habit.fieldId, done: false, today }} accessibilityLabel={habit.spoken} style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center", marginRight: 4 }}>
                <Icon name="checkCircle" color={theme.brand} on={theme.background} size={22} />
              </FlexWidget>
            ) : (
              <Tap icon="circle" action={SUITE_CLICKS.habit} data={{ widgetId, pageId: habit.pageId, fieldId: habit.fieldId, done: true, today }} label={habit.spoken} theme={theme} />
            )
          ) : (
            <Icon name={habit.done ? "checkCircle" : "circle"} color={theme.muted} on={theme.background} size={20} style={{ marginRight: 6 }} />
          )}
          <FlexWidget style={{ flex: 1 }}>
            <TextWidget text={habit.name} maxLines={1} truncate="END" style={{ fontSize: TYPE.detail + 1, color: hex(habit.done ? theme.muted : theme.text) }} />
          </FlexWidget>
        </FlexWidget>
      ))}
    </FlexWidget>
  );
}

function Big({ value, label, theme, size = TYPE.big, color }: { value: string; label: string; theme: Theme; size?: number; color?: string }) {
  return (
    <FlexWidget style={{ flexDirection: "column" }}>
      <TextWidget text={value} maxLines={1} style={{ fontSize: size, fontWeight: "700", color: hex(color ?? theme.text) }} />
      {label ? <TextWidget text={label} maxLines={2} style={{ fontSize: TYPE.detail, color: hex(theme.muted) }} /> : null}
    </FlexWidget>
  );
}

// A bar from 0 to 1.
function Bar({ share, theme, color, height = 4 }: { share: number; theme: Theme; color?: string; height?: number }) {
  const filled = Math.round(Math.min(1, Math.max(0, share)) * 100);
  return (
    <FlexWidget style={{ flexDirection: "row", width: "match_parent", height, borderRadius: height / 2, backgroundColor: hex(theme.line), marginTop: 4 }}>
      {filled > 0 ? <FlexWidget style={{ flex: filled, height, borderRadius: height / 2, backgroundColor: hex(color ?? theme.brand) }} /> : null}
      {filled < 100 ? <FlexWidget style={{ flex: 100 - filled, height }} /> : null}
    </FlexWidget>
  );
}

// Columns from the lowest to the highest value (counter, key figure, live).
function spark(values: number[], theme: Theme, light?: boolean[]) {
  if (values.length < 2) return null;
  const height = 30;
  const min = Math.min(...values),
    max = Math.max(...values);
  return (
    <FlexWidget style={{ flexDirection: "row", width: "match_parent", height, alignItems: "flex-end", marginTop: 6 }}>
      {values.map((value, index) => (
        <FlexWidget
          key={index}
          style={{
            flex: 1,
            marginLeft: 1,
            borderRadius: 1,
            height: Math.max(2, Math.round(((value - min) / Math.max(1e-9, max - min)) * (height - 4)) + 2),
            backgroundColor: hex(light?.[index] ? theme.line : theme.brand),
          }}
        />
      ))}
    </FlexWidget>
  );
}

// A ring from 0 to 1 (the progress widget), as an SVG: the track and the
// part done in the accent, starting at the top.
export function ringSvg(share: number, color: string, track: string) {
  const HEX = /^#[0-9a-f]{6}$/i;
  const c = HEX.test(color) ? color : "#000000",
    k = HEX.test(track) ? track : "#cccccc";
  const radius = 9.5,
    length = 2 * Math.PI * radius;
  const done = Math.min(1, Math.max(0, Number.isFinite(share) ? share : 0)) * length;
  const arc = done > 0 ? `<circle cx="12" cy="12" r="${radius}" stroke="${c}" stroke-dasharray="${done.toFixed(2)} ${length.toFixed(2)}" transform="rotate(-90 12 12)"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke-width="3" stroke-linecap="round"><circle cx="12" cy="12" r="${radius}" stroke="${k}"/>${arc}</svg>`;
}

// One number of the cockpit: its value (in the status palette's colour
// where it needs attention) over what it is.
function Tiles({ tiles, theme, radius }: { tiles: CockpitTile[]; theme: Theme; radius: number }) {
  return (
    <FlexWidget style={{ flexDirection: "row", width: "match_parent", marginTop: GRID.section }}>
      {tiles.map((tile, index) => (
        <FlexWidget
          key={tile.id}
          accessibilityLabel={`${tile.label}: ${tile.value}`}
          style={{ flex: 1, width: 0, flexDirection: "column", marginLeft: index ? 6 : 0, paddingHorizontal: 8, paddingVertical: 6, borderRadius: radius, backgroundColor: hex(theme.line) }}
        >
          <TextWidget text={tile.value} maxLines={1} truncate="END" style={{ fontSize: 15, fontWeight: "700", color: hex(tile.tone === "late" || tile.tone === "warn" ? toneColor(tile.tone, theme) : theme.text) }} />
          <TextWidget text={tile.label} maxLines={1} truncate="END" style={{ fontSize: TYPE.caption, color: hex(theme.muted) }} />
        </FlexWidget>
      ))}
    </FlexWidget>
  );
}

// The status palette's colour of a tone (late / warn / good).
const toneColor = (tone: string, theme: Theme) => (tone === "late" ? theme.late : tone === "warn" ? theme.warn : tone === "good" ? theme.ok : theme.text);

// Every widget: its content and the footer (not on quick capture).
function SuiteWidget(props: { view: SuiteView; size: Size; look: Look; widgetId: number }) {
  const { view, size, look } = props;
  const content = SuiteContent(props);
  if (view.state === "closed" || view.state === "capture" || !view.updated || (size.width < 200 && !view.old)) return content;
  return (
    <FlexWidget style={frame(look)}>
      <FlexWidget style={{ flex: 1, width: "match_parent", flexDirection: "column" }}>{content}</FlexWidget>
      {footer(view, look.theme, size.width < 200)}
    </FlexWidget>
  );
}

// The rows of a list that fit: the header and the footer taken off, up to
// ten. `row`: 40 dp for rows with a button, 32 dp for rows that only open a
// page.
export function suiteRows(size: Size, footer = true, row: number = GRID.tapRow) {
  return Math.max(1, Math.min(10, Math.floor((size.height - 2 * GRID.pad - GRID.header - GRID.section - (footer ? GRID.footer + GRID.section : 0) + 8) / row)));
}

function SuiteContent({ view, size, look, widgetId }: { view: SuiteView; size: Size; look: Look; widgetId: number }) {
  const { theme, radii, dark } = look;
  // Inside SuiteWidget's frame (with the footer) the content has no frame
  // of its own.
  const framed = view.state === "closed" || view.state === "capture" || !view.updated || (size.width < 200 && !view.old);
  const box = framed ? frame(look) : ({ height: "match_parent", width: "match_parent", flexDirection: "column" } as const);
  const small = size.width < 200;
  const rows = suiteRows(size, !framed);
  const denseRows = suiteRows(size, !framed, GRID.row);
  const header = (trailing?: string, icon: IconName = KIND_ICONS[view.kind], late?: boolean) => (
    <Header icon={icon} title={view.title} trailing={trailing} theme={theme} profile={view.profile} dark={dark} late={late} />
  );
  switch (view.state) {
    case "closed":
      // Closed in the widget's own colours (the last answer's theme):
      // signed out, offline or refused does not turn Flowplan blue.
      return (
        <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={box} accessibilityLabel={`${view.title}: ${view.message}`}>
          {header()}
          <FlexWidget style={{ flex: 1, justifyContent: "center", width: "match_parent", flexDirection: "column" }}>
            <Icon name={CLOSED_ICONS[view.reason]} color={theme.muted} size={24} style={{ marginBottom: 6 }} />
            <TextWidget text={view.message} maxLines={3} style={{ fontSize: TYPE.body, fontWeight: "500", color: hex(theme.muted) }} />
          </FlexWidget>
        </FlexWidget>
      );
    case "capture": {
      const buttons = small ? view.buttons.slice(0, 1) : view.buttons;
      const icon = { note: "pencil", task: "task", voice: "mic", photo: "camera" } as const;
      return (
        <FlexWidget style={box}>
          {header(small ? "" : view.target)}
          <FlexWidget style={{ flex: 1, flexDirection: "row", width: "match_parent", alignItems: "center" }}>
            {buttons.map((button, index) => (
              <FlexWidget
                key={button.id}
                clickAction="OPEN_URI"
                clickActionData={{ uri: button.url }}
                accessibilityLabel={button.label}
                style={{
                  flex: 1,
                  height: "match_parent",
                  marginLeft: index ? 8 : 0,
                  borderRadius: radii.inner,
                  backgroundColor: hex(theme.line),
                  alignItems: "center",
                  justifyContent: "center",
                  flexDirection: "column",
                }}
              >
                <Icon name={icon[button.id]} color={theme.brand} size={22} />
                <TextWidget text={button.label} maxLines={1} style={{ fontSize: TYPE.detail, fontWeight: "500", color: hex(theme.text), marginTop: 4 }} />
              </FlexWidget>
            ))}
          </FlexWidget>
        </FlexWidget>
      );
    }
    case "tasks":
      // The counter "24 open · 10 overdue" (small: "24 open"), grouped
      // Overdue / Today / Later when tall; empty: "All done" and "New task".
      return (
        <FlexWidget style={box}>
          <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={{ width: "match_parent" }}>
            {header(view.items.length ? (small ? view.short : view.headline) : "")}
          </FlexWidget>
          {view.items.length ? null : <Empty icon="task" text={view.empty} add={small ? undefined : view.add} theme={theme} />}
          {taskRows(view.items, rows).map(({ item, heading, showDue }, index) => (
            <FlexWidget key={index} style={{ width: "match_parent", flexDirection: "column" }}>
              {heading !== undefined ? <Heading text={view.groups[heading]} late={heading === 0} theme={theme} /> : null}
              <TaskLine item={item} widgetId={widgetId} theme={theme} detail={!small} due={!small && showDue} />
            </FlexWidget>
          ))}
        </FlexWidget>
      );
    case "calendar":
      // Small: the next appointment with its countdown and "Join".
      if (small && view.next) {
        const next = view.next;
        return (
          <FlexWidget style={box}>
            <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: next.url }} style={{ width: "match_parent", flexDirection: "column" }} accessibilityLabel={[next.title, next.when, next.countdown].filter(Boolean).join(", ")}>
              {header(view.unread ? `@ ${view.unread}` : "", "calendarDot")}
              {next.countdown ? <TextWidget text={next.countdown} maxLines={1} style={{ fontSize: 20, fontWeight: "700", color: hex(theme.brand) }} /> : null}
              <TextWidget text={next.title} maxLines={2} truncate="END" style={{ fontSize: 16, fontWeight: "600", color: hex(theme.text) }} />
              <TextWidget text={next.when} maxLines={1} truncate="END" style={{ fontSize: TYPE.detail, color: hex(theme.muted), marginTop: 2 }} />
            </FlexWidget>
            <FlexWidget style={{ flex: 1 }} />
            {next.join ? <Filled label={view.joinLabel} icon="video" theme={theme} click={{ clickAction: "OPEN_URI", clickActionData: { uri: next.join } }} /> : null}
          </FlexWidget>
        );
      }
      {
        // Several days: the day ("Tomorrow", "Friday") above its first
        // entry where there is room, otherwise in front of the time.
        const days = groupedRows(view.items, denseRows, (item) => item.dayLabel, 3);
        const unread = view.unread ? `@ ${view.unread}` : "";
        return (
          <FlexWidget style={box}>
            <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={{ width: "match_parent" }}>
              {header(small ? unread : [unread, view.date].filter(Boolean).join(" · "))}
            </FlexWidget>
            {view.items.length ? null : <Empty icon="sun" text={view.empty} theme={theme} />}
            {days.rows.map(({ item, heading }, index) => (
              <FlexWidget key={index} style={{ width: "match_parent", flexDirection: "column" }}>
                {heading ? <Heading text={heading} theme={theme} /> : null}
                <FlexWidget style={{ flexDirection: "row", width: "match_parent", alignItems: "center", height: GRID.row }}>
                  <TextWidget text={item.day && !days.headings ? `${item.day} ${item.when}` : item.when} maxLines={1} style={{ fontSize: TYPE.detail, color: hex(theme.muted), width: small ? 46 : 80 }} />
                  <FlexWidget style={{ width: 3, height: 16, borderRadius: 2, backgroundColor: hex(item.task ? theme.muted : theme.brand), marginRight: 8 }} />
                  <Row text={item.title} right={small ? "" : item.calendar} url={item.url} theme={theme} />
                </FlexWidget>
              </FlexWidget>
            ))}
          </FlexWidget>
        );
      }
    case "list": {
      const two = !small && view.items.some((item) => item.detail);
      return (
        <FlexWidget style={box}>
          <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={{ width: "match_parent" }}>
            {header(small ? "" : view.columns.join(" · "))}
          </FlexWidget>
          {view.items.length ? null : <Empty icon="star" text={view.empty} theme={theme} />}
          {view.items.slice(0, two ? rows : denseRows).map((item, index) => (
            <FlexWidget key={index} style={{ width: "match_parent", height: two ? GRID.tapRow : GRID.row, flexDirection: "row" }}>
              <Row text={item.title} detail={small ? "" : item.detail} url={item.url} theme={theme} />
            </FlexWidget>
          ))}
        </FlexWidget>
      );
    }
    case "counter":
      return (
        <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={box} accessibilityLabel={`${view.title}: ${view.value} ${view.label}`}>
          {header(small ? "" : view.delta)}
          <FlexWidget style={{ flex: 1 }} />
          <Big value={view.value} label={[view.label, view.group, small ? view.delta : ""].filter(Boolean).join(" · ")} theme={theme} size={small ? TYPE.bigSmall : TYPE.big} />
          {/* Estimated days lighter. */}
          {small ? null : spark(view.history.map((h) => h.value), theme, view.history.map((h) => h.estimated))}
          {!small && view.estimated ? <TextWidget text={view.estimated} style={{ fontSize: TYPE.caption, color: hex(theme.muted), marginTop: 2 }} /> : null}
        </FlexWidget>
      );
    case "journal":
      return (
        <FlexWidget style={box}>
          {header(view.habits && !view.habits.protected ? `${view.habits.done}/${view.habits.total}` : "")}
          {view.journal ? (
            <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.journal.url }} style={{ width: "match_parent", flexDirection: "row", alignItems: "center", marginBottom: GRID.section }}>
              <Icon name={view.journal.protected ? "lock" : view.journal.written ? "checkCircle" : "pencil"} color={theme.brand} on={theme.background} size={22} style={{ marginRight: 10 }} />
              <FlexWidget style={{ flex: 1, flexDirection: "column" }}>
                <TextWidget text={view.journal.name} maxLines={1} style={{ fontSize: 15, fontWeight: "600", color: hex(theme.text) }} />
                <TextWidget text={view.journal.line} maxLines={1} style={{ fontSize: TYPE.detail, color: hex(theme.muted) }} />
              </FlexWidget>
            </FlexWidget>
          ) : null}
          {view.habits ? (
            <FlexWidget style={{ width: "match_parent", flexDirection: "column" }}>
              {view.habits.protected ? (
                <FlexWidget style={{ flexDirection: "row", alignItems: "center" }}>
                  <Icon name="lock" color={theme.muted} size={14} style={{ marginRight: 6 }} />
                  <TextWidget text={view.habits.line} maxLines={1} style={{ fontSize: TYPE.detail, color: hex(theme.muted) }} />
                </FlexWidget>
              ) : (
                <Heading text={view.habits.name} theme={theme} />
              )}
              {view.habits.items.slice(0, Math.max(1, rows - (view.journal ? 1 : 0))).map((habit) => (
                <FlexWidget key={habit.fieldId} style={{ flexDirection: "row", alignItems: "center", height: GRID.tapRow, width: "match_parent" }}>
                  {habit.canWrite ? (
                    <Tap
                      icon={habit.done ? "checkCircle" : "circle"}
                      action={SUITE_CLICKS.habit}
                      data={{ widgetId, pageId: habit.pageId, fieldId: habit.fieldId, done: !habit.done, today: view.today }}
                      label={habit.spoken}
                      theme={theme}
                    />
                  ) : (
                    <Icon name={habit.done ? "checkCircle" : "circle"} color={theme.muted} on={theme.background} size={20} style={{ marginRight: 8 }} />
                  )}
                  <TextWidget text={habit.name} maxLines={1} style={{ fontSize: TYPE.body, color: hex(habit.done ? theme.muted : theme.text) }} />
                </FlexWidget>
              ))}
              {notice(view.notice, theme)}
            </FlexWidget>
          ) : null}
        </FlexWidget>
      );
    case "time":
      return (
        <FlexWidget style={box}>
          <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={{ width: "match_parent" }}>
            {header(small ? "" : view.today)}
          </FlexWidget>
          <Big value={view.week} label={small ? view.today : ""} theme={theme} size={small ? TYPE.bigSmall : TYPE.big} />
          {!small && view.days.length ? (
            <FlexWidget style={{ flexDirection: "row", width: "match_parent", height: 34, alignItems: "flex-end", marginTop: 4 }}>
              {view.days.map((day, index) => (
                <FlexWidget key={index} style={{ flex: 1, marginLeft: 3, height: Math.max(3, Math.round(day.share * 30)), borderRadius: 2, backgroundColor: hex(day.today ? theme.brand : theme.line) }} />
              ))}
            </FlexWidget>
          ) : null}
          <FlexWidget style={{ flex: 1 }} />
          {view.timer ? (
            <FlexWidget style={{ flexDirection: "row", alignItems: "center", width: "match_parent", height: GRID.tapRow }}>
              <Tap icon="stop" action={SUITE_CLICKS.timerStop} data={{ widgetId }} label={view.stopLabel} theme={theme} filled />
              <Row text={view.timer.title} url={view.timer.url} theme={theme} />
            </FlexWidget>
          ) : view.start ? (
            <FlexWidget style={{ flexDirection: "row", alignItems: "center", width: "match_parent", height: GRID.tapRow }}>
              <Tap icon="play" action={SUITE_CLICKS.timerStart} data={{ widgetId, pageId: view.start.pageId, rowId: view.start.rowId, fieldId: view.start.fieldId }} label={view.startLabel} theme={theme} filled />
              <TextWidget text={view.start.title || view.startLabel} maxLines={1} style={{ fontSize: TYPE.body, color: hex(theme.text) }} />
            </FlexWidget>
          ) : (
            <TextWidget text={view.hint} maxLines={2} style={{ fontSize: TYPE.detail, color: hex(theme.muted) }} />
          )}
          {notice(view.notice, theme)}
        </FlexWidget>
      );
    case "mentions":
    case "inbox": {
      // The inbox (and the old mentions widget): newest first, "read" per
      // row and for all.
      const inbox = view.state === "inbox";
      const items = view.items.map((item) => ({ id: item.id, title: "title" in item ? item.title : item.text, text: "title" in item ? [item.text, item.when].filter(Boolean).join(" · ") : item.when, read: item.read, url: item.url }));
      const readAll = inbox ? SUITE_CLICKS.inboxReadAll : SUITE_CLICKS.readAll;
      return (
        <FlexWidget style={box}>
          <FlexWidget style={{ flexDirection: "row", width: "match_parent", alignItems: "flex-start" }}>
            <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={{ flex: 1 }}>
              {header(view.headline)}
            </FlexWidget>
            {items.some((item) => !item.read) && !small ? (
              // 40 dp like every other target, the negative margins into the
              // padding: the header stays as high and the symbol where it is.
              <FlexWidget clickAction={readAll} clickActionData={inbox ? { widgetId, filter: view.filter } : { widgetId }} accessibilityLabel={view.readAllLabel} style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center", marginLeft: 4, marginTop: -10, marginBottom: -2, marginRight: -11 }}>
                <Icon name="checkAll" color={theme.brand} size={18} />
              </FlexWidget>
            ) : null}
          </FlexWidget>
          {notice(view.notice, theme)}
          {items.length ? null : <Empty icon={inbox ? "tray" : "at"} text={view.empty} theme={theme} />}
          {items.slice(0, rows).map((item) => (
            <FlexWidget key={item.id} style={{ flexDirection: "row", width: "match_parent", alignItems: "center", height: GRID.tapRow }}>
              <Icon name="dot" color={item.read ? theme.background : theme.brand} size={8} style={{ marginRight: 8 }} />
              <Row text={item.title} detail={small ? "" : item.text} done={item.read} url={item.url} theme={theme} />
              {!item.read && !small ? (
                <Tap icon="mailOpen" action={inbox ? SUITE_CLICKS.inboxRead : SUITE_CLICKS.read} data={inbox ? { widgetId, id: item.id } : { widgetId, notificationId: item.id }} label={view.readLabel} theme={theme} />
              ) : null}
            </FlexWidget>
          ))}
        </FlexWidget>
      );
    }
    case "forms":
      return (
        <FlexWidget style={box}>
          <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={{ width: "match_parent" }}>
            {header(view.headline)}
          </FlexWidget>
          {view.items.length ? null : <Empty icon="form" text={view.empty} theme={theme} />}
          {view.items.slice(0, denseRows).map((item, index) => (
            <FlexWidget key={index} style={{ width: "match_parent", height: GRID.row, flexDirection: "row", alignItems: "center" }}>
              <Icon name="dot" color={item.isNew ? theme.brand : theme.background} size={8} style={{ marginRight: 8 }} />
              <Row text={item.title} right={item.when} url={item.url} theme={theme} />
            </FlexWidget>
          ))}
        </FlexWidget>
      );
    case "study":
      // "Karten fällig": the number, the next deck and the streak; wider
      // widgets list the decks (each starts its deck).
      return (
        <FlexWidget style={box}>
          <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={{ width: "match_parent" }} accessibilityLabel={`${view.title}: ${view.count}`}>
            {header(small ? "" : view.detail)}
          </FlexWidget>
          {small || !view.decks.length ? (
            <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.decks[0]?.url ?? view.url }} style={{ flex: 1, width: "match_parent", flexDirection: "column", justifyContent: "flex-end" }}>
              <Big value={view.count} label={view.label} theme={theme} size={small ? TYPE.bigSmall : TYPE.big} />
              {small && view.detail ? <TextWidget text={view.detail} maxLines={1} style={{ fontSize: TYPE.detail, color: hex(theme.muted) }} /> : null}
            </FlexWidget>
          ) : (
            <FlexWidget style={{ flex: 1, width: "match_parent", flexDirection: "row" }}>
              <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={{ width: 96, height: "match_parent", flexDirection: "column", justifyContent: "flex-end" }}>
                <Big value={view.count} label="" theme={theme} />
              </FlexWidget>
              <FlexWidget style={{ flex: 1, flexDirection: "column" }}>
                {view.decks.slice(0, denseRows).map((deck, index) => (
                  <FlexWidget key={index} style={{ width: "match_parent", height: GRID.row, flexDirection: "row", alignItems: "center" }}>
                    <Icon name="play" color={theme.brand} size={12} style={{ marginRight: 8 }} />
                    <Row text={deck.title} right={deck.due} url={deck.url} theme={theme} />
                  </FlexWidget>
                ))}
              </FlexWidget>
            </FlexWidget>
          )}
        </FlexWidget>
      );
    case "event": {
      // "Nächster Termin": the next appointment big with its countdown and
      // "Join" for a video call; taller widgets list what follows.
      const [next, ...later] = view.items;
      if (!next)
        return (
          <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={box}>
            {header()}
            <Empty icon="sun" text={view.empty} theme={theme} />
          </FlexWidget>
        );
      return (
        <FlexWidget style={box}>
          <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: next.url }} style={{ width: "match_parent", flexDirection: "column" }} accessibilityLabel={[next.title, next.when, next.countdown, next.location].filter(Boolean).join(", ")}>
            {header(small ? "" : next.countdown)}
            {small && next.countdown ? <TextWidget text={next.countdown} maxLines={1} style={{ fontSize: 20, fontWeight: "700", color: hex(theme.brand) }} /> : null}
            <TextWidget text={next.title} maxLines={small ? 2 : 1} truncate="END" style={{ fontSize: 16, fontWeight: "600", color: hex(theme.text) }} />
            <TextWidget text={[next.when, small ? "" : next.location || next.calendar].filter(Boolean).join(" · ")} maxLines={1} truncate="END" style={{ fontSize: TYPE.detail, color: hex(theme.muted), marginTop: 2 }} />
          </FlexWidget>
          {next.join ? <Filled label={view.joinLabel} icon="video" theme={theme} click={{ clickAction: "OPEN_URI", clickActionData: { uri: next.join } }} /> : null}
          <FlexWidget style={{ flex: 1 }} />
          {!small
            ? later.slice(0, Math.max(0, denseRows - (next.join ? 3 : 2))).map((item, index) => (
                <FlexWidget key={index} style={{ flexDirection: "row", width: "match_parent", alignItems: "center", height: GRID.row }}>
                  <FlexWidget style={{ width: 3, height: 16, borderRadius: 2, backgroundColor: hex(theme.line), marginRight: 8 }} />
                  <Row text={item.title} right={item.when} url={item.url} theme={theme} />
                </FlexWidget>
              ))
            : null}
        </FlexWidget>
      );
    }
    case "reading":
      return (
        <FlexWidget style={box}>
          <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={{ width: "match_parent" }}>
            {header(undefined, "clock")}
          </FlexWidget>
          {view.items.length ? null : <Empty icon="clock" text={view.empty} theme={theme} />}
          {view.items.slice(0, small ? 2 : rows).map((item, index) => (
            <FlexWidget key={index} clickAction="OPEN_URI" clickActionData={{ uri: item.url }} style={{ width: "match_parent", height: GRID.tapRow, flexDirection: "row", alignItems: "center" }} accessibilityLabel={[item.title, item.detail].filter(Boolean).join(", ")}>
              <Icon name={pageIcon(item.kind)} color={theme.brand} size={16} style={{ marginRight: 8 }} />
              <FlexWidget style={{ flex: 1, flexDirection: "column" }}>
                <TextWidget text={item.title} maxLines={1} truncate="END" style={{ fontSize: TYPE.body, color: hex(theme.text) }} />
                {item.progress !== undefined ? (
                  <Bar share={item.progress} theme={theme} />
                ) : item.detail && !small ? (
                  <TextWidget text={item.detail} maxLines={1} style={{ fontSize: TYPE.detail, color: hex(theme.muted) }} />
                ) : null}
              </FlexWidget>
            </FlexWidget>
          ))}
        </FlexWidget>
      );
    case "metric":
      return (
        <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={box} accessibilityLabel={`${view.title}: ${view.value} ${view.unit} ${view.delta}`}>
          {header(small ? "" : view.delta)}
          <FlexWidget style={{ flex: 1 }} />
          <Big
            value={view.unit && !view.value.includes(view.unit) ? `${view.value} ${view.unit}` : view.value}
            label={small && view.delta ? `${view.label} ${view.delta}`.trim() : view.label}
            theme={theme}
            size={small ? TYPE.bigSmall : TYPE.big}
          />
          {small ? null : spark(view.series, theme)}
        </FlexWidget>
      );
    case "myday": {
      // "My day": today's appointments, the tasks due today or overdue and
      // today's habits, checked off right here (as the tasks and habits
      // widgets do). Medium: appointments | tasks, the habits below; large:
      // one column.
      const habits = view.habits;
      const fit = myDayRows({ events: view.events.length, tasks: view.tasks.length, habits: !!habits }, size.height, !framed);
      const top = (
        <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={{ width: "match_parent" }}>
          {header(small ? "" : view.headline)}
        </FlexWidget>
      );
      if (!view.events.length && !view.tasks.length && !habits)
        return (
          <FlexWidget style={box}>
            {top}
            <Empty icon="sun" text={view.empty} add={small ? undefined : view.add} theme={theme} />
          </FlexWidget>
        );
      // Two columns of equal width (0 dp and the same weight), or one over
      // the whole width.
      const column = fit.columns ? ({ flex: 1, width: 0, flexDirection: "column" } as const) : ({ width: "match_parent", flexDirection: "column" } as const);
      const events = view.events.length ? (
        <FlexWidget style={column}>
          <Heading text={view.headings.events} theme={theme} />
          {view.events.slice(0, fit.events).map((event, index) => (
            <FlexWidget key={index} style={{ flexDirection: "row", width: "match_parent", alignItems: "center", height: GRID.tapRow }}>
              <TextWidget text={event.when} maxLines={1} style={{ fontSize: TYPE.detail, color: hex(theme.muted), width: fit.columns || small ? 46 : 92 }} />
              <FlexWidget style={{ width: 3, height: 16, borderRadius: 2, backgroundColor: hex(theme.brand), marginRight: 8 }} />
              <Row text={event.title} detail={fit.columns || small ? "" : event.calendar} url={event.url} theme={theme} />
            </FlexWidget>
          ))}
        </FlexWidget>
      ) : null;
      const tasks = view.tasks.length && fit.tasks ? (
        <FlexWidget style={{ ...column, ...(fit.columns ? { marginLeft: 12 } : { marginTop: view.events.length ? 6 : 0 }) }}>
          <Heading text={view.headings.tasks} theme={theme} />
          {view.tasks.slice(0, fit.tasks).map((item, index) => (
            // All are due today or before: only "Overdue · 3 d" says more.
            <TaskLine key={index} item={item} widgetId={widgetId} theme={theme} detail={!fit.columns && !small} due={item.late && !small} />
          ))}
        </FlexWidget>
      ) : null;
      return (
        <FlexWidget style={box}>
          {top}
          {fit.columns ? (
            <FlexWidget style={{ flexDirection: "row", width: "match_parent" }}>
              {events}
              {tasks}
            </FlexWidget>
          ) : (
            <FlexWidget style={{ flexDirection: "column", width: "match_parent" }}>
              {events}
              {tasks}
            </FlexWidget>
          )}
          <FlexWidget style={{ flex: 1 }} />
          {habits ? (
            <FlexWidget style={{ width: "match_parent", flexDirection: "column", marginTop: 6 }}>
              {size.height >= MYDAY_TALL ? <Heading text={`${view.headings.habits} · ${habits.done}/${habits.total}`} theme={theme} /> : null}
              <HabitTaps habits={habits} max={small ? 2 : size.height >= MYDAY_TALL ? 4 : 3} today={view.today} widgetId={widgetId} theme={theme} />
            </FlexWidget>
          ) : null}
          {notice(view.notice, theme)}
        </FlexWidget>
      );
    }
    case "deadline": {
      const tone = view.done ? theme.ok : view.overdue ? theme.late : theme.brand;
      return (
        <FlexWidget style={box}>
          <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={{ flex: 1, width: "match_parent", flexDirection: "column" }} accessibilityLabel={[view.title, view.countdown, view.due].filter(Boolean).join(", ")}>
            {header()}
            <FlexWidget style={{ flex: 1 }} />
            <Big value={view.countdown} label={view.due} theme={theme} size={small ? 22 : 28} color={tone} />
            {view.share !== undefined && !view.done ? <Bar share={view.share} theme={theme} color={tone} height={6} /> : null}
            {notice(view.hint, theme)}
          </FlexWidget>
          {view.complete && !small ? (
            <Filled label={view.doneLabel} icon="check" theme={theme} click={{ clickAction: SUITE_CLICKS.deadlineDone, clickActionData: { widgetId, ...view.complete } }} />
          ) : null}
        </FlexWidget>
      );
    }
    case "cockpit": {
      // flowplan#1158: the traffic light and the most important problem;
      // from a medium height four tiles, tall eight with the requests of the
      // last 24 hours and the open problems; wide and tall also AI,
      // security and the server.
      const tall = size.height >= MYDAY_TALL;
      const tiles = !small && size.height >= 150;
      const wide = tall && size.width >= 480 && size.height >= 380;
      const lightColor = view.light ? toneColor(view.light, theme) : theme.muted;
      const used = 2 * GRID.pad + GRID.header + GRID.section + 22 + (tiles ? 48 : 0) + (tall ? 48 : 0) + (tall && view.series.length ? 46 : 0) + (wide ? 96 : 0) + (framed ? 0 : GRID.footer + GRID.section);
      const issueRows = tall ? Math.max(0, Math.min(view.issues.length, Math.floor((size.height - used) / 22))) : 0;
      return (
        <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={box} accessibilityLabel={[view.title, view.lightLabel, view.issue].filter(Boolean).join(", ")}>
          {header(small ? "" : [view.lightLabel, view.more].filter(Boolean).join(" · "), "gauge", view.light === "late")}
          <FlexWidget style={{ flexDirection: "row", alignItems: "center", width: "match_parent" }}>
            <Icon name="dot" color={lightColor} size={small ? 16 : 14} style={{ marginRight: 8 }} />
            <FlexWidget style={{ flex: 1 }}>
              <TextWidget
                text={view.issue || view.lightLabel}
                maxLines={small ? 2 : 1}
                truncate="END"
                style={{ fontSize: small ? 16 : 15, fontWeight: "600", color: hex(view.issue && view.light ? toneColor(view.light, theme) : theme.text) }}
              />
            </FlexWidget>
          </FlexWidget>
          {small ? <FlexWidget style={{ flex: 1 }} /> : null}
          {small ? <Big value={view.active.value} label={view.active.label} theme={theme} size={TYPE.bigSmall} /> : null}
          {tiles ? <Tiles tiles={view.tiles.slice(0, 4)} theme={theme} radius={radii.inner} /> : null}
          {tall ? <Tiles tiles={view.tiles.slice(4, 8)} theme={theme} radius={radii.inner} /> : null}
          {tall && view.series.length ? (
            <FlexWidget style={{ width: "match_parent", flexDirection: "column", marginTop: 4 }}>
              {spark(view.series, theme)}
              <TextWidget text={view.seriesLabel} maxLines={1} style={{ fontSize: TYPE.caption, color: hex(theme.muted), marginTop: 2 }} />
            </FlexWidget>
          ) : null}
          {wide ? <Tiles tiles={view.extra.flatMap((group) => group.tiles).slice(0, 4)} theme={theme} radius={radii.inner} /> : null}
          {wide ? <Tiles tiles={view.extra.flatMap((group) => group.tiles).slice(4, 8)} theme={theme} radius={radii.inner} /> : null}
          {view.issues.slice(0, issueRows).map((issue, index) => (
            <FlexWidget key={index} style={{ flexDirection: "row", alignItems: "center", width: "match_parent", height: 22, marginTop: index ? 0 : 4 }}>
              <Icon name="dot" color={toneColor(issue.tone, theme)} size={8} style={{ marginRight: 8 }} />
              <TextWidget text={issue.text} maxLines={1} truncate="END" style={{ fontSize: TYPE.detail, color: hex(theme.text) }} />
            </FlexWidget>
          ))}
        </FlexWidget>
      );
    }
    case "cockpitAll": {
      // One row per instance: the traffic light, the profile's name and the
      // main problem; medium up to three, tall up to six.
      const max = Math.min(size.height >= MYDAY_TALL ? 6 : 3, small ? denseRows : rows);
      return (
        <FlexWidget style={box}>
          <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={{ width: "match_parent" }}>
            {header(small ? "" : view.headline, "gauge")}
          </FlexWidget>
          {view.rows.slice(0, max).map((row) => (
            <FlexWidget key={row.id} clickAction="OPEN_URI" clickActionData={{ uri: row.url }} style={{ flexDirection: "row", width: "match_parent", alignItems: "center", height: small ? GRID.row : GRID.tapRow }} accessibilityLabel={`${row.name}: ${row.issue}`}>
              <Icon name="dot" color={row.light ? toneColor(row.light, theme) : theme.muted} size={12} style={{ marginRight: 8 }} />
              <FlexWidget style={{ flex: 1, flexDirection: "column" }}>
                <TextWidget text={row.name} maxLines={1} truncate="END" style={{ fontSize: TYPE.body, fontWeight: "600", color: hex(theme.text) }} />
                {small ? null : <TextWidget text={row.issue} maxLines={1} truncate="END" style={{ fontSize: TYPE.detail, color: hex(row.light === "late" ? theme.late : theme.muted) }} />}
              </FlexWidget>
            </FlexWidget>
          ))}
        </FlexWidget>
      );
    }
    case "chat": {
      // Unread conversations: small the count and who wrote last; larger
      // one row each – an encrypted message shows a lock, no text.
      const latest = view.items[0];
      if (small)
        return (
          <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: latest?.url ?? view.url }} style={box} accessibilityLabel={[view.title, view.headline, latest?.sender].filter(Boolean).join(", ")}>
            {header()}
            {latest ? <FlexWidget style={{ flex: 1 }} /> : <Empty icon="chat" text={view.empty} theme={theme} />}
            {latest ? <Big value={String(view.unread)} label={[latest.sender || latest.title, latest.sender && latest.sender !== latest.title ? latest.title : ""].filter(Boolean).join(" · ")} theme={theme} size={TYPE.bigSmall} /> : null}
          </FlexWidget>
        );
      return (
        <FlexWidget style={box}>
          <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={{ width: "match_parent" }}>
            {header(view.headline)}
          </FlexWidget>
          {view.items.length ? null : <Empty icon="chat" text={view.empty} theme={theme} />}
          {view.items.slice(0, rows).map((item) => (
            <FlexWidget key={item.id} clickAction="OPEN_URI" clickActionData={{ uri: item.url }} style={{ flexDirection: "row", width: "match_parent", alignItems: "center", height: GRID.tapRow }} accessibilityLabel={[item.title, item.encrypted ? view.encryptedLabel : item.line, item.when].filter(Boolean).join(", ")}>
              <Icon name="dot" color={item.unread ? theme.brand : theme.background} size={8} style={{ marginRight: 8 }} />
              <FlexWidget style={{ flex: 1, flexDirection: "column" }}>
                <TextWidget text={item.title} maxLines={1} truncate="END" style={{ fontSize: TYPE.body, fontWeight: item.unread ? "600" : "400", color: hex(theme.text) }} />
                <FlexWidget style={{ flexDirection: "row", alignItems: "center" }}>
                  {item.encrypted ? <Icon name="lock" color={theme.muted} size={12} style={{ marginRight: 4 }} /> : null}
                  {item.line ? <TextWidget text={item.line} maxLines={1} truncate="END" style={{ fontSize: TYPE.detail, color: hex(theme.muted) }} /> : null}
                </FlexWidget>
              </FlexWidget>
              <TextWidget text={item.when} maxLines={1} style={{ fontSize: TYPE.detail, color: hex(theme.muted), marginLeft: 8 }} />
            </FlexWidget>
          ))}
        </FlexWidget>
      );
    }
    case "call": {
      // The next call with its countdown and "Join" (its address, or its
      // page in the app); below it the one after.
      const next = view.next;
      if (!next)
        return (
          <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={box}>
            {header()}
            <Empty icon="video" text={view.empty} theme={theme} />
            {view.after && !small ? <TextWidget text={view.after} maxLines={1} truncate="END" style={{ fontSize: TYPE.detail, color: hex(theme.muted) }} /> : null}
          </FlexWidget>
        );
      return (
        <FlexWidget style={box}>
          <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: next.url }} style={{ width: "match_parent", flexDirection: "column" }} accessibilityLabel={[next.title, next.when, next.countdown].filter(Boolean).join(", ")}>
            {header(small ? "" : next.countdown)}
            {small ? <TextWidget text={next.countdown} maxLines={1} style={{ fontSize: 20, fontWeight: "700", color: hex(theme.brand) }} /> : null}
            <TextWidget text={next.title} maxLines={small ? 2 : 1} truncate="END" style={{ fontSize: 16, fontWeight: "600", color: hex(theme.text) }} />
            <TextWidget text={next.when} maxLines={1} truncate="END" style={{ fontSize: TYPE.detail, color: hex(theme.muted), marginTop: 2 }} />
          </FlexWidget>
          <FlexWidget style={{ flex: 1 }} />
          {view.after && !small ? <TextWidget text={view.after} maxLines={1} truncate="END" style={{ fontSize: TYPE.detail, color: hex(theme.muted) }} /> : null}
          <Filled label={view.joinLabel} icon="video" theme={theme} click={{ clickAction: "OPEN_URI", clickActionData: { uri: next.join } }} />
        </FlexWidget>
      );
    }
    case "onthisday": {
      // "1 year ago", "2 years ago" … each with what was written then, as
      // many as fit (a heading takes half a row).
      const shown: { heading?: string; item?: { title: string; excerpt: string; kind: string; url: string } }[] = [];
      let used = 0;
      for (const group of view.groups) {
        if (used + 1.5 > rows) break;
        shown.push({ heading: group.label });
        used += 0.5;
        for (const item of group.items) {
          if (used + 1 > rows) break;
          shown.push({ item });
          used += 1;
        }
      }
      return (
        <FlexWidget style={box}>
          <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={{ width: "match_parent" }}>
            {header(small ? "" : view.date)}
          </FlexWidget>
          {view.groups.length ? null : <Empty icon="history" text={view.empty} theme={theme} />}
          {shown.map((entry, index) =>
            entry.heading ? (
              <Heading key={index} text={entry.heading} theme={theme} />
            ) : entry.item ? (
              <FlexWidget key={index} clickAction="OPEN_URI" clickActionData={{ uri: entry.item.url }} style={{ flexDirection: "row", width: "match_parent", alignItems: "center", height: GRID.tapRow }} accessibilityLabel={[entry.item.title, entry.item.excerpt].filter(Boolean).join(", ")}>
                <Icon name={entry.item.kind === "journal" ? "book" : "doc"} color={theme.brand} size={16} style={{ marginRight: 8 }} />
                <FlexWidget style={{ flex: 1, flexDirection: "column" }}>
                  <TextWidget text={entry.item.title} maxLines={1} truncate="END" style={{ fontSize: TYPE.body, color: hex(theme.text) }} />
                  {entry.item.excerpt && !small ? <TextWidget text={entry.item.excerpt} maxLines={1} truncate="END" style={{ fontSize: TYPE.detail, color: hex(theme.muted) }} /> : null}
                </FlexWidget>
              </FlexWidget>
            ) : null,
          )}
        </FlexWidget>
      );
    }
    case "progress": {
      // The ring of what is done of what was planned today, the streak with
      // its flame (and the best one, from medium up).
      const ring = small ? 56 : 72;
      return (
        <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={box} accessibilityLabel={[view.title, `${view.value} ${view.label}`, view.streak].filter(Boolean).join(", ")}>
          {header(small ? "" : view.best)}
          <FlexWidget style={{ flex: 1, flexDirection: "row", alignItems: "center", width: "match_parent" }}>
            <SvgWidget svg={ringSvg(view.share, theme.brand, theme.line)} style={{ width: ring, height: ring, marginRight: 12 }} />
            <FlexWidget style={{ flex: 1, flexDirection: "column" }}>
              <TextWidget text={view.value} maxLines={1} style={{ fontSize: small ? TYPE.bigSmall : TYPE.big, fontWeight: "700", color: hex(theme.text) }} />
              <TextWidget text={view.label} maxLines={2} style={{ fontSize: TYPE.detail, color: hex(theme.muted) }} />
            </FlexWidget>
          </FlexWidget>
          {view.streak ? (
            <FlexWidget style={{ flexDirection: "row", alignItems: "center", width: "match_parent", marginTop: 4 }}>
              <Icon name="flame" color={theme.warn} size={14} style={{ marginRight: 4 }} />
              <TextWidget text={view.streak} maxLines={1} truncate="END" style={{ fontSize: TYPE.detail, fontWeight: "500", color: hex(theme.text) }} />
            </FlexWidget>
          ) : null}
        </FlexWidget>
      );
    }
    case "status": {
      // The instance's state for administrators: one thing big, in the
      // status palette's colour where it needs attention.
      const color = view.tone === "late" || view.tone === "warn" ? toneColor(view.tone, theme) : theme.text;
      const icon: IconName = view.show === "live" ? "pulse" : view.show === "disk" || view.show === "database" || view.show === "quota" ? "disk" : view.show === "backup" ? "clock" : "server";
      return (
        <FlexWidget clickAction="OPEN_URI" clickActionData={{ uri: view.url }} style={box} accessibilityLabel={`${view.title}: ${view.label} ${view.value}`}>
          {header(small ? "" : view.detail, icon)}
          <FlexWidget style={{ flex: 1 }} />
          <FlexWidget style={{ flexDirection: "row", alignItems: "center" }}>
            {view.tone ? <Icon name="dot" color={toneColor(view.tone, theme)} size={10} style={{ marginRight: 6 }} /> : null}
            <TextWidget text={view.value} maxLines={1} style={{ fontSize: small ? TYPE.bigSmall : TYPE.big, fontWeight: "700", color: hex(color) }} />
          </FlexWidget>
          <TextWidget text={small && view.detail ? `${view.label} · ${view.detail}` : view.label} maxLines={2} style={{ fontSize: TYPE.detail, color: hex(theme.muted) }} />
          {view.share !== undefined ? <Bar share={view.share} theme={theme} color={view.tone === "late" || view.tone === "warn" ? toneColor(view.tone, theme) : theme.brand} height={6} /> : null}
          {small ? null : spark(view.series, theme)}
        </FlexWidget>
      );
    }
  }
}

// The light and dark colours of one widget: the system's Material You for
// "system", otherwise Flowplan's surfaces in the chosen accent.
export function suiteThemes(accent: Accent | "system"): Themes {
  return accent === "system" ? widgetThemes() : accentThemes(accent, { light: LIGHT, dark: DARK });
}

export function renderSuite(view: SuiteView, size: Size, widgetId: number, accent: Accent | "system" = "system", radii: Radii = suiteRadii()) {
  const themes = suiteThemes(accent);
  return {
    light: <SuiteWidget view={view} size={size} look={{ theme: themes.light, radii, dark: false }} widgetId={widgetId} />,
    dark: <SuiteWidget view={view} size={size} look={{ theme: themes.dark, radii, dark: true }} widgetId={widgetId} />,
  };
}
