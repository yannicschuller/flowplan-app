// What a configurable widget shows, made from the instance's answer
// (POST /api/mobile/widgets/data) for Android's widgets, which are drawn
// from React (android-suite.tsx). iOS draws the same answers in SwiftUI
// (plugins/widget-suite/ios). Finished texts in the person's language, links
// into the app, no null anywhere (summary.ts → widgetProps), nothing of a
// page behind a journal PIN or end-to-end encryption.
import { clockTime, intlLocale, t, type Locale } from "../i18n";
import { appLink, safePath, withProfile } from "../navigation";
import { dueLabel, widgetProps } from "../summary";
import { formatAge, formatBytes, formatPercent, formatWhen } from "../admin";
import type { WidgetResult } from "./api";
import { taskDetail } from "./task-detail";
import { CAPTURE_BUTTONS, DEFAULTS, needsSetup, NEWER_KINDS, parseTheme, rowLimit, type CaptureButton, type InstanceKind, type StatusShow, type SuiteConfig, type SuiteKind, type WidgetTheme } from "./suite";

// The paths of an answer are paths on the instance; anything else opens
// the start page.
export const pageLink = (path: unknown) => appLink(safePath(typeof path === "string" ? path : null) ?? "/");

// The app's own capture screen (photo and voice need the app).
export const captureLink = (mode: CaptureButton, targetId?: string) =>
  `flowplan://capture?mode=${mode}${targetId ? `&target=${encodeURIComponent(targetId)}` : ""}`;

// A video call's address from the instance ("Join"): only https, no
// credentials – the instance only names known meeting hosts.
export function joinLink(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2000) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && url.hostname.includes(".") ? url.href : null;
  } catch {
    return null;
  }
}

// The workspace's look of an answer (theme), where the instance sends one.
// A refused answer carries the theme too (flowplan#1147): a closed widget
// keeps its colours.
export function themeOf(result: WidgetResult | null | undefined): WidgetTheme | null {
  if (!result) return null;
  return parseTheme((result as { theme?: unknown }).theme) ?? (result.ok ? parseTheme(result.data?.theme) : null);
}

// Why a widget shows no content. outdated: the instance does not know this
// kind of widget yet (an older Flowplan). offline: no answer at all (no
// network, the instance down); refused: the instance answered that it
// cannot take the widget's settings (400, 422), serverError: it answered
// with another error – both with the instance's own sentence, so a problem
// on the server is not mistaken for "not reachable" (flowplan#1018).
// adminOnly: the instance's state for someone who is not an administrator
// (its 403).
export type Closed = "signedOut" | "setup" | "gone" | "offline" | "locked" | "encrypted" | "forbidden" | "outdated" | "refused" | "serverError" | "adminOnly";

// How a failed answer reads: the instance's status (0: none came) → why the
// widget is closed.
export function closedReason(kind: SuiteKind, status: number): Closed {
  // An instance from before this kind refuses it (400; 501 where it has no
  // such widget at all).
  if (NEWER_KINDS.includes(kind) && (status === 400 || status === 501)) return "outdated";
  if ((kind === "status" || kind === "cockpit") && status === 403) return "adminOnly";
  if (status === 404) return "gone";
  if (status === 403) return "forbidden";
  if (status === 423) return "locked";
  if (status === 400 || status === 422) return "refused";
  if (status > 0) return "serverError";
  return "offline";
}

// updated: the quiet footer – when the answer came from the instance
// ("Updated 14:05"; Android cannot count "12 min ago" on without drawing
// the widget again), old: more than an hour ago ("As of 01:10" with a
// warning). Not on quick capture.
// profile: the widget's profile when the person has more than one – a dot
// in its colour and its name, quiet, so two widgets of two instances are
// told apart (flowplan#1147).
export type ProfileBadge = { id: string; name: string; light: string; dark: string };
type Base = { kind: SuiteKind; title: string; url: string; updated?: string; old?: boolean; profile?: ProfileBadge };
export type ClosedView = Base & { state: "closed"; reason: Closed; message: string };

export type TaskRow = {
  // 0 overdue, 1 today, 2 later (or no date): the headings of tall widgets.
  group: 0 | 1 | 2;
  text: string;
  detail: string;
  due: string;
  late: boolean;
  url: string;
  // What "task.complete" needs back, unchanged (empty when the person may
  // not change the task, or it was just checked off).
  complete?: { source: string; pageId: string; rowId?: string; index?: number; key?: string; text: string };
  // Just checked off: drawn done until the next answer no longer lists it.
  done?: true;
  // For screen readers: the checkbox ("Mark as done: Call Anna"), or the
  // task just checked off ("Call Anna, Done").
  spoken?: string;
  // The instance refused: why, until the next refresh.
  hint?: string;
};

// Taps on a widget's buttons (native/suite.ts): the item is drawn done at
// once – until the instance's next answer – or comes back with a hint after
// a refusal. The same as on iOS (WidgetShared.swift, FPActions).
export type ActionMarks = { pending: Record<string, number>; failed: Record<string, number> };
export const PENDING_MS = 120_000;
export const FAILED_MS = 600_000;
export const taskItemId = (c: { source: string; pageId: string; rowId?: string; index?: number }) =>
  `task:${c.source}:${c.pageId}:${c.rowId ?? ""}:${typeof c.index === "number" && c.index >= 0 ? c.index : ""}`;
export const habitItemId = (pageId: string, fieldId: string) => `habit:${pageId}:${fieldId}`;
export const readItemId = (notificationId?: string) => `read:${notificationId || "all"}`;
export const inboxItemId = (id?: string) => `inbox:${id || "all"}`;
export const deadlineItemId = (c: { pageId?: string; rowId?: string; taskKey?: string }) => `deadline:${c.pageId ?? ""}:${c.rowId ?? ""}:${c.taskKey ?? ""}`;
export const TIMER_START = "timer:start";
export const TIMER_STOP = "timer:stop";
function marking(marks: ActionMarks | undefined, now: number) {
  const pending = (id: string) => !!marks && typeof marks.pending[id] === "number" && now - marks.pending[id] < PENDING_MS;
  const failed = (id: string) => !!marks && !pending(id) && typeof marks.failed[id] === "number" && now - marks.failed[id] < FAILED_MS;
  return { pending, failed, anyFailed: (prefix: string) => !!marks && Object.keys(marks.failed).some((id) => id.startsWith(prefix) && failed(id)) };
}

// The habits of a journal answer: today's state of each, with what was just
// tapped ("Journal and habits", "My day").
export type HabitsView = {
  name: string;
  line: string;
  url: string;
  // spoken: the name with its state ("Run, Done"), for screen readers.
  items: { fieldId: string; pageId: string; name: string; done: boolean; canWrite: boolean; spoken: string }[];
  // Done today (with the taps) of all habits: "1/3".
  done: number;
  total: number;
  protected: boolean;
};

// An appointment of today in "My day": "09:00–09:15" or "All day".
export type DayEvent = { title: string; when: string; calendar: string; url: string };

// The status palette's tone of a value (flowplan#1158: the cockpit's tiles).
export type Tone = "good" | "warn" | "late" | "";
export type CockpitTile = { id: string; label: string; value: string; tone: Tone };
// One instance of the cockpit's "All instances": its profile's name and
// dot, the traffic light and the main problem (or "All fine").
export type CockpitRow = { id: string; name: string; light: Tone; issue: string; url: string; dot?: { light: string; dark: string } };
// "All instances": what the app fetched per signed-in profile (native/suite.ts).
export type CockpitInstance = { id: string; name: string; light: string; dark: string; result: WidgetResult | null };

export type SuiteView =
  | ClosedView
  | (Base & { state: "capture"; target: string; buttons: { id: CaptureButton; label: string; url: string }[] })
  | (Base & {
      state: "tasks";
      // "24 open · 10 overdue"; short: "24 open" (small widgets).
      headline: string;
      short: string;
      empty: string;
      items: TaskRow[];
      // The headings of the groups (tall widgets) and the empty state's
      // quick add.
      groups: [string, string, string];
      add: { label: string; url: string };
    })
  | (Base & {
      state: "calendar";
      empty: string;
      // day: short, in front of the time where there is no room for headings
      // ("Fri"); dayLabel: the heading above a day's first entry, relative
      // ("Tomorrow", "Friday") – only when the range is more than today.
      items: { title: string; when: string; day: string; dayLabel: string; calendar: string; task: boolean; url: string }[];
      // Today, short ("Fri 27"): the header's right side.
      date: string;
      // The next appointment (the small size) and the unread mentions, from
      // the further answers.
      next?: EventItem;
      joinLabel: string;
      unread: number;
      unreadLabel: string;
    })
  | (Base & { state: "list"; empty: string; columns: string[]; items: { title: string; detail: string; url: string }[] })
  | (Base & { state: "counter"; value: string; label: string; group: string; history: { value: number; estimated: boolean }[]; estimated: string; delta: string; trend: "up" | "down" | "flat" | "" })
  | (Base & {
      state: "journal";
      journal?: { name: string; line: string; written: boolean; url: string; protected: boolean };
      habits?: HabitsView;
      today: string;
      notice?: string;
    })
  | (Base & {
      state: "myday";
      // "2 appointments · 5 tasks · 1/3".
      headline: string;
      empty: string;
      events: DayEvent[];
      // Open tasks due today or overdue.
      tasks: TaskRow[];
      // Not when the habits are behind a PIN or encrypted.
      habits?: HabitsView;
      headings: { events: string; tasks: string; habits: string };
      add: { label: string; url: string };
      today: string;
      notice?: string;
    })
  | (Base & {
      state: "time";
      today: string;
      week: string;
      days: { label: string; share: number; today: boolean }[];
      timer?: { title: string; start: number; url: string };
      start?: { pageId: string; rowId: string; fieldId: string; title: string };
      startLabel: string;
      stopLabel: string;
      hint: string;
      notice?: string;
    })
  | (Base & {
      state: "mentions";
      headline: string;
      empty: string;
      items: { id: string; text: string; when: string; read: boolean; url: string }[];
      readLabel: string;
      readAllLabel: string;
      notice?: string;
    })
  | (Base & { state: "forms"; headline: string; empty: string; items: { title: string; when: string; isNew: boolean; url: string }[] })
  | (Base & { state: "study"; count: string; label: string; detail: string; decks: { title: string; due: string; url: string }[] })
  | (Base & { state: "event"; empty: string; joinLabel: string; items: EventItem[] })
  | (Base & { state: "reading"; empty: string; items: { title: string; detail: string; progress?: number; kind: string; url: string }[] })
  | (Base & { state: "metric"; value: string; unit: string; label: string; series: number[]; delta: string; trend: "up" | "down" | "flat" | "" })
  | (Base & {
      state: "deadline";
      due: string;
      countdown: string;
      overdue: boolean;
      done: boolean;
      share?: number;
      // "Done" (deadline.done, flowplan#1147): what the action needs, while
      // it is open and the instance lets the person change it.
      complete?: { pageId: string; rowId?: string; taskKey?: string; index?: number };
      doneLabel: string;
      hint?: string;
    })
  | (Base & {
      state: "inbox";
      // What "Mark all read" marks (inbox.readAll { filter }).
      filter: "all" | "mentions";
      headline: string;
      unread: number;
      empty: string;
      items: { id: string; title: string; text: string; when: string; read: boolean; url: string }[];
      readLabel: string;
      readAllLabel: string;
      notice?: string;
    })
  | (Base & {
      // flowplan#1158: the instance at a glance – the traffic light and
      // the most important problem; medium four tiles, large eight with the
      // requests of the last 24 hours and the open problems.
      state: "cockpit";
      light: Tone;
      lightLabel: string;
      // The most important problem or notice, "" when all is fine, and
      // "+2 more".
      issue: string;
      more: string;
      active: CockpitTile;
      // Active now, error rate, free disk, last backup; then sign-ins
      // today, requests/min, version, mail and push.
      tiles: CockpitTile[];
      // AI, security and the server (the widest widgets), in three groups.
      extra: { title: string; tiles: CockpitTile[] }[];
      series: number[];
      seriesLabel: string;
      issues: { text: string; tone: Tone }[];
    })
  | (Base & { state: "cockpitAll"; headline: string; empty: string; rows: CockpitRow[] })
  | (Base & {
      state: "chat";
      unread: number;
      headline: string;
      empty: string;
      // preview "" and encrypted: end-to-end encrypted (a lock, no text).
      // line: "Ada: text" ("text" in a direct conversation; only the sender
      // when it is encrypted).
      items: { id: string; title: string; sender: string; preview: string; line: string; encrypted: boolean; when: string; unread: boolean; url: string }[];
      encryptedLabel: string;
    })
  | (Base & {
      state: "call";
      empty: string;
      joinLabel: string;
      // join: the call's address (https), else its page in the app.
      next?: { title: string; when: string; countdown: string; now: boolean; start: number; end: number; join: string; url: string };
      // "Then: Retro · 15:00".
      after: string;
    })
  | (Base & {
      state: "onthisday";
      date: string;
      empty: string;
      // "1 year ago", "2 years ago" … with what was written then.
      groups: { label: string; yearsAgo: number; items: { title: string; excerpt: string; kind: string; url: string }[] }[];
    })
  | (Base & {
      state: "progress";
      done: number;
      planned: number;
      // done of planned, 0–1.
      share: number;
      value: string;
      label: string;
      streak: string;
      streakDays: number;
      best: string;
    })
  | (Base & {
      state: "status";
      show: StatusShow;
      // The one number or word, big; what it is; how it stands.
      value: string;
      label: string;
      tone: "good" | "warn" | "late" | "";
      detail: string;
      // Used of total (disk, quota), 0–1.
      share?: number;
      // The live metric's last values.
      series: number[];
    });

