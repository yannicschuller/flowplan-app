// The configurable widgets ("widget suite"): one thing per widget, settings
// per widget instance. Each app widget belongs to one kind of the instance's
// widget API (lib/mobile-widget-schema.ts in Flowplan: GET
// /api/mobile/widgets/options, POST /api/mobile/widgets/data and /action).
//
// This file is the app's side of that contract: which widgets exist, their
// settings and defaults (a freshly added widget works without configuring),
// and how settings are checked before they go to the instance. iOS keeps
// the settings itself (the widget's AppIntent configuration, Swift in
// plugins/widget-suite/); Android stores them per appWidgetId and profile
// (widget-config.ts). Pure functions – tested in test/widget-suite.test.ts.

import { activeProfile, type ProfileState } from "../profiles";
import type { CustomHeader } from "../custom-headers";

export const SUITE_KINDS = ["capture", "tasks", "calendar", "pinned", "counter", "journal", "time", "mentions", "forms", "study", "event", "reading", "metric", "deadline", "myday", "inbox", "status", "cockpit", "chat", "call", "onthisday", "progress"] as const;
export type SuiteKind = (typeof SUITE_KINDS)[number];
// "My day" is the app's own: the instance has no such kind, the widget asks
// for today's calendar with the tasks and habits answers (serverRequest,
// extraRequests).
export type InstanceKind = Exclude<SuiteKind, "myday">;
// Kinds the app asks for itself: Live Activities and system controls.
export type ServerKind = InstanceKind | "focus" | "meeting" | "jobs" | "incident";

// The widget names (iOS widget kind, Android provider) per kind.
export const SUITE_WIDGETS: Record<SuiteKind, string> = {
  capture: "FlowplanCapture",
  tasks: "FlowplanTaskList",
  calendar: "FlowplanAgenda",
  pinned: "FlowplanPinned",
  counter: "FlowplanCounter",
  journal: "FlowplanJournal",
  time: "FlowplanTime",
  mentions: "FlowplanMentions",
  forms: "FlowplanForms",
  // "Karten fällig" (#352): all decks, or the chosen ones.
  study: "FlowplanStudy",
  // Widgets 2026: next appointment, continue reading, a dashboard's key
  // figure, a deadline's countdown.
  event: "FlowplanNextEvent",
  reading: "FlowplanReading",
  metric: "FlowplanMetric",
  deadline: "FlowplanDeadline",
  // Today's appointments, the tasks due today or overdue and today's habits.
  myday: "FlowplanMyDay",
  // flowplan#1147: the inbox (all, or only mentions) with "read", and the
  // instance's state for administrators – the old FlowplanInbox and
  // FlowplanInstance/Live/Storage as widgets of the suite.
  inbox: "FlowplanInboxList",
  status: "FlowplanAdminStatus",
  // flowplan#1158: the administrators' cockpit (one instance or all of
  // them), unread chats, the next call, on this day in earlier years and
  // today's progress with the streak.
  cockpit: "FlowplanCockpit",
  chat: "FlowplanChat",
  call: "FlowplanCall",
  onthisday: "FlowplanOnThisDay",
  progress: "FlowplanProgress",
};
// Fewer widgets (2026): "Key figure" (metric) takes a database or a
// dashboard as its source, "Pages" (pinned) shows the favorites, what was
// opened last or one page, "Today" (calendar) is the next appointment in its
// smallest size. The widgets merged into them – and the two given up
// (mentions: "Today" counts the unread ones instead; forms) – keep working
// where they are on a screen, but are no longer offered: hidden from
// Android's picker (hide_from_picker) and from the app's "Add widget". iOS
// cannot hide a kind from its gallery without removing the widgets on
// screens: it keeps the merged ones marked "old" and has removed the two
// given up (plugins/widget-suite/ios/SuiteWidgets.swift).
export const LEGACY_KINDS: readonly SuiteKind[] = ["counter", "reading", "event"];
export const RETIRED_KINDS: readonly SuiteKind[] = ["mentions", "forms"];
export const OFFERED_KINDS: readonly SuiteKind[] = SUITE_KINDS.filter((kind) => !LEGACY_KINDS.includes(kind) && !RETIRED_KINDS.includes(kind));
// The iOS widgets of the suite: Android's without the two given up.
export const IOS_KINDS: readonly SuiteKind[] = SUITE_KINDS.filter((kind) => !RETIRED_KINDS.includes(kind));

