// The shorthand of the capture sheet's title (flowplan#1042): "Call Anna
// tomorrow 3pm every Friday !1h" shows 📅, 🔁 and 🔔 chips under the title,
// as "Add task …" in Flowplan's My tasks does. The instance reads the text
// (POST /api/mobile/capture/parse, lib/task-draft-due.ts captureDraft in
// Flowplan) – the same parser the save runs again with `parse`
// (capture.note / capture.task), so what the chips say is what is saved,
// also when the capture arrives later. Instances from before #1042 answer
// 404: no chips, and they save the title as typed. With the sheet's target
// (flowplan#1034) the instance also reads quick capture's #tag, @person,
// !priority and >record as that target takes them (🏷️, 👤, ❗, 🔗 chips);
// instances before that ignore the target and send the three alone. The words of the chips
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
  chips: DraftChip[];
};
// The target's chips carry what goes in: `label` the option, the person's
// name or the record's title, `field` the property's name.
export type TargetChipKind = "tag" | "person" | "priority" | "relation";
export type DraftChip = { kind: "date" | "repeat" | "reminder"; raw: string } | { kind: TargetChipKind; raw: string; label: string; field?: string };
const TARGET_KINDS: string[] = ["tag", "person", "priority", "relation"];
const UUID_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    // Kinds this app does not know (a newer instance) are left out.
    chips: Array.isArray(v.chips)
      ? (v.chips as Record<string, unknown>[])
          .filter((c) => c && typeof c.raw === "string" && (["date", "repeat", "reminder"].includes(c.kind as string) || (TARGET_KINDS.includes(c.kind as string) && typeof c.label === "string" && c.label.trim() !== "")))
          .slice(0, 30)
          .map((c): DraftChip =>
            TARGET_KINDS.includes(c.kind as string)
              ? {
                  kind: c.kind as TargetChipKind,
                  raw: (c.raw as string).slice(0, 100),
                  label: (c.label as string).trim().slice(0, 120),
                  ...(typeof c.field === "string" && c.field.trim() ? { field: c.field.trim().slice(0, 100) } : {}),
                }
              : { kind: c.kind as "date" | "repeat" | "reminder", raw: (c.raw as string).slice(0, 100) },
          )
      : [],
  };
}

type Fetch = Parameters<typeof call>[3];
// The IANA time zone of the device, or undefined where Intl does not say.
export function deviceZone(): string | undefined {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === "string" && zone && zone.length <= 100 ? zone : undefined;
  } catch {
    return undefined;
  }
}
const defaultFetch: Fetch = (url, init) => instanceFetch(url, init);