export type EventItem = { title: string; when: string; countdown: string; allDay: boolean; now: boolean; start: number; end: number; location: string; calendar: string; join?: string; url: string };

// The appointments of a next-appointment answer still to come (or running),
// the first with its countdown. Timed ones in UTC (ISO), all-day ones as
// dates – those from the start of their first to the end of their last day,
// on the phone.
function eventItems(d: Data, options: { showJoin: boolean; max: number; now: number; locale: Locale }): EventItem[] {
  const { now, locale } = options;
  return list(d.items)
    .map((item) => {
      const allDay = item.allDay === true;
      const day = (value: unknown, end: boolean) => {
        const text = str(value);
        return /^\d{4}-\d{2}-\d{2}$/.test(text) ? Date.parse(`${text}T${end ? "23:59:59" : "00:00:00"}`) : Date.parse(text);
      };
      const start = allDay ? day(item.start, false) : Date.parse(str(item.start));
      const end = allDay ? day(item.end || item.start, true) : Date.parse(str(item.end));
      return { item, allDay, start, end: Number.isFinite(end) ? end : start };
    })
    .filter(({ start, end }) => Number.isFinite(start) && end >= now - 60_000)
    .slice(0, options.max)
    .map(({ item, allDay, start, end }) => {
      const running = !allDay && start <= now && now < end;
      const join = options.showJoin ? joinLink(item.joinUrl) : null;
      return {
        title: str(item.title),
        when: eventWhen(start, end, allDay, now, locale),
        countdown: running ? t("eventNow", {}, locale) : allDay ? "" : t("countdownIn", { time: formatDuration(start - now, locale) }, locale),
        allDay,
        now: running,
        start,
        end,
        location: str(item.location),
        calendar: str(item.calendarName ?? item.calendar),
        ...(join ? { join } : {}),
        url: pageLink(item.url),
      };
    });
}

// "Updated 14:05", or older than an hour "As of 01:10" (another day: with
// the date).
export function updatedLine(at: number, now: number, locale: Locale) {
  const time = formatWhen(at, now, locale);
  const sameDay = new Date(at).toDateString() === new Date(now).toDateString();
  const when = sameDay ? time : `${time} ${clockTime(at, locale)}`;
  const old = now - at > 3_600_000;
  return { updated: old ? t("widgetAsOf", { time: when }, locale) : t("widgetUpdatedAt", { time: when }, locale), old };
}

const TITLES: Record<SuiteKind, Parameters<typeof t>[0]> = {
  capture: "suiteCapture",
  tasks: "widgetTasks",
  calendar: "suiteCalendar",
  pinned: "suitePinned",
  counter: "suiteCounter",
  journal: "suiteJournal",
  time: "suiteTime",
  mentions: "suiteMentions",
  forms: "suiteForms",
  study: "widgetStudy",
  event: "suiteEvent",
  reading: "suiteReading",
  metric: "suiteMetric",
  deadline: "suiteDeadline",
  myday: "suiteMyDay",
  inbox: "suiteInbox",
  status: "suiteStatus",
  cockpit: "suiteCockpit",
  chat: "suiteChat",
  call: "suiteCall",
  onthisday: "suiteOnThisDay",
  progress: "suiteProgress",
};
export const kindTitle = (kind: SuiteKind, locale: Locale) => t(TITLES[kind], {}, locale);

// `answer`: the instance's failed answer – its sentence goes with "Check the
// widget settings", its status with "The server answered with an error".
export function closedView(kind: SuiteKind, reason: Closed, locale: Locale, title = "", url = "/", answer?: { status: number; error: string }): ClosedView {
  const messages: Record<Closed, Parameters<typeof t>[0]> = {
    signedOut: "widgetSignIn",
    setup: "widgetSetup",
    gone: "widgetGone",
    forbidden: "widgetGone",
    offline: "widgetOffline",
    locked: "widgetLocked",
    encrypted: "widgetEncrypted",
    outdated: "widgetOutdated",
    refused: "widgetRefused",
    serverError: "widgetServerError",
    adminOnly: "adminOnly",
  };
  let message = t(messages[reason], { status: answer?.status ?? 0 }, locale);
  // The instance's own sentence (plain text, one line, short).
  const said = (answer?.error ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  if ((reason === "refused" || reason === "serverError") && said) message = `${message}: ${said}`;
  return {
    kind,
    state: "closed",
    reason,
    title: title || kindTitle(kind, locale),
    message,
    url: reason === "signedOut" ? appLink("/") : pageLink(url),
  };
}

type Data = Record<string, unknown>;
const str = (value: unknown, fallback = "") => (typeof value === "string" ? value : fallback);
const num = (value: unknown, fallback = 0) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);
const list = (value: unknown) => (Array.isArray(value) ? (value.filter((v) => v && typeof v === "object") as Data[]) : []);

// "1:30 h" – hours as the time tracking shows them.
export function formatHours(hours: number) {
  const minutes = Math.max(0, Math.round(hours * 60));
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")} h`;
}

function clockOf(iso: string, locale: Locale) {
  const at = Date.parse(iso);
  return Number.isFinite(at) ? clockTime(at, locale) : "";
}
// "25 min", "3 h", "2 d": a short duration, rounded the way a countdown
// reads (no plural forms needed).
export function formatDuration(ms: number, locale: Locale) {
  const minutes = Math.max(1, Math.round(Math.abs(ms) / 60_000));
  if (minutes < 60) return t("durationMinutes", { count: minutes }, locale);
  const hours = Math.round(minutes / 60);
  if (hours < 36) return t("durationHours", { count: hours }, locale);
  return t("durationDays", { count: Math.round(hours / 24) }, locale);
}

// When an appointment is: "14:00–15:00", "Tomorrow 09:30", "Fri 09:30",
// "All day" – relative to now.
function eventWhen(start: number, end: number, allDay: boolean, now: number, locale: Locale) {
  const day = (at: number) => {
    const d = new Date(at);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const today = day(now);
  const tomorrow = day(now + 86_400_000);
  const startDay = day(start);
  const prefix = startDay === today ? "" : startDay === tomorrow ? t("tomorrow", {}, locale) : dueLabel(startDay, today, locale);
  if (allDay) return prefix ? `${prefix} · ${t("allDay", {}, locale)}` : t("allDay", {}, locale);
  const clock = (at: number) => clockTime(at, locale);
  const range = end > start && day(end) === startDay ? `${clock(start)}–${clock(end)}` : clock(start);
  return prefix ? `${prefix} ${range}` : range;
}

// "Fri 27": a day short, as the header of "Today" has it.
function dayAndDate(day: string, locale: Locale) {
  const at = Date.parse(`${day}T12:00:00Z`);
  return Number.isFinite(at) ? new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", day: "numeric", timeZone: "UTC" }).format(new Date(at)) : "";
}

function weekdayOf(day: string, locale: Locale) {
  const at = Date.parse(`${day}T12:00:00Z`);
  return Number.isFinite(at) ? new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", timeZone: "UTC" }).format(new Date(at)) : day;
}

// The tasks of a tasks answer as rows, with what was just checked off; the
// open ones and the overdue ones for the counter.
function tasksOf(d: Data, today: string, locale: Locale, marks: ReturnType<typeof marking>) {
  const items = list(d.items);
  const rows = items.map((item) => {
    const due = typeof item.due === "string" ? item.due : null;
    const complete = widgetProps({
      source: str(item.source, "doc"),
      pageId: str(item.pageId),
      rowId: typeof item.rowId === "string" ? item.rowId : undefined,
      index: typeof item.index === "number" ? item.index : undefined,
      key: typeof item.key === "string" && item.key ? item.key : undefined,
      text: str(item.text),
    });
    const id = taskItemId(complete);
    const row: TaskRow = {
      group: !due ? 2 : due < today ? 0 : due === today ? 1 : 2,
      text: str(item.text),
      // The page, or what the task belongs to and its tags (flowplan#1033).
      detail: taskDetail({ page: item.page, context: item.context, tags: item.tags }),
      due: dueLabel(due, today, locale),
      late: !!due && due < today,
      url: pageLink(item.url),
    };
    if (marks.pending(id)) {
      row.done = true;
      row.spoken = `${row.text}, ${t("markDone", {}, locale)}`;
    } else if (item.canEdit === true) {
      row.complete = complete;
      row.spoken = t("taskMarkDone", { text: row.text }, locale);
    }
    if (marks.failed(id)) row.hint = t("widgetCheckFailed", {}, locale);
    return row;
  });
  const total = Math.max(0, num(d.total, items.length) - rows.filter((row) => row.done).length);
  // The instance's count of overdue tasks where it sends one; otherwise
  // those of the answer (at most ten).
  const lateDone = rows.filter((row) => row.done && row.group === 0).length;
  const overdue = typeof d.overdue === "number" ? Math.max(0, d.overdue - lateDone) : rows.filter((row) => !row.done && row.group === 0).length;
  return { rows, total, overdue };
}

// The habits of a journal answer; behind a PIN or encrypted only their state.
function habitsOf(h: Data, locale: Locale, marks: ReturnType<typeof marking>): HabitsView {
  const closed = h.locked === true || h.encrypted === true;
  // Just tapped: the other state until the next answer.
  const items = closed
    ? []
    : list(h.items).map((item) => {
        const tapped = marks.pending(habitItemId(str(h.id), str(item.fieldId)));
        const name = str(item.name);
        const done = tapped ? item.done !== true : item.done === true;
        return { fieldId: str(item.fieldId), pageId: str(h.id), name, done, canWrite: h.canWrite === true, spoken: `${name}, ${t(done ? "markDone" : "habitOpen", {}, locale)}` };
      });
  const shift = list(h.items).filter((item) => marks.pending(habitItemId(str(h.id), str(item.fieldId)))).reduce((sum, item) => sum + (item.done === true ? -1 : 1), 0);
  const done = closed ? 0 : Math.max(0, num(h.done) + shift);
  const total = closed ? 0 : Math.max(num(h.total), items.length);
  return {
    name: closed ? kindTitle("journal", locale) : str(h.name),
    protected: closed,
    line: closed ? t(h.locked === true ? "widgetLockedShort" : "widgetEncryptedShort", {}, locale) : t("habitsDone", { done, total: num(h.total) }, locale),
    url: pageLink(h.url),
    items,
    done,
    total,
  };
}

type ViewOptions = {
  locale: Locale;
  today: string;
  signedIn: boolean;
  now?: number;
  marks?: ActionMarks;
  // When the answer came from the instance (ms): the footer.
  fetchedAt?: number;
  // Further answers the widget shows ("Today": event, mentions).
  extras?: Record<string, WidgetResult | null | undefined>;
  // The widget's profile: its links open the page in that profile
  // (flowplan://open?profile=…, navigation.ts), and – badge – its dot and
  // name when there is more than one profile.
  profile?: string | null;
  badge?: ProfileBadge | null;
  // The cockpit's "All instances": every signed-in profile's answer.
  instances?: CockpitInstance[];
};

// Every link of a view into the app carries the widget's profile: a tap on
// a widget of a profile that is not active opens its page there, not in the
// wrong instance (flowplan#1147).
function linked<T>(value: T, profile: string): T {
  if (typeof value === "string") return (value.startsWith("flowplan://") ? withProfile(value, profile) : value) as T;
  if (Array.isArray(value)) return value.map((v) => linked(v, profile)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, linked(v, profile)])) as T;
  return value;
}