// Kinds an instance from before them does not know: it refuses them (400),
// and the widget says the instance needs an update.
export const NEWER_KINDS: readonly SuiteKind[] = ["event", "reading", "metric", "deadline", "inbox", "status", "cockpit", "chat", "call", "onthisday", "progress"];

// The home screen widgets from before the suite (src/widgets/ios.tsx,
// android.tsx): still drawn where they are on a screen (in the suite's
// look), no longer offered – rebuilt as widgets of the suite (flowplan#1147):
// the overview as "My day" and "Tasks", the inbox as "inbox", the
// administrators' three as "status".
export const LEGACY_WIDGETS = ["FlowplanTasks", "FlowplanInbox", "FlowplanInstance", "FlowplanLive", "FlowplanStorage"] as const;
export const LEGACY_SUCCESSOR: Record<(typeof LEGACY_WIDGETS)[number], SuiteKind> = {
  FlowplanTasks: "myday",
  FlowplanInbox: "inbox",
  FlowplanInstance: "status",
  FlowplanLive: "status",
  FlowplanStorage: "status",
};

// What the instance's state widget shows (one thing, as the old ones did).
export const STATUS_SHOW = ["health", "backup", "disk", "database", "quota", "errors", "live"] as const;
export type StatusShow = (typeof STATUS_SHOW)[number];
// The live numbers as the instance names them (lib/mobile-widget-kinds.ts).
export const LIVE_METRICS = ["activeNow", "requestsPerMinute", "errorRate", "errorsHour", "signinsToday"] as const;
// "On this day" (flowplan#1158): how many years back, and what it shows.
export const ON_THIS_DAY_YEARS = [1, 2, 5] as const;
export const ON_THIS_DAY_INCLUDE = ["both", "journal", "pages"] as const;
export const MAX_YEARS_BACK = 50;
export const kindOfWidget = (name: string): SuiteKind | null =>
  (Object.entries(SUITE_WIDGETS).find(([, widget]) => widget === name)?.[0] as SuiteKind | undefined) ?? null;

export const CAPTURE_BUTTONS = ["note", "task", "voice", "photo"] as const;
export type CaptureButton = (typeof CAPTURE_BUTTONS)[number];