// What the instance reads in the title; nothing is saved.
// `targetId`: where the sheet saves (flowplan#1034) – its #tag, @person,
// !priority and >record chips. `rowId`: an existing entry of that database
// (flowplan#1930), read like a document.
export async function captureParse(connection: Connection, text: string, today: string, fetcher: Fetch = defaultFetch, targetId?: string | null, rowId?: string | null): Promise<ApiResult<CaptureDraft>> {
  const target = targetId && UUID_ID.test(targetId) ? { targetId, ...(rowId && UUID_ID.test(rowId) ? { rowId } : {}) } : {};
  // The device's time zone: "in 30 min" counts from now there (flowplan#1266);
  // older instances ignore it.
  const zone = deviceZone();
  const result = await call<unknown>(
    connection,
    "/api/mobile/capture/parse",
    { method: "POST", body: JSON.stringify({ text: text.slice(0, MAX_PARSE_TEXT), today, locale: connection.lang, ...(zone ? { zone } : {}), ...target }) },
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

// `spoken`: the words for screen readers where the label is an emoji and a value.
export type Chip = { kind: DraftChip["kind"]; label: string; spoken?: string };
const TARGET_CHIPS: Record<TargetChipKind, { icon: string; words: "captureChipTag" | "captureChipPerson" | "captureChipPriority" | "captureChipRelation" }> = {
  tag: { icon: "🏷️", words: "captureChipTag" },
  person: { icon: "👤", words: "captureChipPerson" },
  priority: { icon: "❗", words: "captureChipPriority" },
  relation: { icon: "🔗", words: "captureChipRelation" },
};

// The chips in the order of My tasks: 📅, 🔁, 🔔 – then what goes into the
// target (flowplan#1034) as typed: 🏷️ tag, 👤 person, ❗ priority, 🔗 record.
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
  for (const chip of draft.chips) {
    if (!(chip.kind in TARGET_CHIPS) || !("label" in chip)) continue;
    const { icon, words } = TARGET_CHIPS[chip.kind as TargetChipKind];
    // A record of one of several relations: which one (">Projekt: …").
    const value = chip.kind === "relation" && chip.field ? `${chip.field}: ${chip.label}` : chip.label;
    chips.push({ kind: chip.kind, label: `${icon} ${value}`, spoken: t(words, { value }, lang) });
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

// ---- "As a task" (flowplan#1120) ----

// As the desktop app's quick capture: a switch "As a task" instead of "Due
// today" – on for the task sheet, off for the note sheet, and switching it
// changes what is saved (capture.task / capture.note). The date comes from
// the title's shorthand only ("today", "Friday 3pm", "!30m"), read by the
// instance. An instance from before flowplan#1042 has no parser (POST
// /api/mobile/capture/parse answers 404): there the task sheet keeps "Due
// today" and the note sheet stays a note.
export const parserMissing = (result: ApiResult<unknown>) => !result.ok && "status" in result && result.status === 404;
export function captureKind(mode: "note" | "task", asTask: boolean, parses: boolean): "note" | "task" {
  if (!parses) return mode;
  return asTask ? "task" : "note";
}

// ---- The last target ----

// Where the sheet saved last (per profile, src/store.ts): it opens there
// again – also offline, before the instance answers. An existing entry
// (flowplan#1930) is kind "entry": `id` its database, `rowId` the entry.
export type RememberedTarget = { id: string; name: string; kind: string; rowId?: string };
export const ENTRY_KIND = "entry";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The entry of a stored target: none for a page or database. Null: an entry
// without a proper rowId – never read as its database, where a capture
// would become a new record.
export function storedRow(value: { kind?: unknown; rowId?: unknown }): { rowId?: string } | null {
  if (value.kind !== ENTRY_KIND) return {};
  return typeof value.rowId === "string" && UUID.test(value.rowId) ? { rowId: value.rowId.toLowerCase() } : null;
}
export function parseRememberedTarget(raw: string | null | undefined): RememberedTarget | null {
  try {
    const value = JSON.parse(raw || "null") as Record<string, unknown> | null;
    if (!value || typeof value.id !== "string" || !UUID.test(value.id)) return null;
    const row = storedRow(value);
    if (!row) return null;
    return { id: value.id.toLowerCase(), name: typeof value.name === "string" ? value.name.slice(0, 200) : "", kind: typeof value.kind === "string" ? value.kind.slice(0, 20) : "", ...row };
  } catch {
    return null;
  }
}
export const serializeTarget = (target: RememberedTarget) => JSON.stringify({ id: target.id, name: target.name.slice(0, 200), kind: target.kind.slice(0, 20), ...storedRow(target) });

// The same place: an entry and its database share the id.
type Place = { id: string; rowId?: string };
export const sameTarget = (a: Place | null | undefined, b: Place | null | undefined) => !!a && !!b && a.id === b.id && (a.rowId ?? "") === (b.rowId ?? "");

// The sheet's target once the instance's list is there: what the person
// chose meanwhile stays; the remembered one gets its current name and kind
// – or, gone since, the first choice. The list has no entries, so a
// remembered entry stays as it is (gone, the instance refuses it on Save).
export function settledTarget<T extends { id: string; name: string; kind?: string; rowId?: string }>(chosen: T | null, remembered: RememberedTarget, loaded: { id: string; name: string; kind: string }[]): T | { id: string; name: string; kind: string } | null {
  if (chosen && (chosen.rowId || !sameTarget(chosen, remembered))) return chosen;
  const next = loaded.find((choice) => choice.id === remembered.id) ?? loaded[0];
  return next ? { id: next.id, name: next.name, kind: next.kind } : null;
}

// Whether the shorthand applies to this capture: a task anywhere, a note
// into a database (a note into a document becomes a sub page as typed, one
// into an entry goes to the end of its text).
export const shorthandApplies = (mode: "note" | "task", kind: string | undefined) => mode === "task" || (kind !== "document" && kind !== ENTRY_KIND);