// The view of one widget: a result of the data request (or none yet).
export function suiteView<K extends SuiteKind>(kind: K, config: SuiteConfig[K], result: WidgetResult | null, options: ViewOptions): SuiteView {
  let view = viewOf(kind, config, result, options);
  if (options.profile) view = linked(view, options.profile);
  if (options.badge) view = { ...view, profile: options.badge };
  if (view.state === "closed" || view.state === "capture" || typeof options.fetchedAt !== "number" || !Number.isFinite(options.fetchedAt)) return view;
  return { ...view, ...updatedLine(options.fetchedAt, options.now ?? Date.now(), options.locale) };
}

function viewOf<K extends SuiteKind>(kind: K, config: SuiteConfig[K], result: WidgetResult | null, options: ViewOptions): SuiteView {
  const { locale, today } = options;
  const now = options.now ?? Date.now();
  const marks = marking(options.marks, now);
  if (!options.signedIn) return closedView(kind, "signedOut", locale);
  if (kind === "cockpit" && (config as SuiteConfig["cockpit"]).instances === "all") return cockpitAllOf(options.instances ?? [], locale);
  if (needsSetup(kind, config as SuiteConfig[SuiteKind]))
    return closedView(kind, "setup", locale);
  if (!result) return closedView(kind, "offline", locale);
  if (!result.ok) return closedView(kind, closedReason(kind, result.status), locale, "", "/", result);
  const d = result.data;
  // "My day" shows the calendar's answer under its own name.
  const title = kind === "myday" ? kindTitle(kind, locale) : str(d.title) || kindTitle(kind, locale);
  const url = pageLink(d.url);
  if (d.locked === true) return closedView(kind, "locked", locale, title, str(d.url, "/"));
  if (d.encrypted === true) return closedView(kind, "encrypted", locale, "", str(d.url, "/"));
  // What the answer is (serverRequest): "Key figure" of a database is a
  // counter's, "Pages" recently opened a continue-reading answer.
  const shown: SuiteKind =
    kind === "metric" && (config as SuiteConfig["metric"]).source === "database"
      ? "counter"
      : kind === "pinned" && (config as SuiteConfig["pinned"]).mode === "recent"
        ? "reading"
        : kind;
  switch (shown) {
    case "capture": {
      const target = d.target as Data | null;
      if (!target) return closedView(kind, "gone", locale, title);
      const buttons = (config as SuiteConfig["capture"]).buttons.filter((b) => CAPTURE_BUTTONS.includes(b));
      const voice = d.voice !== false;
      const labels = { note: "captureNote", task: "captureTask", voice: "captureVoice", photo: "capturePhoto" } as const;
      return {
        kind,
        state: "capture",
        title,
        url: captureLink("note", str(target.id)),
        target: str(target.name),
        // Voice memos only where the instance takes them.
        buttons: (buttons.length ? buttons : DEFAULTS.capture.buttons)
          .filter((b) => b !== "voice" || voice)
          .map((id) => ({ id, label: t(labels[id], {}, locale), url: captureLink(id, str(target.id)) })),
      };
    }
    case "tasks": {
      const { rows, total, overdue } = tasksOf(d, today, locale, marks);
      return {
        kind,
        state: "tasks",
        title,
        url: (config as SuiteConfig["tasks"]).source === "mine" ? appLink("/#tasks") : url,
        short: total ? t("tasksOpen", { count: total }, locale) : t("tasksDone", {}, locale),
        headline: !total
          ? t("tasksDone", {}, locale)
          : overdue
            ? `${t("tasksOpen", { count: total }, locale)} · ${t("tasksOverdue", { count: overdue }, locale)}`
            : t("tasksOpen", { count: total }, locale),
        empty: t("tasksDone", {}, locale),
        // "Number of items" (flowplan#1147): at most that many rows.
        items: rows.slice(0, rowLimit(kind, config as SuiteConfig[SuiteKind])),
        groups: [t("groupOverdue", {}, locale), t("widgetToday", {}, locale), t("groupLater", {}, locale)],
        add: { label: t("newTask", {}, locale), url: captureLink("task") },
      };
    }
    case "calendar": {
      const range = (config as SuiteConfig["calendar"]).range;
      const event = options.extras?.event;
      const next = event && event.ok ? eventItems(event.data, { showJoin: true, max: 1, now, locale })[0] : undefined;
      const mentions = options.extras?.mentions;
      const counts = (mentions && mentions.ok ? mentions.data.unread : null) as Data | null;
      const unread = counts ? Math.max(0, num(counts.mentions) + num(counts.assignments)) : 0;
      return {
        kind,
        state: "calendar",
        title,
        url: appLink("/#home"),
        empty: t("calendarEmpty", {}, locale),
        ...(next ? { next } : {}),
        joinLabel: t("eventJoin", {}, locale),
        unread,
        unreadLabel: unread ? t("widgetUnread", { count: unread }, locale) : "",
        date: dayAndDate(today, locale),
        items: list(d.items).map((item) => {
          const task = item.type === "task";
          const day = str(item.day);
          return {
            title: str(item.title),
            when: task ? t("captureTask", {}, locale) : item.timed === true ? clockOf(str(item.start), locale) : t("allDay", {}, locale),
            day: range === "today" ? "" : day === today ? t("widgetToday", {}, locale) : weekdayOf(day, locale),
            dayLabel: range === "today" ? "" : dueLabel(day || null, today, locale),
            calendar: str(item.calendar),
            task,
            url: pageLink(item.url),
          };
        }),
      };
    }
    case "pinned": {
      const columns = Array.isArray(d.properties) ? d.properties.filter((p): p is string => typeof p === "string").slice(0, 3) : [];
      return {
        kind,
        state: "list",
        title,
        url: (config as SuiteConfig["pinned"]).mode === "favorites" ? appLink("/#home") : url,
        empty: (config as SuiteConfig["pinned"]).mode === "favorites" ? t("favoritesEmpty", {}, locale) : t("pinnedEmpty", {}, locale),
        columns,
        items: list(d.items).slice(0, rowLimit(kind, config as SuiteConfig[SuiteKind])).map((item) => {
          // Protected favorites: no title, just the state.
          const closed = item.locked === true ? t("widgetLockedShort", {}, locale) : item.encrypted === true ? t("widgetEncryptedShort", {}, locale) : "";
          const values = Array.isArray(item.values) ? item.values.filter((v): v is string => typeof v === "string" && !!v).slice(0, 3) : [];
          return {
            title: closed || str(item.title),
            detail: closed ? "" : values.length ? values.join(" · ") : str(item.detail),
            url: pageLink(item.url),
          };
        }),
      };
    }
    case "counter": {
      const history = list(d.history).map((h) => ({ value: num(h.value), estimated: h.estimated === true }));
      // The trend: the last day of the history against its first.
      const delta = history.length > 1 ? history[history.length - 1].value - history[0].value : null;
      return {
        kind,
        state: "counter",
        delta:
          delta === null
            ? ""
            : `${delta > 0 ? "+" : delta < 0 ? "−" : "±"}${new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 2 }).format(Math.abs(delta))} · ${t("trendDays", { count: history.length }, locale)}`,
        trend: delta === null ? "" : delta > 0 ? "up" : delta < 0 ? "down" : "flat",
        title,
        url,
        value: str(d.formatted, "–"),
        label: str(d.label),
        group: str(d.group),
        history,
        estimated: history.some((h) => h.estimated) ? t("counterEstimated", {}, locale) : "",
      };
    }
    case "journal": {
      const j = d.journal as Data | null,
        h = d.habits as Data | null;
      const view: Extract<SuiteView, { state: "journal" }> = { kind, state: "journal", title, url, today };
      if (j) {
        const closed = j.locked === true || j.encrypted === true;
        const streak = num(j.streak);
        view.journal = {
          name: j.encrypted === true ? kindTitle("journal", locale) : str(j.name),
          protected: j.locked === true,
          written: j.written === true,
          line:
            j.locked === true
              ? t("widgetLockedShort", {}, locale)
              : j.written === true
                ? streak > 1
                  ? t("journalStreak", { count: streak }, locale)
                  : t("journalWritten", {}, locale)
                : t("journalWrite", {}, locale),
          url: pageLink(closed ? j.url : (j.today ?? j.url)),
        };
        view.url = view.journal.url;
      }
      if (h) {
        view.habits = habitsOf(h, locale, marks);
        if (marks.anyFailed("habit:")) view.notice = t("widgetCheckFailed", {}, locale);
      }
      return view;
    }
    case "time": {
      const days = list(d.days).slice(0, 7);
      const max = Math.max(0.01, ...days.map((day) => num(day.hours)));
      const running = d.timer as Data | null;
      const chosen = (config as SuiteConfig["time"]).timer;
      const recent = list(d.recent);
      // The start button starts the chosen timer, or the most recent one.
      const pick = (chosen && recent.find((r) => r.rowId === chosen.rowId && r.fieldId === chosen.fieldId)) || recent[0];
      const view: Extract<SuiteView, { state: "time" }> = {
        kind,
        state: "time",
        title,
        url: appLink("/#home"),
        today: formatHours(num(d.today)),
        week: formatHours(num(d.week)),
        days: days.map((day) => ({ label: weekdayOf(str(day.day), locale).slice(0, 2), share: num(day.hours) / max, today: day.day === today })),
        startLabel: t("timerStart", {}, locale),
        stopLabel: t("timerStop", {}, locale),
        hint: pick || running ? "" : t("noRecentTimer", {}, locale),
      };
      if (marks.failed(TIMER_START) || marks.failed(TIMER_STOP)) view.notice = t("widgetActionFailed", {}, locale);
      if (running && typeof running.start === "number")
        view.timer = { title: str(running.title) || str(running.database) || t("widgetTimer", {}, locale), start: running.start, url: pageLink(running.url) };
      else if (chosen && !pick) view.start = { ...chosen, title: "" };
      else if (pick) view.start = { pageId: str(pick.pageId), rowId: str(pick.rowId), fieldId: str(pick.fieldId), title: str(pick.title) || str(pick.database) };
      return view;
    }
    case "mentions": {
      const unread = (d.unread ?? {}) as Data;
      const allRead = marks.pending(readItemId());
      // Marked read here: read until the next answer.
      const items = list(d.items).map((item) => ({
        id: str(item.id),
        text: str(item.text),
        when: typeof item.createdAt === "number" ? formatWhen(item.createdAt, now, locale) : "",
        read: item.read === true || allRead || marks.pending(readItemId(str(item.id))),
        url: pageLink(item.url),
        wasRead: item.read === true,
      }));
      const count = allRead ? 0 : Math.max(0, num(unread.mentions) + num(unread.assignments) - items.filter((item) => item.read && !item.wasRead).length);
      const view: Extract<SuiteView, { state: "mentions" }> = {
        kind,
        state: "mentions",
        title,
        url: appLink("/#inbox"),
        headline: count ? t("widgetUnread", { count }, locale) : t("widgetInboxEmpty", {}, locale),
        empty: t("mentionsEmpty", {}, locale),
        items: items.map(({ wasRead: _wasRead, ...item }) => item),
        readLabel: t("markRead", {}, locale),
        readAllLabel: t("markAllRead", {}, locale),
      };
      if (marks.anyFailed("read:")) view.notice = t("widgetActionFailed", {}, locale);
      return view;
    }
    case "forms": {
      const fresh = num(d.new);
      return {
        kind,
        state: "forms",
        title,
        url,
        headline: fresh ? t("formsNew", { count: fresh }, locale) : t("formsEmpty", {}, locale),
        empty: t("formsEmpty", {}, locale),
        items: list(d.items).map((item) => ({
          title: str(item.title),
          when:
            typeof item.createdAt === "number"
              ? formatWhen(item.createdAt, now, locale)
              : typeof item.createdAt === "string" && Number.isFinite(Date.parse(item.createdAt))
                ? formatWhen(Date.parse(item.createdAt), now, locale)
                : "",
          isNew: item.new === true,
          url: pageLink(item.url),
        })),
      };
    }
    case "study": {
      // "Karten fällig" (#352): the cards left today in all decks or the
      // chosen ones, the next deck first; a tap opens #study, a deck's row
      // the deck.
      const due = Math.max(0, Math.round(num(d.due)));
      const streak = Math.max(0, Math.round(num(d.streak)));
      // A deck's row starts studying it where the instance names how
      // (studyUrl: its study view in focus mode, "&study=1"); otherwise it
      // opens the deck.
      const decks = list(d.decks).map((deck) => ({ title: str(deck.title), due: String(Math.max(0, Math.round(num(deck.due)))), url: pageLink(deck.studyUrl ?? deck.url) }));
      return {
        kind,
        state: "study",
        title,
        url: appLink("/#study"),
        count: String(due),
        label: due ? decks[0]?.title || t("widgetStudyDue", { count: due }, locale) : t("widgetStudyDone", {}, locale),
        detail: streak ? t("widgetStudyStreak", { count: streak }, locale) : "",
        decks,
      };
    }
    case "event": {
      // "Nächster Termin": the next one to three appointments, the first
      // with its countdown and "Join" for a video call.
      // Timed ones in UTC (ISO), all-day ones as dates – those from the
      // start of their first to the end of their last day, on the phone.
      const showJoin = (config as SuiteConfig["event"]).showJoin !== false;
      const items = eventItems(d, { showJoin, max: (config as SuiteConfig["event"]).max || 3, now, locale });
      return {
        kind,
        state: "event",
        title: str(d.title) || kindTitle(kind, locale),
        url: items[0]?.url ?? appLink("/#home"),
        empty: t("eventEmpty", {}, locale),
        joinLabel: t("eventJoin", {}, locale),
        items,
      };
    }
    case "reading":
      return {
        kind,
        state: "reading",
        title,
        url: appLink("/#home"),
        empty: t("readingEmpty", {}, locale),
        items: list(d.items)
          .slice(0, Math.min(10, (config as SuiteConfig["reading"]).max || 6))
          .map((item) => {
            const closed = item.locked === true ? t("widgetLockedShort", {}, locale) : item.encrypted === true ? t("widgetEncryptedShort", {}, locale) : "";
            const raw = typeof item.progress === "number" && Number.isFinite(item.progress) ? Math.min(1, Math.max(0, item.progress)) : undefined;
            const progress = closed ? undefined : raw;
            const opened = typeof item.lastOpened === "number" ? item.lastOpened : Date.parse(str(item.lastOpened));
            // A book: the page read last, and how far.
            const where = closed ? "" : str(item.detail);
            return {
              title: closed || str(item.title),
              detail:
                progress !== undefined
                  ? [where, t("readingProgress", { percent: Math.round(progress * 100) }, locale)].filter(Boolean).join(" · ")
                  : where || (!closed && Number.isFinite(opened) ? formatWhen(opened, now, locale) : ""),
              ...(progress !== undefined ? { progress } : {}),
              kind: str(item.kind, "document"),
              url: pageLink(item.url),
            };
          }),
      };
    case "metric": {
      // The number tile's source is not readable for the person (or behind
      // a PIN): no number.
      if (d.available === false) return closedView(kind, "forbidden", locale, title, str(d.url, "/"));
      const series = (Array.isArray(d.series) ? d.series : []).filter((v): v is number => typeof v === "number" && Number.isFinite(v)).slice(-30);
      const delta = typeof d.delta === "number" && Number.isFinite(d.delta) ? d.delta : null;
      const value = str(d.formatted) || (typeof d.value === "number" ? new Intl.NumberFormat(intlLocale(locale)).format(d.value) : "–");
      return {
        kind,
        state: "metric",
        title,
        url,
        value,
        unit: str(d.unit),
        label: str(d.label),
        series,
        delta: delta === null ? "" : `${delta > 0 ? "+" : delta < 0 ? "−" : "±"}${new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 2 }).format(Math.abs(delta))}`,
        trend: delta === null ? "" : delta > 0 ? "up" : delta < 0 ? "down" : "flat",
      };
    }
    case "myday": {
      // The same as iOS (FPMyDayView): today's appointments still to come or
      // running (all-day ones too), the open tasks due today or overdue, and
      // today's habits – not when they are behind a PIN or encrypted.
      const events: DayEvent[] = list(d.items)
        .filter((item) => item.type !== "task")
        .filter((item) => {
          if (item.timed !== true) return true;
          const end = Date.parse(str(item.end) || str(item.start));
          return !Number.isFinite(end) || end >= now;
        })
        .map((item) => {
          const start = clockOf(str(item.start), locale);
          const end = clockOf(str(item.end), locale);
          return {
            title: str(item.title),
            when: item.timed === true ? (end && end !== start ? `${start}–${end}` : start) : t("allDay", {}, locale),
            calendar: str(item.calendar),
            url: pageLink(item.url),
          };
        });
      const taskAnswer = options.extras?.tasks;
      const tasks = taskAnswer && taskAnswer.ok ? tasksOf(taskAnswer.data, today, locale, marks).rows.filter((row) => row.group < 2) : [];
      const journal = options.extras?.journal;
      const h = journal && journal.ok ? (journal.data.habits as Data | null) : null;
      const habits = h && h.locked !== true && h.encrypted !== true ? habitsOf(h, locale, marks) : undefined;
      const open = tasks.filter((row) => !row.done).length;
      const parts = [
        events.length ? t("myDayEvents", { count: events.length }, locale) : "",
        tasks.length ? t("myDayTasks", { count: open }, locale) : "",
        habits?.items.length ? `${habits.done}/${habits.total}` : "",
      ];
      const view: Extract<SuiteView, { state: "myday" }> = {
        kind,
        state: "myday",
        title,
        url: appLink("/#home"),
        headline: parts.filter(Boolean).join(" · "),
        empty: t("myDayEmpty", {}, locale),
        events,
        tasks,
        ...(habits?.items.length ? { habits } : {}),
        headings: { events: t("myDayAppointments", {}, locale), tasks: t("myDayDue", {}, locale), habits: habits?.name || t("configHabits", {}, locale) },
        add: { label: t("newTask", {}, locale), url: captureLink("task") },
        today,
      };
      if (marks.anyFailed("habit:")) view.notice = t("widgetCheckFailed", {}, locale);
      return view;
    }
    case "deadline": {
      const due = Date.parse(str(d.due));
      const done = d.done === true;
      const dateOnly = d.allDay === true || /^\d{4}-\d{2}-\d{2}$/.test(str(d.due));
      // A day without a time is due at its end.
      const at = Number.isFinite(due) ? (dateOnly ? Date.parse(`${str(d.due).slice(0, 10)}T23:59:59`) : due) : NaN;
      const overdue = !done && (d.overdue === true || (Number.isFinite(at) && at < now));
      const label = Number.isFinite(at)
        ? dateOnly
          ? dueLabel(str(d.due).slice(0, 10), today, locale)
          : clockTime(at, locale, { weekday: "short", day: "numeric", month: "short" })
        : "";
      const created = Date.parse(str(d.created ?? d.createdAt));
      const c = config as SuiteConfig["deadline"];
      const id = deadlineItemId(c);
      const tapped = marks.pending(id);
      const target = c.pageId ? { pageId: c.pageId, ...(c.rowId ? { rowId: c.rowId } : {}), ...(c.taskKey ? { taskKey: c.taskKey } : {}), ...(typeof c.index === "number" ? { index: c.index } : {}) } : null;
      return {
        kind,
        state: "deadline",
        doneLabel: t("markDone", {}, locale),
        // Only where the instance says it can be done here (completable).
        ...(target && !done && !tapped && d.completable === true ? { complete: target } : {}),
        ...(marks.failed(id) ? { hint: t("widgetCheckFailed", {}, locale) } : {}),
        title,
        url,
        due: label ? t("deadlineDue", { date: label }, locale) : "",
        countdown: done || tapped
          ? t("deadlineDone", {}, locale)
          : !Number.isFinite(at)
            ? ""
            : overdue
              ? t("countdownOverdue", { time: formatDuration(now - at, locale) }, locale)
              : t("countdownLeft", { time: formatDuration(at - now, locale) }, locale),
        overdue: overdue && !tapped,
        done: done || tapped,
        // How much of the time is gone, where the instance says when it began.
        ...(Number.isFinite(created) && Number.isFinite(at) && at > created ? { share: Math.min(1, Math.max(0, (now - created) / (at - created))) } : {}),
      };
    }
    case "inbox": {
      // The inbox (flowplan#1147): the newest first, "read" per item and for
      // all; read here: read until the next answer.
      const allRead = marks.pending(inboxItemId());
      const items = list(d.items).map((item) => {
        const id = str(item.id);
        const at = typeof item.at === "number" ? item.at : Date.parse(str(item.at));
        const wasRead = item.read === true;
        return {
          id,
          title: str(item.title),
          text: str(item.text),
          when: Number.isFinite(at) ? formatWhen(at, now, locale) : "",
          read: wasRead || allRead || marks.pending(inboxItemId(id)),
          url: pageLink(item.link ?? item.url ?? "/#inbox"),
          wasRead,
        };
      });
      const counted = typeof d.unread === "number" ? d.unread : d.unread && typeof d.unread === "object" ? num((d.unread as Data).mentions) + num((d.unread as Data).assignments) + num((d.unread as Data).other) : items.filter((i) => !i.wasRead).length;
      const unread = allRead ? 0 : Math.max(0, counted - items.filter((i) => i.read && !i.wasRead).length);
      const mentions = (config as SuiteConfig["inbox"]).filter === "mentions";
      const view: Extract<SuiteView, { state: "inbox" }> = {
        kind,
        state: "inbox",
        title: str(d.title) || (mentions ? kindTitle("mentions", locale) : kindTitle("inbox", locale)),
        url: appLink("/#inbox"),
        headline: unread ? t("widgetUnread", { count: unread }, locale) : t("widgetInboxEmpty", {}, locale),
        unread,
        empty: mentions ? t("mentionsEmpty", {}, locale) : t("inboxEmpty", {}, locale),
        items: items.slice(0, rowLimit(kind, config as SuiteConfig[SuiteKind])).map(({ wasRead: _wasRead, ...item }) => item),
        readLabel: t("markRead", {}, locale),
        readAllLabel: t("markAllRead", {}, locale),
        filter: mentions ? "mentions" : "all",
      };
      if (marks.anyFailed("inbox:")) view.notice = t("widgetActionFailed", {}, locale);
      return view;
    }
    case "status":
      return { kind, state: "status", title: str(d.title) || kindTitle(kind, locale), url: pageLink(d.url ?? "/#admin"), ...statusOf(d, config as SuiteConfig["status"], now, locale) };
    case "cockpit":
      return { kind, state: "cockpit", title, url: pageLink(d.url ?? MONITORING), ...cockpitOf(d, now, locale) };
    case "chat": {
      const items = list(d.items).map((item) => {
        const at = typeof item.at === "number" ? item.at : Date.parse(str(item.at));
        const encrypted = item.preview === null || item.encrypted === true;
        const title = str(item.title),
          sender = str(item.sender),
          preview = encrypted ? "" : str(item.preview).replace(/\s+/g, " ").trim();
        const direct = !sender || sender === title;
        return {
          id: str(item.id),
          title,
          sender,
          preview,
          line: encrypted ? (direct ? "" : sender) : direct ? preview : `${sender}: ${preview}`,
          encrypted,
          when: Number.isFinite(at) ? formatWhen(at, now, locale) : "",
          unread: item.unread !== false,
          url: pageLink(item.url ?? "/#chat"),
        };
      });
      const unread = typeof d.unread === "number" && Number.isFinite(d.unread) ? Math.max(0, d.unread) : items.filter((i) => i.unread).length;
      return {
        kind,
        state: "chat",
        title,
        url: appLink("/#chat"),
        unread,
        headline: unread ? t("widgetUnread", { count: unread }, locale) : "",
        empty: t("chatEmpty", {}, locale),
        items: items.slice(0, rowLimit(kind, config as SuiteConfig[SuiteKind])),
        encryptedLabel: t("chatEncrypted", {}, locale),
      };
    }
    case "call": {
      const n = d.next && typeof d.next === "object" ? (d.next as Data) : null;
      const a = d.after && typeof d.after === "object" ? (d.after as Data) : null;
      const start = n ? Date.parse(str(n.start)) : NaN;
      const endRaw = n ? Date.parse(str(n.end)) : NaN;
      const end = Number.isFinite(endRaw) ? endRaw : start;
      const next =
        n && Number.isFinite(start) && end >= now - 60_000
          ? {
              title: str(n.title),
              when: eventWhen(start, end, false, now, locale),
              countdown: start <= now ? t("eventNow", {}, locale) : t("countdownIn", { time: formatDuration(start - now, locale) }, locale),
              now: start <= now,
              start,
              end,
              join: joinLink(n.joinUrl) ?? pageLink(n.url),
              url: pageLink(n.url),
            }
          : undefined;
      const afterStart = a ? Date.parse(str(a.start)) : NaN;
      return {
        kind,
        state: "call",
        title,
        url: next?.url ?? appLink("/#home"),
        empty: t("callEmpty", {}, locale),
        joinLabel: t("eventJoin", {}, locale),
        ...(next ? { next } : {}),
        after: a && Number.isFinite(afterStart) ? t("callThen", { title: str(a.title), time: eventWhen(afterStart, afterStart, false, now, locale) }, locale) : "",
      };
    }
    case "onthisday": {
      const byYear = new Map<number, { title: string; excerpt: string; kind: string; url: string }[]>();
      for (const item of list(d.items)) {
        const years = num(item.yearsAgo);
        if (!Number.isInteger(years) || years < 1) continue;
        const entries = byYear.get(years) ?? [];
        entries.push({ title: str(item.title), excerpt: str(item.excerpt).replace(/\s+/g, " ").trim(), kind: str(item.kind, "page"), url: pageLink(item.url) });
        byYear.set(years, entries);
      }
      const day = str(d.date, today);
      const at = Date.parse(`${day.slice(0, 10)}T12:00:00Z`);
      return {
        kind,
        state: "onthisday",
        title,
        url,
        date: Number.isFinite(at) ? new Intl.DateTimeFormat(intlLocale(locale), { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(at)) : "",
        empty: t("onThisDayEmpty", {}, locale),
        groups: [...byYear.entries()]
          .sort(([a], [b]) => a - b)
          .map(([yearsAgo, items]) => ({ yearsAgo, label: yearsAgo === 1 ? t("yearAgo", {}, locale) : t("yearsAgo", { count: yearsAgo }, locale), items })),
      };
    }
    case "progress": {
      const done = Math.max(0, Math.round(num(d.done))),
        planned = Math.max(0, Math.round(num(d.planned))),
        streak = Math.max(0, Math.round(num(d.streak))),
        best = Math.max(0, Math.round(num(d.best)));
      return {
        kind,
        state: "progress",
        title,
        url: pageLink(d.url ?? "/#tasks"),
        done,
        planned,
        share: planned ? Math.min(1, done / planned) : done ? 1 : 0,
        value: `${done}/${planned}`,
        label: planned || done ? t("progressDone", {}, locale) : t("progressNothing", {}, locale),
        streak: streak ? t("journalStreak", { count: streak }, locale) : "",
        streakDays: streak,
        best: best ? t("progressBest", { count: best }, locale) : "",
      };
    }
  }
  return closedView(kind, "offline", locale);
}

// The instance's state (flowplan#1147) as one big value. The answer:
// { title, show, state: "ok" | "notice" | "problem", at, url } and the
// fields of what it shows (lib/mobile-widget-kinds.ts in Flowplan): health
// { problems[], notices[], version … }, errors { errorsHour … }, live
// { metric, value, series }, backup { enabled, lastAt, failed },
// disk/database { unit: "bytes", used, total }, quota { unit: "share",
// used, total: 1 }. Read defensively: an older or newer instance may send
// less.
type StatusPart = { value: string; label: string; tone: "good" | "warn" | "late" | ""; detail: string; share?: number; series: number[]; show: StatusShow };
export function statusOf(d: Data, config: SuiteConfig["status"], now: number, locale: Locale): StatusPart {
  const show = config.show;
  const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  const state = str(d.state);
  const stateTone = state === "problem" ? "late" : state === "notice" ? "warn" : state === "ok" ? "good" : "";
  const base = { show, series: [] as number[], detail: "" };
  switch (show) {
    case "health": {
      const problems = Array.isArray(d.problems) ? d.problems.length : 0;
      const notices = Array.isArray(d.notices) ? d.notices.length : 0;
      const value =
        stateTone === "late"
          ? problems > 1 ? t("adminProblems", { count: problems }, locale) : t("adminProblem", {}, locale)
          : stateTone === "warn"
            ? notices > 1 ? t("adminNotices", { count: notices }, locale) : t("adminNotice", {}, locale)
            : stateTone === "good" ? t("adminAllFine", {}, locale) : "–";
      return { ...base, value, label: t("adminHealth", {}, locale), tone: stateTone, detail: str(d.version) };
    }
    case "errors": {
      const count = number(d.errorsHour) ?? 0;
      return { ...base, value: new Intl.NumberFormat(intlLocale(locale)).format(count), label: t("adminErrorsHour", {}, locale), tone: stateTone || (count >= 10 ? "late" : count > 0 ? "warn" : "good") };
    }
    case "backup": {
      const raw = d.lastAt;
      const at = typeof raw === "number" ? raw : Date.parse(str(raw));
      const off = d.enabled === false;
      const failed = d.failed === true;
      const tone = stateTone || (failed ? "late" : off || !Number.isFinite(at) || now - at > 2 * 86_400_000 ? "warn" : "good");
      return {
        ...base,
        value: Number.isFinite(at) ? formatWhen(at, now, locale) : t("adminBackupNone", {}, locale),
        label: t("adminLastBackup", {}, locale),
        tone,
        detail: failed ? t("adminProblemBackup", {}, locale) : off ? t("adminBackupOff", {}, locale) : "",
      };
    }
    case "disk":
    case "database":
    case "quota": {
      const used = number(d.used),
        total = number(d.total);
      const shares = d.unit === "share";
      const share = used !== null && total ? Math.min(1, Math.max(0, used / total)) : undefined;
      const label = show === "disk" ? t("adminDiskUsed", {}, locale) : show === "database" ? t("adminDatabaseFiles", {}, locale) : t("adminFullestShort", {}, locale);
      const value = share !== undefined ? formatPercent(share, locale) : used !== null && !shares ? formatBytes(used, locale) : show === "quota" ? t("adminNoQuota", {}, locale) : "–";
      const amounts = !shares && used !== null && total ? `${formatBytes(used, locale)} / ${formatBytes(total, locale)}` : "";
      return {
        ...base,
        value,
        label,
        tone: stateTone || (share === undefined ? "" : share >= 0.9 ? "late" : share >= 0.75 ? "warn" : "good"),
        detail: amounts,
        ...(share !== undefined ? { share } : {}),
      };
    }
    case "live": {
      const metric = config.metric ?? "activeNow";
      const labels = { activeNow: "adminActiveNow", requestsPerMinute: "adminRequestsMinute", errorRate: "adminErrorRate", errorsHour: "adminErrorsHour", signinsToday: "adminSigninsToday" } as const;
      const value = number(d.value);
      // Oldest first; gaps (null) left out.
      const series = (Array.isArray(d.series) ? d.series : []).filter((v): v is number => typeof v === "number" && Number.isFinite(v)).slice(-24);
      const formatted = value === null ? "–" : metric === "errorRate" && value <= 1 ? formatPercent(value, locale, 1) : new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 1 }).format(value);
      return { ...base, value: formatted, label: t(labels[metric], {}, locale), tone: stateTone === "late" || stateTone === "warn" ? stateTone : "", series };
    }
  }
}