// What the person sets per widget. Ids are the instance's (pages: UUIDs;
// views and properties: short strings). Everything optional has a default.
export type SuiteConfig = {
  capture: { targetId?: string; buttons: CaptureButton[] };
  // details: "Show tags and relations" (flowplan#1033), on unless false –
  // kept only when off, so the settings of widgets from before stay the same.
  tasks: { source: "mine" | "view" | "page"; pageId?: string; viewId?: string; filter: "today" | "overdue" | "open"; max: number; details?: false };
  calendar: { sources: { pageId: string; viewId?: string }[]; range: "today" | "3days" | "week"; tasks: boolean; max: number };
  // "recent": what was opened last (the "reading" answer: books with how
  // far you got).
  pinned: { mode: "favorites" | "recent" | "page"; pageId?: string; viewId?: string; properties: string[]; max: number };
  counter: {
    pageId?: string;
    viewId?: string;
    aggregate: "count" | "sum" | "average";
    fieldId?: string;
    groupFieldId?: string;
    groupValue?: string;
    history: boolean;
  };
  journal: { journalId?: string; habitsId?: string };
  time: { timer?: { pageId: string; rowId: string; fieldId: string } };
  mentions: { show: "all" | "mentions" | "assignments"; unreadOnly: boolean; max: number };
  forms: { pageId?: string; max: number };
  // No decks chosen: all of them.
  study: { pageIds: string[] };
  // Calendars as the options list them ("<pageId>:<viewId>" or "<pageId>";
  // none: all, like the "today" widget); up to three appointments.
  event: { calendars: string[]; within: "today" | "48h" | "week"; showJoin: boolean; max: number };
  reading: { source: "recent" | "library"; max: number };
  // A dashboard's number tile, or – source "database" – a database's
  // number as the old counter had it (with its last 14 days: the trend).
  metric: {
    source: "dashboard" | "database";
    dashboardId?: string;
    widgetId?: string;
    pageId?: string;
    viewId?: string;
    aggregate?: "count" | "sum" | "average";
    fieldId?: string;
    groupFieldId?: string;
    groupValue?: string;
  };
  // A record of a database ({ pageId, rowId }), or a document task (its key
  // as the tasks widget has it, with its page and position).
  deadline: { pageId?: string; rowId?: string; taskKey?: string; index?: number };
  // Calendars as "Today" has them (none: all) and the habit database (none:
  // no habits, as in the journal widget).
  myday: { sources: { pageId: string; viewId?: string }[]; habitsId?: string };
  // The inbox: everything, or only where someone mentioned me; up to max.
  inbox: { filter: "all" | "mentions"; max: number };
  // Administrators: one thing of the instance's state; "live" with its
  // metric.
  status: { show: StatusShow; metric?: (typeof LIVE_METRICS)[number] };
  // flowplan#1158. Administrators: the instance's cockpit – the widget's
  // profile, or every signed-in profile where the account administers the
  // instance ("all": one row each; an app setting, the instance gets {}).
  cockpit: { instances: "one" | "all" };
  // Unread conversations, up to max.
  chat: { max: number };
  // Calendars as "Today" has them (none: all).
  call: { sources: { pageId: string; viewId?: string }[] };
  // Years back (1, 2, 5 by default) and what to look at.
  onthisday: { years: number[]; include: (typeof ON_THIS_DAY_INCLUDE)[number] };
  progress: Record<string, never>;
};

export const DEFAULTS: { [K in SuiteKind]: SuiteConfig[K] } = {
  capture: { buttons: ["note", "task", "voice", "photo"] },
  // Ten, the instance's most: a tall widget fills its rows.
  tasks: { source: "mine", filter: "open", max: 10 },
  calendar: { sources: [], range: "today", tasks: true, max: 10 },
  pinned: { mode: "favorites", properties: [], max: 10 },
  counter: { aggregate: "count", history: true },
  journal: {},
  time: {},
  mentions: { show: "all", unreadOnly: true, max: 5 },
  forms: { max: 3 },
  study: { pageIds: [] },
  event: { calendars: [], within: "48h", showJoin: true, max: 3 },
  reading: { source: "recent", max: 4 },
  metric: { source: "dashboard" },
  deadline: {},
  myday: { sources: [] },
  inbox: { filter: "all", max: 5 },
  status: { show: "health" },
  cockpit: { instances: "one" },
  chat: { max: 5 },
  call: { sources: [] },
  onthisday: { years: [...ON_THIS_DAY_YEARS], include: "both" },
  progress: {},
};

// The properties a "Pages" widget of a database view shows beside a record.
export const MAX_PROPERTIES = 3;

// The instance takes at most this many decks per widget.
export const MAX_STUDY_DECKS = 20;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHORT_ID = /^[^\u0000-\u001f]{1,100}$/;
const TASK_KEY = /^[^\u0000-\u001f]{1,300}$/;
const CALENDAR = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(:[^\u0000-\u001f]{1,100})?$/i;
const uuid = (value: unknown) => (typeof value === "string" && UUID.test(value) ? value.toLowerCase() : undefined);
const shortId = (value: unknown) => (typeof value === "string" && SHORT_ID.test(value) ? value : undefined);
const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;
const count = (value: unknown, min: number, max: number, fallback: number) => {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
};
const bool = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : value === "true" ? true : value === "false" ? false : fallback);
// Leaves out undefined: the settings are stored and sent as JSON.
const compact = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;

