// The shorthand of the capture sheet's title (flowplan#1042): "Call Anna
// tomorrow 3pm every Friday !1h" shows 📅, 🔁 and 🔔 chips under the title,
// as "Add task …" in Flowplan's My tasks does. The instance reads the text
// (POST /api/mobile/capture/parse, lib/task-draft-due.ts captureDraft in
// Flowplan) – the same parser the save runs again with `parse`
// (capture.note / capture.task), so what the chips say is what is saved,
// also when the capture arrives later. Instances from before #1042 answer
// 404: no chips, and they save the title as typed. The words of the chips
// are the app's own (seven languages); the instance sends values. Pure
// apart from fetch, so the tests run it with a fake one.
import { call, type ApiResult, type Connection } from "./widgets/api";
import { clockTime, intlLocale, t, type Locale } from "./i18n";
import { dueLabel } from "./summary";
import { instanceFetch } from "./custom-headers";

// The pause after the last keystroke before the instance is asked.
export const PARSE_DELAY = 400;
export const MAX_PARSE_TEXT = 300;

export type RepeatRule = { rule: string; freq: "daily" | "weekly" | "monthly" | "yearly"; interval: number; weekdays?: number[]; day?: number; done?: boolean };
export type CaptureDraft = {
  title: string;
  due: { date: string; time: string | null; fromRepeat: boolean } | null;
  repeat: RepeatRule | null;
  // Local wall time "YYYY-MM-DDTHH:MM", minutes before the due time.
  reminder: { at: string; offset: number } | null;
  chips: { kind: "date" | "repeat" | "reminder"; raw: string }[];
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const WALL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;
const FREQS = ["daily", "weekly", "monthly", "yearly"];

// The instance's answer, checked: anything off reads as no shorthand.
export function parseDraft(value: unknown): CaptureDraft | null {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || typeof v.title !== "string") return null;
  const due = v.due as Record<string, unknown> | null;
  const repeat = v.repeat as Record<string, unknown> | null;
  const reminder = v.reminder as Record<string, unknown> | null;
  const int = (n: unknown, min: number, max: number) => typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
  return {
    title: v.title.slice(0, MAX_PARSE_TEXT),
    due:
      due && typeof due.date === "string" && DAY.test(due.date)
        ? { date: due.date, time: typeof due.time === "string" && TIME.test(due.time) ? due.time : null, fromRepeat: due.fromRepeat === true }
        : null,
    repeat:
      repeat && typeof repeat.rule === "string" && FREQS.includes(repeat.freq as string) && int(repeat.interval, 1, 99)
        ? {
            rule: repeat.rule.slice(0, 60),
            freq: repeat.freq as RepeatRule["freq"],
            interval: repeat.interval as number,
            ...(Array.isArray(repeat.weekdays) && repeat.weekdays.every((d) => int(d, 1, 7)) ? { weekdays: repeat.weekdays as number[] } : {}),
            ...(int(repeat.day, 1, 31) ? { day: repeat.day as number } : {}),
            ...(repeat.done === true ? { done: true } : {}),
          }
        : null,
    reminder: reminder && typeof reminder.at === "string" && WALL.test(reminder.at) && int(reminder.offset, 0, 7 * 1440) ? { at: reminder.at, offset: reminder.offset as number } : null,
    chips: Array.isArray(v.chips)
      ? (v.chips as Record<string, unknown>[])
          .filter((c) => c && ["date", "repeat", "reminder"].includes(c.kind as string) && typeof c.raw === "string")
          .map((c) => ({ kind: c.kind as "date" | "repeat" | "reminder", raw: (c.raw as string).slice(0, 100) }))
      : [],
  };
}

type Fetch = Parameters<typeof call>[3];
const defaultFetch: Fetch = (url, init) => instanceFetch(url, init);

// What the instance reads in the title; nothing is saved.
export async function captureParse(connection: Connection, text: string, today: string, fetcher: Fetch = defaultFetch): Promise<ApiResult<CaptureDraft>> {
  const result = await call<unknown>(
    connection,
    "/api/mobile/capture/parse",
    { method: "POST", body: JSON.stringify({ text: text.slice(0, MAX_PARSE_TEXT), today, locale: connection.lang }) },
    fetcher,
  );
  if (!result.ok) return result;
  const draft = parseDraft(result.value);
  return draft ? { ok: true, value: draft } : { ok: false, status: 0, error: "", detail: "no draft in the answer" };
}