// ---- The instance cockpit (flowplan#1158, administrators) ----

const MONITORING = "/#admin/monitoring";
const ISSUE_KEYS = {
  alerts: "adminProblemAlerts",
  backup: "adminProblemBackup",
  s3: "adminProblemS3",
  key: "adminProblemKey",
  mail: "adminProblemMail",
  export: "adminProblemExport",
  ldap: "adminProblemLdap",
  restore: "adminNoticeRestore",
  backupOff: "adminNoticeBackupOff",
  mailOff: "adminNoticeMailOff",
  domains: "adminNoticeDomains",
  maintenance: "adminNoticeMaintenance",
} as const;

// One line for a problem or notice code of the cockpit's answer – the
// words of the instance's state (admin.ts); unknown codes of newer
// instances get a general word.
export function cockpitIssueText(code: string, problem: boolean, d: Data, locale: Locale) {
  const quota = d.quota && typeof d.quota === "object" ? (d.quota as Data) : {};
  const nearlyFull = typeof quota.nearlyFull === "number" ? quota.nearlyFull : 0;
  if (code === "workers") return typeof d.failingWorkers === "number" && d.failingWorkers > 0 ? t("adminProblemWorkers", { count: d.failingWorkers }, locale) : t("cockpitWorkers", {}, locale);
  if (code === "quota") return nearlyFull > 0 ? t("adminNoticeQuota", { count: nearlyFull }, locale) : t("cockpitQuota", {}, locale);
  const key = ISSUE_KEYS[code as keyof typeof ISSUE_KEYS];
  return key ? t(key, {}, locale) : t(problem ? "adminProblemOther" : "adminNoticeOther", {}, locale);
}