// Whatever was stored (or typed into the configuration screen) becomes a
// valid configuration: unknown values fall back to the defaults.
export function normalizeConfig<K extends SuiteKind>(kind: K, raw: unknown): SuiteConfig[K] {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEFAULTS[kind] as SuiteConfig[SuiteKind];
  let out: SuiteConfig[SuiteKind];
  switch (kind) {
    case "capture": {
      const buttons = Array.isArray(r.buttons) ? CAPTURE_BUTTONS.filter((b) => (r.buttons as unknown[]).includes(b)) : [...DEFAULTS.capture.buttons];
      out = compact({ targetId: uuid(r.targetId), buttons: buttons.length ? buttons : [...DEFAULTS.capture.buttons] });
      break;
    }
    case "tasks": {
      const source = oneOf(r.source, ["mine", "view", "page"] as const, "mine");
      const pageId = source === "mine" ? undefined : uuid(r.pageId);
      out = compact({
        // A view or page that is not chosen (yet): my tasks.
        source: pageId ? source : "mine",
        pageId,
        viewId: source === "view" && pageId ? shortId(r.viewId) : undefined,
        filter: oneOf(r.filter, ["today", "overdue", "open"] as const, "open"),
        max: count(r.max, 1, 10, 10),
        details: bool(r.details, true) ? undefined : false,
      });
      break;
    }
    case "calendar":
      out = { sources: calendarSources(r.sources), range: oneOf(r.range, ["today", "3days", "week"] as const, "today"), tasks: bool(r.tasks, true), max: count(r.max, 1, 10, 10) };
      break;
    case "event":
      out = {
        calendars: [...new Set((Array.isArray(r.calendars) ? r.calendars : []).filter((c): c is string => typeof c === "string" && CALENDAR.test(c)))].slice(0, 10),
        within: oneOf(r.within, ["today", "48h", "week"] as const, "48h"),
        showJoin: bool(r.showJoin, true),
        max: count(r.max, 1, 3, 3),
      };
      break;
    case "reading":
      out = { source: oneOf(r.source, ["recent", "library"] as const, "recent"), max: count(r.max, 1, 6, 4) };
      break;
    case "metric": {
      const pageId = uuid(r.pageId);
      // Settings from before the source: a dashboard tile.
      const source = oneOf(r.source, ["dashboard", "database"] as const, pageId && !r.dashboardId ? "database" : "dashboard");
      if (source === "database") {
        const counter = normalizeConfig("counter", r);
        out = compact({ source, pageId: counter.pageId, viewId: counter.viewId, aggregate: counter.aggregate, fieldId: counter.fieldId, groupFieldId: counter.groupFieldId, groupValue: counter.groupValue });
        break;
      }
      const dashboardId = uuid(r.dashboardId);
      out = compact({ source, dashboardId, widgetId: dashboardId ? shortId(r.widgetId) : undefined });
      break;
    }
    case "deadline": {
      const pageId = uuid(r.pageId),
        rowId = uuid(r.rowId);
      const taskKey = pageId && typeof r.taskKey === "string" && TASK_KEY.test(r.taskKey) ? r.taskKey : undefined;
      const index = taskKey && typeof r.index === "number" && Number.isInteger(r.index) && r.index >= 0 && r.index < 100_000 ? r.index : undefined;
      // A task of a page (or of a record's document), or a record.
      out = taskKey ? compact({ pageId, rowId, taskKey, index }) : pageId && rowId ? { pageId, rowId } : {};
      break;
    }
    case "pinned": {
      const pageId = uuid(r.pageId);
      const mode = pageId ? oneOf(r.mode, ["favorites", "recent", "page"] as const, "page") : r.mode === "recent" ? "recent" : "favorites";
      out = compact({
        mode,
        pageId: mode === "page" ? pageId : undefined,
        viewId: mode === "page" ? shortId(r.viewId) : undefined,
        // At most three properties: one thing, clearly (flowplan#1147: was two).
        properties: mode === "page" && Array.isArray(r.properties) ? [...new Set(r.properties.map(shortId).filter((p): p is string => !!p))].slice(0, MAX_PROPERTIES) : [],
        max: count(r.max, 1, 10, 10),
      });
      break;
    }
    case "counter": {
      const aggregate = oneOf(r.aggregate, ["count", "sum", "average"] as const, "count");
      const fieldId = shortId(r.fieldId);
      const groupFieldId = shortId(r.groupFieldId);
      out = compact({
        pageId: uuid(r.pageId),
        viewId: shortId(r.viewId),
        // Sum and average need a number property; without one: count.
        aggregate: aggregate !== "count" && !fieldId ? "count" : aggregate,
        fieldId: aggregate !== "count" ? fieldId : undefined,
        groupFieldId,
        groupValue: groupFieldId && typeof r.groupValue === "string" ? r.groupValue.slice(0, 500) : undefined,
        history: bool(r.history, true),
      });
      break;
    }
    case "journal":
      out = compact({ journalId: uuid(r.journalId), habitsId: uuid(r.habitsId) });
      break;
    case "time": {
      const timer = r.timer && typeof r.timer === "object" ? (r.timer as Record<string, unknown>) : null;
      const pageId = uuid(timer?.pageId),
        rowId = uuid(timer?.rowId),
        fieldId = shortId(timer?.fieldId);
      out = pageId && rowId && fieldId ? { timer: { pageId, rowId, fieldId } } : {};
      break;
    }
    case "mentions":
      out = {
        show: oneOf(r.show, ["all", "mentions", "assignments"] as const, "all"),
        unreadOnly: bool(r.unreadOnly, true),
        max: count(r.max, 1, 10, 5),
      };
      break;
    case "forms":
      out = compact({ pageId: uuid(r.pageId), max: count(r.max, 1, 5, 3) });
      break;
    case "myday":
      out = compact({ sources: calendarSources(r.sources), habitsId: uuid(r.habitsId) });
      break;
    case "inbox":
      out = { filter: oneOf(r.filter, ["all", "mentions"] as const, "all"), max: count(r.max, 1, 10, 5) };
      break;
    case "status": {
      const show = oneOf(r.show, STATUS_SHOW, "health");
      out = show === "live" ? { show, metric: oneOf(r.metric, LIVE_METRICS, "activeNow") } : { show };
      break;
    }
    case "cockpit":
      out = { instances: r.instances === "all" ? "all" : "one" };
      break;
    case "chat":
      out = { max: count(r.max, 1, 10, 5) };
      break;
    case "call":
      out = { sources: calendarSources(r.sources) };
      break;
    case "onthisday": {
      const years = [...new Set((Array.isArray(r.years) ? r.years : []).map((y) => (typeof y === "string" ? Number(y) : y)).filter((y): y is number => typeof y === "number" && Number.isInteger(y) && y >= 1 && y <= MAX_YEARS_BACK))]
        .sort((a, b) => a - b)
        .slice(0, 5);
      out = { years: years.length ? years : [...ON_THIS_DAY_YEARS], include: oneOf(r.include, ON_THIS_DAY_INCLUDE, "both") };
      break;
    }
    case "progress":
      out = {};
      break;
    case "study":
      out = { pageIds: [...new Set((Array.isArray(r.pageIds) ? r.pageIds : []).map(uuid).filter((id): id is string => !!id))].slice(0, MAX_STUDY_DECKS) };
      break;
    default:
      out = d;
  }
  return out as SuiteConfig[K];
}