// The languages the instance's parser reads (German, English, French);
// the others send none – the parser still reads those three.
export const parserLocale = (lang: string) => (lang === "de" || lang === "en" || lang === "fr" ? lang : undefined);

// ---- The chips ----

const localDate = (day: string, time: string) => {
  const [y, m, d] = day.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  return new Date(y, m - 1, d, h, mi);
};
const weekdayName = (day: number, lang: Locale) =>
  // 1 January 2024 was a Monday.
  new Intl.DateTimeFormat(intlLocale(lang), { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, day)));

// "Every Mon, Fri", "Every weekday", "Monthly on the last day · after completion".
export function repeatLabel(rule: RepeatRule, lang: Locale) {
  const n = rule.interval;
  const days = (rule.weekdays || []).map((d) => weekdayName(d, lang)).join(", ");
  let text: string;
  if (rule.freq === "daily") text = n === 1 ? t("repeatDaily", {}, lang) : t("repeatDays", { n }, lang);
  else if (rule.freq === "weekly") {
    if (n === 1 && rule.weekdays?.join() === "1,2,3,4,5") text = t("repeatWorkdays", {}, lang);
    else if (n === 1) text = days ? t("repeatEvery", { days }, lang) : t("repeatWeekly", {}, lang);
    else text = days ? `${t("repeatWeeks", { n }, lang)}: ${days}` : t("repeatWeeks", { n }, lang);
  } else if (rule.freq === "monthly") {
    text = n === 1 ? t("repeatMonthly", {}, lang) : t("repeatMonths", { n }, lang);
    if (rule.day === 31) text = t("repeatLastDay", { rule: text }, lang);
    else if (rule.day) text = t("repeatOnDay", { rule: text, day: rule.day }, lang);
  } else text = n === 1 ? t("repeatYearly", {}, lang) : t("repeatYears", { n }, lang);
  return rule.done ? t("repeatAfterDone", { rule: text }, lang) : text;
}

export type Chip = { kind: "date" | "repeat" | "reminder"; label: string };

// The chips in the order of My tasks: 📅, 🔁, 🔔.
export function draftChips(draft: CaptureDraft | null, today: string, lang: Locale): Chip[] {
  if (!draft) return [];
  const chips: Chip[] = [];
  if (draft.due) {
    const day = dueLabel(draft.due.date, today, lang);
    chips.push({ kind: "date", label: `📅 ${draft.due.time ? `${day} ${clockTime(localDate(draft.due.date, draft.due.time), lang)}` : day}` });
  }
  if (draft.repeat) chips.push({ kind: "repeat", label: `🔁 ${repeatLabel(draft.repeat, lang)}` });
  if (draft.reminder) {
    const [day, time] = draft.reminder.at.split("T");
    const at = clockTime(localDate(day, time), lang);
    chips.push({ kind: "reminder", label: `🔔 ${day === today ? at : `${dueLabel(day, today, lang)} ${at}`}` });
  }
  return chips;
}

// ---- "Due today" ----

// The switch stays the quick way to today; a date in the text turns it off
// (the text's date is what counts), and once the text names none again it
// comes back as it was – unless the person set it in between (`auto`
// false). Called when the text starts or stops naming a date.
export type DueSwitch = { on: boolean; auto: boolean };
export function dueSwitch(state: DueSwitch, named: boolean, initial: boolean): DueSwitch {
  if (named && state.on) return { on: false, auto: true };
  if (!named && state.auto) return { on: initial, auto: false };
  return state;
}

// ---- The last target ----

// Where the sheet saved last (per profile, src/store.ts): it opens there
// again – also offline, before the instance answers.
export type RememberedTarget = { id: string; name: string; kind: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parseRememberedTarget(raw: string | null | undefined): RememberedTarget | null {
  try {
    const value = JSON.parse(raw || "null") as Record<string, unknown> | null;
    if (!value || typeof value.id !== "string" || !UUID.test(value.id)) return null;
    return { id: value.id.toLowerCase(), name: typeof value.name === "string" ? value.name.slice(0, 200) : "", kind: typeof value.kind === "string" ? value.kind.slice(0, 20) : "" };
  } catch {
    return null;
  }
}
export const serializeTarget = (target: RememberedTarget) => JSON.stringify({ id: target.id, name: target.name.slice(0, 200), kind: target.kind.slice(0, 20) });

// Whether the shorthand applies to this capture: a task anywhere, a note
// into a database (a note into a document becomes a sub page as typed).
export const shorthandApplies = (mode: "note" | "task", kind: string | undefined) => mode === "task" || kind !== "document";