const toneOf = (state: unknown): Tone => (state === "problem" ? "late" : state === "notice" ? "warn" : state === "ok" ? "good" : "");
const lightLabelOf = (tone: Tone, locale: Locale) =>
  tone === "late" ? t("adminLightProblem", {}, locale) : tone === "warn" ? t("adminLightNotice", {}, locale) : tone === "good" ? t("adminAllFine", {}, locale) : "–";
// A share the instance sends as 0–1 or as a percentage.
const shareOf = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value > 1 ? value / 100 : value)) : null);

// The problems first, then the notices, in words.
function cockpitIssues(d: Data, locale: Locale) {
  const codes = (value: unknown) => (Array.isArray(value) ? value.filter((c): c is string => typeof c === "string") : []);
  return [
    ...codes(d.problems).map((code) => ({ text: cockpitIssueText(code, true, d, locale), tone: "late" as const })),
    ...codes(d.notices).map((code) => ({ text: cockpitIssueText(code, false, d, locale), tone: "warn" as const })),
  ];
}

// The cockpit's answer: { state, problems, notices, metrics, activeNow,
// signinsToday, requestsPerMinute, errorRate, errorsHour, series, disk,
// database, uploads, s3, backup, quota, version, update, mail, push, ai,
// security, server, restarts } (lib/mobile-widget-kinds.ts in Flowplan).
// Read defensively: an older or newer instance may send less.
export function cockpitOf(d: Data, now: number, locale: Locale) {
  const n = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  const number = (value: unknown) => {
    const v = n(value);
    return v === null ? "–" : new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 0 }).format(v);
  };
  const percent = (share: number | null) => (share === null ? "–" : formatPercent(share, locale, share > 0 && share < 0.1 ? 1 : 0));
  const light = toneOf(d.state);
  const issues = cockpitIssues(d, locale);
  const metrics = d.metrics !== false;
  const tile = (id: string, label: Parameters<typeof t>[0], value: string, tone: Tone = ""): CockpitTile => ({ id, label: t(label, {}, locale), value, tone });

  const rate = metrics ? n(d.errorRate) : null;
  const disk = d.disk && typeof d.disk === "object" ? (d.disk as Data) : null;
  const total = disk ? n(disk.total) : null,
    used = disk ? n(disk.used) : null;
  const free = total && used !== null ? Math.min(1, Math.max(0, (total - used) / total)) : null;
  const backup = d.backup && typeof d.backup === "object" ? (d.backup as Data) : {};
  const lastAt = typeof backup.lastAt === "number" ? backup.lastAt : Date.parse(str(backup.lastAt));
  const age = Number.isFinite(lastAt) ? now - lastAt : null;
  const backupTile =
    backup.enabled === false
      ? tile("backup", "adminLastBackup", t("cockpitOff", {}, locale), "warn")
      : backup.failed === true
        ? tile("backup", "adminLastBackup", t("cockpitFailed", {}, locale), "late")
        : age === null
          ? tile("backup", "adminLastBackup", t("adminBackupNone", {}, locale), "late")
          : tile("backup", "adminLastBackup", t("adminAgo", { time: formatAge(age, locale) }, locale), age > 2 * 86_400_000 ? "late" : age > 86_400_000 + 3_600_000 ? "warn" : "good");
  const version = str(d.version),
    update = str(d.update);
  const mail = d.mail && typeof d.mail === "object" ? (d.mail as Data) : null;
  const failedMail = mail ? num(mail.failed) : 0,
    queued = mail ? num(mail.pending) : 0;
  const mailPush =
    failedMail > 0
      ? tile("mail", "cockpitMailPush", t("cockpitMailFailed", { count: failedMail }, locale), "late")
      : d.push === "problem"
        ? tile("mail", "cockpitMailPush", t("cockpitPushProblem", {}, locale), "late")
        : queued > 0
          ? tile("mail", "cockpitMailPush", t("cockpitMailQueued", { count: queued }, locale))
          : !mail && d.push !== "ok"
            ? tile("mail", "cockpitMailPush", "–")
            : tile("mail", "cockpitMailPush", t("cockpitOk", {}, locale), "good");
  const active = tile("active", "adminActiveNow", metrics ? number(d.activeNow) : "–");
  const tiles: CockpitTile[] = [
    active,
    tile("errors", "adminErrorRate", percent(rate), rate === null ? "" : rate >= 0.05 ? "late" : rate >= 0.01 ? "warn" : ""),
    tile("disk", "adminDiskFree", percent(free), free === null ? "" : free < 0.05 ? "late" : free < 0.15 ? "warn" : ""),
    backupTile,
    tile("signins", "adminSigninsToday", metrics ? number(d.signinsToday) : "–"),
    tile("requests", "adminRequestsMinute", metrics ? number(d.requestsPerMinute) : "–"),
    tile("version", "cockpitVersion", update ? `${version || "–"} → ${update}` : version || "–", update ? "warn" : ""),
    mailPush,
  ];
  const ai = d.ai && typeof d.ai === "object" ? (d.ai as Data) : null;
  const budget = ai ? shareOf(ai.budgetShare) : null;
  const security = d.security && typeof d.security === "object" ? (d.security as Data) : {};
  const server = d.server && typeof d.server === "object" ? (d.server as Data) : {};
  const restarts = d.restarts && typeof d.restarts === "object" ? (d.restarts as Data) : {};
  const load = (share: number | null): Tone => (share === null ? "" : share >= 0.9 ? "late" : share >= 0.75 ? "warn" : "");
  const cpu = shareOf(server.cpu),
    memory = shareOf(server.memory);
  const tokens = ai ? n(ai.tokensToday) : null;
  const incidents = num(security.openIncidents),
    reports = num(security.reports),
    crashes = num(restarts.crashes);
  const extra = [
    {
      title: t("cockpitAi", {}, locale),
      tiles: [
        tile("aiTokens", "cockpitAiTokens", tokens === null ? "–" : new Intl.NumberFormat(intlLocale(locale), { notation: "compact", maximumFractionDigits: 1 }).format(tokens)),
        tile("aiBudget", "cockpitAiBudget", percent(budget), budget === null ? "" : budget >= 1 ? "late" : budget >= 0.8 ? "warn" : ""),
      ],
    },
    {
      title: t("cockpitSecurity", {}, locale),
      tiles: [
        tile("failedSignins", "cockpitFailedSignins", number(security.failedSignins)),
        tile("incidents", "cockpitIncidents", number(security.openIncidents), incidents > 0 ? "late" : ""),
        tile("reports", "cockpitReports", number(security.reports), reports > 0 ? "warn" : ""),
      ],
    },
    {
      title: t("cockpitServer", {}, locale),
      tiles: [tile("cpu", "cockpitCpu", percent(cpu), load(cpu)), tile("memory", "cockpitMemory", percent(memory), load(memory)), tile("crashes", "cockpitCrashes", number(restarts.crashes), crashes > 0 ? "warn" : "")],
    },
  ];
  // Requests per hour, oldest first; a chart only when something was counted.
  const series = (Array.isArray(d.series) ? d.series : []).map((v) => (typeof v === "number" && Number.isFinite(v) ? v : 0)).slice(-24);
  return {
    light,
    lightLabel: lightLabelOf(light, locale),
    issue: issues[0]?.text ?? "",
    more: issues.length > 1 ? t("adminMore", { count: issues.length - 1 }, locale) : "",
    active,
    tiles,
    extra,
    series: metrics && series.some((v) => v > 0) ? series : [],
    seriesLabel: t("adminRequests24h", {}, locale),
    issues,
  };
}