// Up to ten calendars ({ pageId, viewId }) of the "today" and "next
// appointment" widgets.
function calendarSources(value: unknown) {
  return (Array.isArray(value) ? value : [])
    .map((s) => (s && typeof s === "object" ? (s as Record<string, unknown>) : {}))
    .map((s) => compact({ pageId: uuid(s.pageId) as string, viewId: shortId(s.viewId) }))
    .filter((s) => !!s.pageId)
    .slice(0, 10);
}

// What a widget still needs before it can show anything: the counter, the
// form inbox, the key figure and the deadline have no sensible default.
export function needsSetup(kind: SuiteKind, config: SuiteConfig[SuiteKind]) {
  if (kind === "counter") return !(config as SuiteConfig["counter"]).pageId;
  if (kind === "forms") return !(config as SuiteConfig["forms"]).pageId;
  if (kind === "metric") {
    const c = config as SuiteConfig["metric"];
    return c.source === "database" ? !c.pageId : !c.dashboardId || !c.widgetId;
  }
  if (kind === "deadline") {
    const c = config as SuiteConfig["deadline"];
    return !c.pageId || (!c.rowId && !c.taskKey);
  }
  return false;
}

// ---- Settings of the app, not of the instance: profile and colour ----

// Which colours a widget takes (flowplan#1147): the instance's branding
// accent (default; from the answer's theme.instance – without branding the
// workspace accent), the workspace's accent, the profile's colour dot, the
// system's (Material You on Android, the system's tint on iOS) or Flowplan's
// own. A colour chosen before stays; only the default changed.
export const WIDGET_COLORS = ["instance", "accent", "profile", "system", "flowplan"] as const;
export type WidgetColor = (typeof WIDGET_COLORS)[number];
export const DEFAULT_WIDGET_COLOR: WidgetColor = "instance";
export const isWidgetColor = (value: unknown): value is WidgetColor => typeof value === "string" && (WIDGET_COLORS as readonly string[]).includes(value);

// One look for every widget, both platforms and the Live Activities (the
// Swift side has the same values: FPStyle in plugins/widget-suite/ios,
// test/widget-design.test.ts compares them): Flowplan's fallback accent,
// the neutral surfaces and one status palette – late, warn, good.
export const FLOWPLAN_ACCENT = { light: "#4146e6", dark: "#8f93ff" } as const;
export const WIDGET_SURFACE = { light: "#fcfbf8", dark: "#16151b" } as const;
export const STATUS_COLORS = {
  late: { light: "#c23b3b", dark: "#ff7a7a" },
  warn: { light: "#b7791f", dark: "#f6c25b" },
  good: { light: "#2f855a", dark: "#68d391" },
} as const;
export type Accent = { light: string; dark: string };

// The workspace's look the instance sends with each answer (Flowplan's
// lib/workspace-theme.ts, contrast-checked for light and dark), and – from
// flowplan#1147 on – the instance's branding accent (instance: null without
// branding). Older instances send none, or no instance part.
type ThemeColors = { accent: string; accentDark: string; onAccent: string; onAccentDark: string };
export type WidgetTheme = ThemeColors & { workspaceId?: string; instance?: ThemeColors | null };
const HEX = /^#[0-9a-f]{6}$/i;
function themeColors(value: unknown): ThemeColors | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (![v.accent, v.accentDark, v.onAccent, v.onAccentDark].every((c) => typeof c === "string" && HEX.test(c))) return null;
  const lower = (c: unknown) => (c as string).toLowerCase();
  return { accent: lower(v.accent), accentDark: lower(v.accentDark), onAccent: lower(v.onAccent), onAccentDark: lower(v.onAccentDark) };
}
export function parseTheme(value: unknown): WidgetTheme | null {
  const colors = themeColors(value);
  if (!colors) return null;
  const v = value as Record<string, unknown>;
  const instance = themeColors(v.instance);
  return {
    ...(typeof v.workspaceId === "string" && v.workspaceId.length <= 100 ? { workspaceId: v.workspaceId } : {}),
    ...colors,
    ...(instance ? { instance } : {}),
  };
}

// The accent a widget is drawn with; "system" is the platform's own
// (Material You / the iOS tint), which the caller knows. "instance" without
// branding (or from an older instance) is the workspace's accent; without
// any theme (no answer yet) Flowplan's.
export function widgetAccent(color: WidgetColor, input: { theme?: WidgetTheme | null; profile?: Accent | null }): Accent | "system" {
  switch (color) {
    case "system":
      return "system";
    case "flowplan":
      return { ...FLOWPLAN_ACCENT };
    case "profile":
      return input.profile ? { light: input.profile.light, dark: input.profile.dark } : { ...FLOWPLAN_ACCENT };
    case "instance":
      if (input.theme?.instance) return { light: input.theme.instance.accent, dark: input.theme.instance.accentDark };
      return input.theme ? { light: input.theme.accent, dark: input.theme.accentDark } : { ...FLOWPLAN_ACCENT };
    default:
      return input.theme ? { light: input.theme.accent, dark: input.theme.accentDark } : { ...FLOWPLAN_ACCENT };
  }
}