// "All instances": one row per signed-in profile where the account
// administers the instance; those that answer 403 are left out, those that
// cannot be reached say so (grey).
export function cockpitAllOf(instances: CockpitInstance[], locale: Locale): SuiteView {
  const rows: CockpitRow[] = [];
  for (const instance of instances) {
    const result = instance.result;
    if (result && !result.ok && result.status === 403) continue;
    const url = withProfile(appLink(MONITORING), instance.id);
    const dot = { light: instance.light, dark: instance.dark };
    if (!result || !result.ok) {
      rows.push({ id: instance.id, name: instance.name, light: "", issue: t(result ? "widgetServerError" : "widgetOffline", { status: result && !result.ok ? result.status : 0 }, locale), url, dot });
      continue;
    }
    const d = result.data;
    const light = toneOf(d.state);
    const issues = cockpitIssues(d, locale);
    rows.push({ id: instance.id, name: instance.name, light, issue: issues[0]?.text ?? lightLabelOf(light, locale), url: withProfile(appLink(safePath(str(d.url)) ?? MONITORING), instance.id), dot });
  }
  // The ones that need attention first.
  const rank = { late: 0, warn: 1, "": 2, good: 3 } as const;
  rows.sort((a, b) => rank[a.light] - rank[b.light]);
  if (!rows.length) return closedView("cockpit", instances.length ? "adminOnly" : "signedOut", locale);
  const attention = rows.filter((row) => row.light === "late" || row.light === "warn").length;
  return {
    kind: "cockpit",
    state: "cockpitAll",
    title: kindTitle("cockpit", locale),
    url: appLink(MONITORING),
    headline: attention ? t("cockpitAttention", { count: attention }, locale) : t("adminAllFine", {}, locale),
    empty: t("adminOnly", {}, locale),
    rows,
  };
}

// The items of a list that fit, with the heading of their group where it
// changes – only when they fall into more than one group and there are at
// least minRows rows (a heading takes half a row): the same grid as iOS
// (FPGrid.fit). Android's rows are 40 dp, the height of a tap target.
export function groupedRows<T, G>(items: T[], rows: number, groupOf: (item: T) => G, minRows: number) {
  const headings = rows >= minRows && new Set(items.map(groupOf)).size > 1;
  const out: { item: T; heading?: G }[] = [];
  let used = 0;
  for (const item of items) {
    const group = groupOf(item);
    const heading = headings && (!out.length || groupOf(out[out.length - 1].item) !== group) ? group : undefined;
    const need = heading === undefined ? 1 : 1.5;
    if (used + need > rows) break;
    used += need;
    out.push(heading === undefined ? { item } : { item, heading });
  }
  return { rows: out, headings };
}

// The tasks that fit, grouped Overdue / Today / Later in tall widgets.
// showDue: under "Today" the day says nothing new (as on iOS).
export function taskRows(items: TaskRow[], rows: number) {
  const { rows: out, headings } = groupedRows(items, rows, (item) => item.group, 6);
  return out.map((row) => ({ ...row, showDue: !(headings && row.item.group === 1) }));
}

// "My day" on Android: how many appointments and tasks fit in the space
// left by the header, the footer and the habits (dp). Medium (lower than
// 260 dp): two columns, appointments | tasks, the habits below; large: one
// column, up to four appointments, the tasks in the room left, the habits
// at the bottom – as FPMyDayView on iOS.
export const MYDAY_TALL = 260;
export function myDayRows(counts: { events: number; tasks: number; habits: boolean }, height: number, footer: boolean) {
  const ROW = 40,
    HEADING = 20,
    GAP = 6;
  const space = height - 56 - (footer ? 16 : 0);
  if (height < MYDAY_TALL) {
    const rows = Math.max(1, Math.floor((space - (counts.habits ? ROW + GAP : 0) - HEADING) / ROW));
    return { columns: !!counts.events && !!counts.tasks, events: Math.min(counts.events, rows), tasks: Math.min(counts.tasks, rows) };
  }
  const headings = (counts.events ? HEADING : 0) + (counts.tasks ? HEADING + GAP : 0) + (counts.habits ? HEADING + ROW + GAP : 0);
  const total = Math.max(1, Math.floor((space - headings) / ROW));
  // Appointments up to four (half the rows) when there are tasks; what the
  // tasks leave over goes to the appointments.
  const share = counts.tasks ? Math.max(Math.min(4, Math.max(1, Math.floor(total / 2))), total - counts.tasks) : total;
  const events = Math.min(counts.events, share);
  return { columns: false, events, tasks: Math.min(counts.tasks, Math.max(0, total - events)) };
}