// A widget's profile: the one chosen in its settings while it exists,
// otherwise the active one (also when none was chosen).
export function widgetProfileId(state: ProfileState, chosen: string | null | undefined) {
  if (chosen && state.profiles.some((p) => p.id === chosen)) return chosen;
  return state.active;
}

// What a widget asks the instance for: mostly its own kind; "Key figure"
// of a database asks for the counter, "Pages" recently opened for the
// continue-reading answer, "My day" for today's calendar (the same request
// as on iOS: FPMyDayConfiguration in plugins/widget-suite/ios).
export function serverRequest(kind: SuiteKind, config: SuiteConfig[SuiteKind]): { kind: InstanceKind; config: Record<string, unknown> } {
  if (kind === "myday") return { kind: "calendar", config: { sources: (config as SuiteConfig["myday"]).sources, range: "today", tasks: false, max: 10 } };
  if (kind === "metric" && (config as SuiteConfig["metric"]).source === "database") {
    const { source: _source, dashboardId: _dashboard, widgetId: _widget, ...counter } = config as SuiteConfig["metric"];
    return { kind: "counter", config: { ...normalizeConfig("counter", counter), history: true } };
  }
  if (kind === "pinned" && (config as SuiteConfig["pinned"]).mode === "recent") return { kind: "reading", config: { source: "recent", max: 6 } };
  // Lists ask for at most their "Number of items" (flowplan#1147; 10, the
  // instance's most, by default): the widget shows as many of them as fit.
  if (kind === "tasks" || kind === "pinned" || kind === "inbox" || kind === "chat") return { kind, config: { ...serverConfig(kind, config), max: rowLimit(kind, config) } };
  return { kind, config: serverConfig(kind, config) };
}

// A list's "Number of items": at most this many rows, also in a tall widget.
export function rowLimit(_kind: SuiteKind, config: SuiteConfig[SuiteKind]): number {
  const max = (config as { max?: unknown }).max;
  return typeof max === "number" && Number.isFinite(max) ? Math.min(10, Math.max(1, Math.round(max))) : 10;
}

// Further answers a widget shows besides its own: "Today" its next
// appointment (the small size) and the unread mentions (a badge); "My day"
// my open tasks (it shows those due today or overdue) and the habits.
export function extraRequests(kind: SuiteKind, config: SuiteConfig[SuiteKind]): { key: string; kind: InstanceKind; config: Record<string, unknown> }[] {
  if (kind === "myday") {
    const { habitsId } = config as SuiteConfig["myday"];
    return [
      { key: "tasks", kind: "tasks", config: { source: "mine", filter: "open", max: 10 } },
      { key: "journal", kind: "journal", config: habitsId ? { habitsId } : {} },
    ];
  }
  if (kind !== "calendar") return [];
  const c = config as SuiteConfig["calendar"];
  const calendars = [...new Set(c.sources.map((s) => (s.viewId ? `${s.pageId}:${s.viewId}` : s.pageId)))].sort().slice(0, 10);
  const within = c.range === "today" ? "today" : c.range === "3days" ? "48h" : "week";
  return [
    { key: "event", kind: "event", config: { ...(calendars.length ? { calendars } : {}), within, showJoin: true, max: 3 } },
    { key: "mentions", kind: "mentions", config: { show: "all", unreadOnly: true, max: 1 } },
  ];
}