// Made-up content for the widget pickers and previews, in the person's
// language: the same answer shapes the instance sends.
export function sampleResult(kind: SuiteKind, locale: Locale, today: string, now = Date.now()): WidgetResult {
  // The last one, Brazilian Portuguese, only where it differs from the European.
  const L = (de: string, en: string, fr: string, zh: string, pl: string, pt: string, ru: string, es: string, hi: string, zhHant: string, ptBr = pt) => ({ de, en, es, fr, hi, pl, pt, "pt-BR": ptBr, ru, zh, "zh-Hant": zhHant })[locale];
  const day = (offset: number) => {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + offset);
    return d.toISOString().slice(0, 10);
  };
  const id = "00000000-0000-4000-8000-000000000000";
  const data: Record<InstanceKind, Data> = {
    capture: { title: kindTitle("capture", locale), target: { id, name: L("Eingang", "Inbox", "Boîte d’entrée", "收件箱", "Skrzynka odbiorcza", "Caixa de entrada", "Входящие", "Bandeja de entrada", "इनबॉक्स", "收件匣"), kind: "database" }, voice: true },
    tasks: {
      title: L("Meine Aufgaben", "My tasks", "Mes tâches", "我的任务", "Moje zadania", "As minhas tarefas", "Мои задачи", "Mis tareas", "मेरे टास्क", "我的任務", "Minhas tarefas"),
      total: 3,
      items: [
        { source: "doc", pageId: id, text: L("Angebot an Müller senden", "Send offer to Miller", "Envoyer l’offre à Martin", "给王磊发送报价", "Wyślij ofertę do Nowaka", "Enviar proposta à Silva", "Отправить предложение Иванову", "Enviar la oferta a García", "शर्मा जी को ऑफ़र भेजें", "給陳志明傳送報價"), due: day(-1), page: L("Vertrieb", "Sales", "Ventes", "销售", "Sprzedaż", "Vendas", "Продажи", "Ventas", "सेल्स", "銷售"), url: "/#tasks", canEdit: true },
        { source: "doc", pageId: id, text: L("Retro vorbereiten", "Prepare the retro", "Préparer la rétro", "准备回顾会", "Przygotuj retro", "Preparar a retro", "Подготовить ретро", "Preparar la retro", "रेट्रो की तैयारी करें", "準備回顧會"), due: today, page: L("Team", "Team", "Équipe", "团队", "Zespół", "Equipa", "Команда", "Equipo", "टीम", "團隊", "Equipe"), url: "/#tasks", canEdit: true },
        { source: "doc", pageId: id, text: L("Reisekosten abrechnen", "Submit travel expenses", "Note de frais du voyage", "报销差旅费", "Rozlicz koszty podróży", "Apresentar despesas de viagem", "Отчитаться о командировочных", "Presentar los gastos del viaje", "यात्रा खर्च जमा करें", "申報差旅費", "Enviar despesas de viagem"), due: day(1), page: L("Finanzen", "Finance", "Finances", "财务", "Finanse", "Finanças", "Финансы", "Finanzas", "फ़ाइनेंस", "財務"), url: "/#tasks", canEdit: true },
      ],
    },
    calendar: {
      title: L("Heute", "Today", "Aujourd’hui", "今天", "Dziś", "Hoje", "Сегодня", "Hoy", "आज", "今天"),
      items: [
        { type: "event", title: L("Standup", "Stand-up", "Point d’équipe", "站会", "Stand-up", "Stand-up", "Стендап", "Reunión diaria", "स्टैंड-अप", "站立會議"), day: today, start: `${today}T07:30:00Z`, timed: true, calendar: L("Team", "Team", "Équipe", "团队", "Zespół", "Equipa", "Команда", "Equipo", "टीम", "團隊", "Equipe"), url: "/" },
        { type: "event", title: L("Kundentermin Müller", "Client meeting Miller", "Rendez-vous client Martin", "与王磊的客户会议", "Spotkanie z klientem Nowakiem", "Reunião com a cliente Silva", "Встреча с клиентом Ивановым", "Reunión con el cliente García", "क्लाइंट मीटिंग शर्मा जी", "與陳志明的客戶會議"), day: today, start: `${today}T12:00:00Z`, timed: true, calendar: L("Vertrieb", "Sales", "Ventes", "销售", "Sprzedaż", "Vendas", "Продажи", "Ventas", "सेल्स", "銷售"), url: "/" },
        { type: "task", title: L("Retro vorbereiten", "Prepare the retro", "Préparer la rétro", "准备回顾会", "Przygotuj retro", "Preparar a retro", "Подготовить ретро", "Preparar la retro", "रेट्रो की तैयारी करें", "準備回顧會"), day: today, timed: false, calendar: L("Team", "Team", "Équipe", "团队", "Zespół", "Equipa", "Команда", "Equipo", "टीम", "團隊", "Equipe"), url: "/" },
      ],
    },
    pinned: {
      title: L("Favoriten", "Favorites", "Favoris", "收藏", "Ulubione", "Favoritos", "Избранное", "Favoritos", "पसंदीदा", "收藏"),
      items: [
        { id, kind: "document", title: L("Wochenplan", "Weekly plan", "Plan de la semaine", "周计划", "Plan tygodnia", "Plano semanal", "План на неделю", "Plan semanal", "साप्ताहिक प्लान", "週計畫"), url: "/" },
        { id, kind: "database", title: "Roadmap", url: "/" },
        { id, kind: "record", title: L("Website-Relaunch", "Website relaunch", "Refonte du site", "网站改版", "Odświeżenie strony internetowej", "Relançamento do site", "Перезапуск сайта", "Relanzamiento de la web", "वेबसाइट रीलॉन्च", "網站改版"), detail: "Roadmap", url: "/" },
      ],
    },
    counter: {
      title: L("Bewerbungen", "Applications", "Candidatures", "求职申请", "Rekrutacja", "Candidaturas", "Отклики на вакансии", "Candidaturas", "आवेदन", "求職申請"),
      label: L("Einträge", "Records", "Entrées", "记录", "Rekordy", "Registos", "Записи", "Registros", "रिकॉर्ड", "記錄", "Registros"),
      formatted: "42",
      history: [28, 29, 29, 31, 30, 32, 33, 33, 35, 36, 38, 39, 41, 42].map((value, i) => ({ day: day(i - 13), value, ...(i < 4 ? { estimated: true } : {}) })),
      url: "/",
    },
    journal: {
      title: L("Journal", "Journal", "Journal", "日记", "Dziennik", "Diário", "Дневник", "Diario", "जर्नल", "日記"),
      journal: { id, name: L("Mein Journal", "My journal", "Mon journal", "我的日记", "Mój dziennik", "O meu diário", "Мой дневник", "Mi diario", "मेरा जर्नल", "我的日記", "Meu diário"), written: true, streak: 6, today: "/", canWrite: true, trackers: [] },
      habits: {
        id,
        name: L("Gewohnheiten", "Habits", "Habitudes", "习惯", "Nawyki", "Hábitos", "Привычки", "Hábitos", "आदतें", "習慣"),
        done: 2,
        total: 3,
        canWrite: true,
        url: "/",
        items: [
          { fieldId: "a", name: L("Laufen", "Run", "Courir", "跑步", "Bieganie", "Correr", "Бег", "Correr", "दौड़ना", "跑步"), done: true },
          { fieldId: "b", name: L("Lesen", "Read", "Lire", "阅读", "Czytanie", "Ler", "Чтение", "Leer", "पढ़ना", "閱讀"), done: true },
          { fieldId: "c", name: L("Kein Zucker", "No sugar", "Sans sucre", "不吃糖", "Bez cukru", "Sem açúcar", "Без сахара", "Sin azúcar", "चीनी नहीं", "不吃糖"), done: false },
        ],
      },
    },
    time: {
      title: L("Zeit diese Woche", "Time this week", "Temps cette semaine", "本周时间", "Czas w tym tygodniu", "Tempo esta semana", "Время за неделю", "Tiempo esta semana", "इस हफ़्ते का समय", "本週時間"),
      today: 3.5,
      week: 17.25,
      days: [6.5, 7.25, 3.5, 0, 0, 0, 0].map((hours, i) => ({ day: day(i - 2), hours })),
      timer: { start: now - 47 * 60_000, title: L("Angebot schreiben", "Write offer", "Rédiger l’offre", "撰写报价", "Napisz ofertę", "Escrever proposta", "Написать предложение", "Redactar la oferta", "ऑफ़र लिखें", "撰寫報價"), database: L("Projekte", "Projects", "Projets", "项目", "Projekty", "Projetos", "Проекты", "Proyectos", "प्रोजेक्ट", "專案"), url: "/" },
      recent: [],
    },
    mentions: {
      title: L("Erwähnungen", "Mentions", "Mentions", "提及", "Wzmianki", "Menções", "Упоминания", "Menciones", "उल्लेख", "提及"),
      unread: { mentions: 2, assignments: 1 },
      items: [
        { id: "1", type: "mention", text: L("Ada hat dich in „Roadmap“ erwähnt", "Ada mentioned you in “Roadmap”", "Ada vous a mentionné dans « Roadmap »", "Ada 在“Roadmap”中提及了你", "Ada wspomniała Cię w „Roadmap”", "A Ada mencionou-o em “Roadmap”", "Ада упомянула вас в «Roadmap»", "Ada te ha mencionado en “Roadmap”", "अदा ने “Roadmap” में आपका उल्लेख किया", "Ada 在「Roadmap」中提及了你", "Ada mencionou você em “Roadmap”"), read: false, createdAt: now - 20 * 60_000, url: "/" },
        { id: "2", type: "assignment", text: L("Ben hat dir „Retro vorbereiten“ gegeben", "Ben gave you “Prepare the retro”", "Ben vous a confié « Préparer la rétro »", "Ben 把“准备回顾会”分配给了你", "Ben przypisał Ci „Przygotuj retro”", "O Ben atribuiu-lhe “Preparar a retro”", "Бен поручил вам «Подготовить ретро»", "Ben te ha asignado “Preparar la retro”", "बेन ने आपको “रेट्रो की तैयारी करें” सौंपा", "Ben 把「準備回顧會」分配給了你", "Ben atribuiu “Preparar a retro” a você"), read: false, createdAt: now - 3 * 3_600_000, url: "/" },
      ],
    },
    forms: {
      title: L("Kontaktformular", "Contact form", "Formulaire de contact", "联系表单", "Formularz kontaktowy", "Formulário de contacto", "Форма обратной связи", "Formulario de contacto", "संपर्क फ़ॉर्म", "聯絡表單", "Formulário de contato"),
      total: 12,
      new: 2,
      items: [
        { id: "1", title: "Clara Weber", createdAt: now - 35 * 60_000, new: true, url: "/" },
        { id: "2", title: "Jonas Klein", createdAt: now - 5 * 3_600_000, new: true, url: "/" },
        { id: "3", title: "Mia Sommer", createdAt: now - 30 * 3_600_000, new: false, url: "/" },
      ],
    },
    event: {
      title: L("Nächster Termin", "Next appointment", "Prochain rendez-vous", "下一个日程", "Najbliższe spotkanie", "Próximo compromisso", "Следующая встреча", "Próxima cita", "अगली अपॉइंटमेंट", "下一個行程"),
      items: [
        {
          id: "1",
          title: L("Kundentermin Müller", "Client meeting Miller", "Rendez-vous client Martin", "与王磊的客户会议", "Spotkanie z klientem Nowakiem", "Reunião com a cliente Silva", "Встреча с клиентом Ивановым", "Reunión con el cliente García", "क्लाइंट मीटिंग शर्मा जी", "與陳志明的客戶會議"),
          start: new Date(now + 25 * 60_000).toISOString(),
          end: new Date(now + 85 * 60_000).toISOString(),
          allDay: false,
          location: "Zoom",
          joinUrl: "https://zoom.us/j/0000000000",
          calendarName: L("Vertrieb", "Sales", "Ventes", "销售", "Sprzedaż", "Vendas", "Продажи", "Ventas", "सेल्स", "銷售"),
          url: "/",
        },
        {
          id: "2",
          title: L("Retro", "Retro", "Rétro", "回顾会", "Retro", "Retro", "Ретро", "Retro", "रेट्रो", "回顧會"),
          start: new Date(now + 4 * 3_600_000).toISOString(),
          end: new Date(now + 5 * 3_600_000).toISOString(),
          allDay: false,
          calendarName: L("Team", "Team", "Équipe", "团队", "Zespół", "Equipa", "Команда", "Equipo", "टीम", "團隊", "Equipe"),
          url: "/",
        },
      ],
    },
    inbox: {
      title: L("Posteingang", "Inbox", "Boîte de réception", "收件箱", "Skrzynka odbiorcza", "Caixa de entrada", "Входящие", "Bandeja de entrada", "इनबॉक्स", "收件匣"),
      unread: 3,
      items: [
        { id: "1", title: L("Ada hat dich erwähnt", "Ada mentioned you", "Ada vous a mentionné", "Ada 提及了你", "Ada wspomniała Cię", "A Ada mencionou-o", "Ада упомянула вас", "Ada te ha mencionado", "अदा ने आपका उल्लेख किया", "Ada 提及了你", "Ada mencionou você"), text: "Roadmap", at: now - 20 * 60_000, link: "/", read: false },
        { id: "2", title: L("Neue Aufgabe für dich", "New task for you", "Nouvelle tâche pour vous", "你有新任务", "Nowe zadanie dla Ciebie", "Nova tarefa para si", "Новая задача для вас", "Nueva tarea para ti", "आपके लिए नया टास्क", "你有新任務", "Nova tarefa para você"), text: L("Retro vorbereiten", "Prepare the retro", "Préparer la rétro", "准备回顾会", "Przygotuj retro", "Preparar a retro", "Подготовить ретро", "Preparar la retro", "रेट्रो की तैयारी करें", "準備回顧會"), at: now - 3 * 3_600_000, link: "/", read: false },
        { id: "3", title: L("Kommentar von Ben", "Comment from Ben", "Commentaire de Ben", "Ben 的评论", "Komentarz od Bena", "Comentário do Ben", "Комментарий от Бена", "Comentario de Ben", "बेन की टिप्पणी", "Ben 的留言", "Comentário de Ben"), text: L("Wochenplan", "Weekly plan", "Plan de la semaine", "周计划", "Plan tygodnia", "Plano semanal", "План на неделю", "Plan semanal", "साप्ताहिक प्लान", "週計畫"), at: now - 26 * 3_600_000, link: "/", read: true },
      ],
    },
    status: { title: L("Instanz", "Instance", "Instance", "实例", "Instancja", "Instância", "Экземпляр", "Instancia", "इंस्टेंस", "實例"), show: "health", state: "ok", problems: [], notices: [], version: "0.19.0", at: now, url: "/#admin" },
    // flowplan#1158.
    cockpit: {
      title: kindTitle("cockpit", locale),
      state: "notice",
      problems: [],
      notices: ["quota"],
      metrics: true,
      activeNow: 14,
      signinsToday: 27,
      requestsPerMinute: 86,
      errorRate: 0.002,
      errorsHour: 3,
      series: [12, 9, 6, 4, 3, 3, 5, 14, 38, 61, 72, 70, 64, 69, 74, 71, 66, 58, 44, 33, 27, 22, 18, 15].map((v) => v * 60),
      disk: { used: 62 * 1024 ** 3, total: 100 * 1024 ** 3 },
      database: 2.1 * 1024 ** 3,
      uploads: 11.3 * 1024 ** 3,
      s3: null,
      backup: { enabled: true, lastAt: new Date(now - 3 * 3_600_000).toISOString(), failed: false },
      quota: { share: 0.92, nearlyFull: 1, workspaces: 6 },
      version: "1.4.2",
      update: "1.5.0",
      mail: { pending: 0, failed: 0 },
      push: "ok",
      ai: { tokensToday: 48_200, budgetShare: 0.38 },
      security: { failedSignins: 4, openIncidents: 0, reports: 1 },
      server: { cpu: 0.23, memory: 0.61 },
      restarts: { total: 2, crashes: 0 },
      url: "/#admin/monitoring",
    },
    chat: {
      title: kindTitle("chat", locale),
      unread: 4,
      items: [
        {
          id: "1",
          title: L("Team", "Team", "Équipe", "团队", "Zespół", "Equipa", "Команда", "Equipo", "टीम", "團隊", "Equipe"),
          sender: "Ada",
          preview: L("Kann jemand die Retro übernehmen?", "Can someone take over the retro?", "Quelqu’un peut-il animer la rétro ?", "有人能主持回顾会吗？", "Czy ktoś może poprowadzić retro?", "Alguém pode conduzir a retro?", "Кто-нибудь может провести ретро?", "¿Alguien puede llevar la retro?", "क्या कोई रेट्रो संभाल सकता है?", "有人能主持回顧會嗎？"),
          at: now - 5 * 60_000,
          unread: true,
          url: "/#chat",
        },
        { id: "2", title: "Ben", sender: "Ben", preview: null, at: now - 48 * 60_000, unread: true, url: "/#chat" },
        {
          id: "3",
          title: L("Vertrieb", "Sales", "Ventes", "销售", "Sprzedaż", "Vendas", "Продажи", "Ventas", "सेल्स", "銷售"),
          sender: "Clara",
          preview: L("Das Angebot ist raus.", "The offer is out.", "L’offre est partie.", "报价已发出。", "Oferta wysłana.", "A proposta foi enviada.", "Предложение отправлено.", "La oferta ya está enviada.", "ऑफ़र भेज दिया गया है।", "報價已發出。"),
          at: now - 3 * 3_600_000,
          unread: true,
          url: "/#chat",
        },
      ],
    },
    call: {
      title: kindTitle("call", locale),
      next: {
        title: L("Kundentermin Müller", "Client meeting Miller", "Rendez-vous client Martin", "与王磊的客户会议", "Spotkanie z klientem Nowakiem", "Reunião com a cliente Silva", "Встреча с клиентом Ивановым", "Reunión con el cliente García", "क्लाइंट मीटिंग शर्मा जी", "與陳志明的客戶會議"),
        start: new Date(now + 25 * 60_000).toISOString(),
        end: new Date(now + 85 * 60_000).toISOString(),
        joinUrl: "https://zoom.us/j/0000000000",
        url: "/",
      },
      after: { title: L("Retro", "Retro", "Rétro", "回顾会", "Retro", "Retro", "Ретро", "Retro", "रेट्रो", "回顧會"), start: new Date(now + 4 * 3_600_000).toISOString() },
    },
    onthisday: {
      title: kindTitle("onthisday", locale),
      date: today,
      items: [
        {
          yearsAgo: 1,
          kind: "journal",
          title: L("Erster Schnee am See", "First snow by the lake", "Première neige au bord du lac", "湖边的初雪", "Pierwszy śnieg nad jeziorem", "Primeira neve junto ao lago", "Первый снег у озера", "Primera nieve junto al lago", "झील के पास पहली बर्फ़", "湖邊的初雪", "Primeira neve à beira do lago"),
          excerpt: L("Morgens um den See gelaufen, alles weiß.", "Ran around the lake in the morning, everything white.", "Couru autour du lac le matin, tout était blanc.", "早上绕湖跑步，一片雪白。", "Rano bieg wokół jeziora, wszystko białe.", "De manhã, corri à volta do lago, tudo branco.", "Утром пробежка вокруг озера, всё белое.", "Por la mañana corrí alrededor del lago, todo blanco.", "सुबह झील के चारों ओर दौड़ा, सब कुछ सफ़ेद था।", "早上繞湖跑步，一片雪白。", "De manhã, corri em volta do lago, tudo branco."),
          url: "/",
        },
        {
          yearsAgo: 2,
          kind: "page",
          title: L("Wochenplan", "Weekly plan", "Plan de la semaine", "周计划", "Plan tygodnia", "Plano semanal", "План на неделю", "Plan semanal", "साप्ताहिक प्लान", "週計畫"),
          excerpt: L("Umzug ins neue Büro vorbereitet.", "Got ready for the move to the new office.", "Déménagement dans le nouveau bureau préparé.", "为搬进新办公室做好了准备。", "Przygotowania do przeprowadzki do nowego biura.", "Preparada a mudança para o novo escritório.", "Подготовка к переезду в новый офис.", "Preparé la mudanza a la nueva oficina.", "नए ऑफ़िस में जाने की तैयारी की।", "為搬進新辦公室做好了準備。", "Preparei a mudança para o novo escritório."),
          url: "/",
        },
        {
          yearsAgo: 5,
          kind: "journal",
          title: L("Der erste Tag mit Flowplan", "My first day with Flowplan", "Premier jour avec Flowplan", "使用 Flowplan 的第一天", "Pierwszy dzień z Flowplanem", "O primeiro dia com o Flowplan", "Первый день с Flowplan", "Mi primer día con Flowplan", "Flowplan के साथ मेरा पहला दिन", "使用 Flowplan 的第一天", "Meu primeiro dia com o Flowplan"),
          excerpt: "",
          url: "/",
        },
      ],
    },
    progress: { title: kindTitle("progress", locale), done: 3, planned: 5, streak: 6, best: 14, url: "/#tasks" },
    reading: {
      title: L("Weiterlesen", "Continue reading", "Reprendre la lecture", "继续阅读", "Czytaj dalej", "Continuar a ler", "Продолжить чтение", "Seguir leyendo", "पढ़ना जारी रखें", "繼續閱讀", "Continuar lendo"),
      items: [
        { id: "1", title: L("Handbuch für neue Kolleginnen", "Handbook for new colleagues", "Guide d’accueil", "新同事手册", "Podręcznik dla nowych współpracowników", "Manual para novos colegas", "Справочник для новых коллег", "Manual para nuevos compañeros", "नए साथियों के लिए हैंडबुक", "新同事手冊"), icon: "", kind: "book", progress: 0.4, lastOpened: now - 3_600_000, url: "/" },
        { id: "2", title: L("Wochenplan", "Weekly plan", "Plan de la semaine", "周计划", "Plan tygodnia", "Plano semanal", "План на неделю", "Plan semanal", "साप्ताहिक प्लान", "週計畫"), icon: "", kind: "document", lastOpened: now - 5 * 3_600_000, url: "/" },
        { id: "3", title: "Roadmap", icon: "", kind: "database", lastOpened: now - 26 * 3_600_000, url: "/" },
      ],
    },
    metric: {
      title: L("Umsatz", "Revenue", "Chiffre d’affaires", "营收", "Przychody", "Receitas", "Выручка", "Ingresos", "रेवेन्यू", "營收", "Receita"),
      label: L("Diesen Monat", "This month", "Ce mois-ci", "本月", "Ten miesiąc", "Este mês", "Этот месяц", "Este mes", "इस महीने", "本月"),
      value: 48200,
      unit: "€",
      formatted: "48.200 €",
      series: [31, 33, 32, 35, 36, 38, 37, 40, 41, 43, 44, 46, 47, 48.2],
      delta: 3.4,
      url: "/",
    },
    deadline: {
      title: L("Angebot an Müller", "Offer to Miller", "Offre à Martin", "给王磊的报价", "Oferta dla Nowaka", "Proposta para a Silva", "Предложение для Иванова", "Oferta para García", "शर्मा जी को ऑफ़र", "給陳志明的報價"),
      due: new Date(now + 2 * 86_400_000 + 3 * 3_600_000).toISOString(),
      done: false,
      overdue: false,
      url: "/",
    },
    study: {
      title: L("Karten fällig", "Cards due", "Cartes à réviser", "待复习卡片", "Fiszki do powtórki", "Cartões para rever", "Карточки к повторению", "Tarjetas para repasar", "देय कार्ड", "待複習卡片", "Cartões para revisar"),
      due: 12,
      new: 5,
      streak: 4,
      decks: [
        { pageId: id, title: L("Spanisch A1", "Spanish A1", "Espagnol A1", "西班牙语 A1", "Hiszpański A1", "Espanhol A1", "Испанский A1", "Inglés A1", "स्पेनिश A1", "西班牙語 A1"), due: 8, new: 3, url: "/" },
        { pageId: id, title: L("Anatomie", "Anatomy", "Anatomie", "解剖学", "Anatomia", "Anatomia", "Анатомия", "Anatomía", "एनाटॉमी", "解剖學"), due: 4, new: 2, url: "/" },
      ],
      more: 0,
      url: "/#study",
    },
  };
  if (kind !== "myday") return { id: kind, kind, ok: true, data: data[kind] };
  // "My day": today's calendar answer (serverRequest), with appointments
  // still to come whenever the picture is drawn.
  const [standup, meeting] = list(data.calendar.items);
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  return {
    id: kind,
    kind: "calendar",
    ok: true,
    data: {
      title: data.calendar.title,
      items: [
        { ...standup, start: at(30), end: at(45) },
        { ...meeting, start: at(180), end: at(240) },
      ],
    },
  };
}

// The further answers of a widget's sample (extraRequests): "Today" its next
// appointment and the mentions, "My day" the tasks and habits.
export function sampleExtras(kind: SuiteKind, locale: Locale, today: string, now = Date.now()): Record<string, WidgetResult> {
  const keys: Partial<Record<SuiteKind, [string, SuiteKind][]>> = {
    calendar: [
      ["event", "event"],
      ["mentions", "mentions"],
    ],
    myday: [
      ["tasks", "tasks"],
      ["journal", "journal"],
    ],
  };
  return Object.fromEntries((keys[kind] ?? []).map(([key, of]) => [key, sampleResult(of, locale, today, now)]));
}

// Settings for the sample content: widgets that need a page first get a
// made-up one, so the pickers show what they look like set up.
export function sampleConfig<K extends SuiteKind>(kind: K): SuiteConfig[K] {
  const id = "00000000-0000-4000-8000-000000000000";
  const extra: Partial<Record<SuiteKind, object>> = {
    counter: { pageId: id },
    forms: { pageId: id },
    metric: { dashboardId: id, widgetId: "sample" },
    deadline: { pageId: id, rowId: id },
  };
  return { ...DEFAULTS[kind], ...(extra[kind] ?? {}) } as SuiteConfig[K];
}