// The configuration as the instance's data endpoint takes it (app-only
// settings such as the capture buttons or the time widget's timer stay
// on the phone).
export function serverConfig(kind: SuiteKind, config: SuiteConfig[SuiteKind]): Record<string, unknown> {
  switch (kind) {
    case "capture":
      return compact({ targetId: (config as SuiteConfig["capture"]).targetId });
    case "time":
    case "cockpit":
    case "progress":
      return {};
    case "call": {
      // No calendars chosen: all of them.
      const { sources } = config as SuiteConfig["call"];
      return sources.length ? { sources } : {};
    }
    case "metric": {
      const { dashboardId, widgetId } = config as SuiteConfig["metric"];
      return compact({ dashboardId, widgetId });
    }
    case "study": {
      // No decks chosen: the instance counts all of them.
      const { pageIds } = config as SuiteConfig["study"];
      return pageIds.length ? { pageIds } : {};
    }
    default:
      return { ...config };
  }
}

// Widgets with the same settings share one answer.
export function configKey(kind: string, config: Record<string, unknown>) {
  const stable = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(stable)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((k) => [k, stable((value as Record<string, unknown>)[k])]),
          )
        : value;
  return `${kind}:${JSON.stringify(stable(config))}`;
}

// The custom headers (flowplan#860) as the iOS extensions take them: name →
// value, only when there are any. They live in the same keychain item as the
// device token and go only to that session's own instance.
export type HeaderMap = Record<string, string>;
const headerField = (headers: CustomHeader[]): { headers?: HeaderMap } =>
  headers.length ? { headers: Object.fromEntries(headers.map(({ name, value }) => [name, value])) } : {};

// What the iOS widget extension gets (native/suite.ts): the active
// profile's instance and device token. Signed out (no token) the widgets
// keep their settings and ask to sign in; without a profile they are empty.
// The share extension, the notification buttons and "Copy Flowplan details"
// read the same session, with the profile's custom headers.
// shareToken: the share extension's token for sending into a chat
// (flowplan#955, src/chat-share.ts) – only when there is one. hours24: the
// clock the profile's times of day show with – the person's time format,
// on "Automatic" the device's (flowplan#1276, native/clock.ts); left out
// when unknown (the widgets then follow the system).
export function widgetSessionFor(
  state: ProfileState,
  token: string | null,
  lang: string,
  headersOf: (id: string) => CustomHeader[] = () => [],
  shareToken: string | null = null,
  hoursOf: (id: string) => boolean | null = () => null,
) {
  const profile = activeProfile(state);
  return profile
    ? { server: profile.server, token: token || null, profile: profile.id, lang, ...headerField(headersOf(profile.id)), ...(token && shareToken ? { shareToken } : {}), ...hoursField(hoursOf(profile.id)) }
    : null;
}
const hoursField = (hours24: boolean | null) => (typeof hours24 === "boolean" ? { hours24 } : {});

// Every profile for the widgets' "Profile" setting, with its own session
// (each instance only ever gets its own token; the names stay on the
// phone). Profiles never signed in here come without token: their widgets
// ask to sign in.
export type WidgetProfile = { id: string; name: string; color: string; colorDark: string; server: string; token: string | null; lang: string; active: boolean; headers?: HeaderMap; hours24?: boolean };
export function widgetProfilesFor(
  state: ProfileState,
  tokenOf: (id: string) => string | null,
  colorOf: (id: string) => Accent,
  lang: string,
  headersOf: (id: string) => CustomHeader[] = () => [],
  hoursOf: (id: string) => boolean | null = () => null,
): WidgetProfile[] {
  return state.profiles.map((profile) => {
    const color = colorOf(profile.id);
    return {
      id: profile.id,
      name: profile.name,
      color: color.light,
      colorDark: color.dark,
      server: profile.server,
      token: tokenOf(profile.id) || null,
      lang,
      active: profile.id === state.active,
      ...headerField(headersOf(profile.id)),
      ...hoursField(hoursOf(profile.id)),
    };
  });
}

// The module reloaded the widgets after handing the session over (iOS,
// modules/flowplan-native: setWidgetSession).
export function sessionReloaded(result: string | null | undefined) {
  return result === "written" || result === "recovered" || result === "cleared";
}

// The instance answers at most 16 widgets per data request.
export const MAX_WIDGETS_PER_REQUEST = 16;
