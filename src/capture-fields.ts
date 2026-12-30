// "+ Property" and the record template of the capture sheet (flowplan#1936,
// #1937): for a new record of a database the instance says which properties
// the person may set and which templates it has (GET
// /api/mobile/capture/fields, server 0.17.1) and finds a relation's records
// (GET /api/mobile/capture/records). The values go along with capture.note
// and capture.task as `fields`, the template as `templateId`; the instance
// checks them again and names in `skipped` what it did not take. Instances
// from before answer 404: the sheet offers neither, and nothing is sent.
// Pure apart from fetch, so the tests run it with a fake one.
import { call, type ApiResult, type Connection, type Fetch } from "./widgets/api";
import { instanceFetch } from "./custom-headers";
import { intlLocale, locale, type Locale } from "./i18n";
import { decimalSeparator, parseNumberInput } from "./number-input";
import { localDay } from "./summary";

const FIELD_TYPES = ["text", "number", "date", "select", "multiselect", "checkbox", "url", "email", "phone", "person", "relation"] as const;
export type CaptureFieldType = (typeof FIELD_TYPES)[number];
// Something to pick: an option, a person, a record.
export type Named = { id: string; title: string };
export type CaptureField = {
  id: string;
  name: string;
  type: CaptureFieldType;
  options?: string[];
  multiple?: boolean;
  noTime?: boolean;
  unit?: string;
  relation?: { title: string };
};
export type RecordTemplate = { id: string; name: string; default: boolean };
export type CaptureOffer = { fields: CaptureField[]; members: Named[]; templates: RecordTemplate[] };

// As typed or picked: a number as text, a date "YYYY-MM-DD" or the wall time
// "YYYY-MM-DDTHH:MM". `titles`: a relation's chosen records, by id.
export type PropertyValue = string | boolean | string[];
export type CaptureProperty = { field: CaptureField; value: PropertyValue; titles?: Record<string, string> };
// Undefined: the database's default, null: none.
export type TemplateChoice = { id: string; name: string } | null | undefined;
// What the instance takes, by property id.
export type FieldValue = string | number | boolean | string[];
export type FieldValues = Record<string, FieldValue>;

// The instance takes 30 properties per capture (lib/capture-fields.ts there).
export const MAX_PROPERTIES = 30;
export const MAX_TEXT_VALUE = 2000;
export const MAX_NUMBER_TEXT = 40;
const MAX_ID = 200;
const MAX_FIELDS = 500;
const MAX_OPTIONS = 500;
const MAX_MEMBERS = 5000;
const MAX_TEMPLATES = 50;
const MAX_RECORDS = 20;
const MAX_PICKED = 500;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_VALUE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/;
const label = (value: unknown, max = 200) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const isId = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= MAX_ID;
const objects = (value: unknown) => (Array.isArray(value) ? (value as unknown[]).filter((item): item is Record<string, unknown> => !!item && typeof item === "object") : []);

// Each id once, with a name.
function named(value: unknown, key: "name" | "title", max: number): Named[] {
  const seen = new Set<string>();
  const out: Named[] = [];
  for (const item of objects(value)) {
    const title = label(item[key], 300);
    if (!isId(item.id) || !title || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push({ id: item.id, title });
    if (out.length >= max) break;
  }
  return out;
}

function parseField(item: Record<string, unknown>, members: Named[]): CaptureField | null {
  const name = label(item.name);
  // Types this app does not know (a newer instance) are left out.
  if (!isId(item.id) || !name || !(FIELD_TYPES as readonly unknown[]).includes(item.type)) return null;
  const type = item.type as CaptureFieldType;
  const field: CaptureField = { id: item.id, name, type };
  if (type === "select" || type === "multiselect") {
    // An option is sent back as it is: never shortened.
    const options = Array.isArray(item.options) ? [...new Set((item.options as unknown[]).filter((o): o is string => typeof o === "string" && !!o.trim() && o.length <= 500))].slice(0, MAX_OPTIONS) : [];
    return options.length ? { ...field, options } : null;
  }
  if (type === "person") return members.length ? { ...field, multiple: item.multiple === true } : null;
  if (type === "relation") return { ...field, multiple: item.multiple === true, relation: { title: label((item.relation as { title?: unknown } | null | undefined)?.title) } };
  if (type === "date") return item.noTime === true ? { ...field, noTime: true } : field;
  const unit = type === "number" ? label(item.unit, 40) : "";
  return unit ? { ...field, unit } : field;
}

// The instance's answer, checked; null: not one (an instance or proxy that
// does not know the question).
export function parseOffer(value: unknown): CaptureOffer | null {
  const answer = value as Record<string, unknown> | null;
  if (!answer || typeof answer !== "object" || !Array.isArray(answer.fields)) return null;
  const members = named(answer.members, "name", MAX_MEMBERS);
  const seen = new Set<string>();
  const fields = objects(answer.fields)
    .map((item) => parseField(item, members))
    .filter((field): field is CaptureField => !!field && !seen.has(field.id) && !!seen.add(field.id))
    .slice(0, MAX_FIELDS);
  let standard = false;
  const templates: RecordTemplate[] = [];
  for (const item of objects(answer.templates)) {
    const name = label(item.name);
    if (typeof item.id !== "string" || !UUID.test(item.id) || !name || templates.some((each) => each.id === item.id)) continue;
    // One default at most.
    const first: boolean = item.default === true && !standard;
    standard ||= first;
    templates.push({ id: item.id, name, default: first });
    if (templates.length >= MAX_TEMPLATES) break;
  }
  return { fields, members, templates };
}
export const parseRecords = (value: unknown): Named[] => named((value as { records?: unknown } | null)?.records, "title", MAX_RECORDS);

// A capture into a database makes a new record: not one into an existing
// entry or a document. An unknown kind (a widget's target, not loaded yet)
// is asked too: the instance answers without properties for a document.
export const offersProperties = (target: { kind?: string; rowId?: string } | null | undefined) => !!target && !target.rowId && (!target.kind || target.kind === "database");

// Whether the properties are missing only since the instance cannot be
// reached (not one from before 0.17.1, which has none).
const NO_ANSWER = "no properties in the answer";
export const offerUnreachable = (result: ApiResult<unknown>) => !result.ok && "status" in result && [0, 502, 503, 504].includes(result.status) && result.detail !== NO_ANSWER;

const defaultFetch: Fetch = (url, init) => instanceFetch(url, init);
export async function captureOffer(connection: Connection, targetId: string, fetcher: Fetch = defaultFetch): Promise<ApiResult<CaptureOffer>> {
  const result = await call<unknown>(connection, `/api/mobile/capture/fields?target=${encodeURIComponent(targetId)}`, {}, fetcher);
  if (!result.ok) return result;
  const offer = parseOffer(result.value);
  return offer ? { ok: true, value: offer } : { ok: false, status: 0, error: "", detail: NO_ANSWER };
}
// A relation's records by title; without words the most recently changed.
export async function captureRecords(connection: Connection, targetId: string, fieldId: string, query: string, fetcher: Fetch = defaultFetch): Promise<ApiResult<Named[]>> {
  const q = query.trim().slice(0, 200);
  const result = await call<unknown>(connection, `/api/mobile/capture/records?target=${encodeURIComponent(targetId)}&field=${encodeURIComponent(fieldId)}&q=${encodeURIComponent(q)}`, {}, fetcher);
  return result.ok ? { ok: true, value: parseRecords(result.value) } : result;
}

// ---- The values ----

const takesList = (field: CaptureField) => field.type === "multiselect" || field.type === "relation" || (field.type === "person" && field.multiple === true);
export const picksSeveral = (field: CaptureField) => field.type === "multiselect" || ((field.type === "person" || field.type === "relation") && field.multiple === true);
export const pickedOf = (value: PropertyValue) => (Array.isArray(value) ? value : typeof value === "string" && value ? [value] : []);

// A property just added: a checkbox is on, a date today, the rest empty.
export function newProperty(field: CaptureField, today: string): CaptureProperty {
  return { field, value: field.type === "checkbox" ? true : field.type === "date" ? today : takesList(field) ? [] : "" };
}

// Picking an option, a person or a record: one more or less with several,
// else this one instead.
export function pick(property: CaptureProperty, item: Named): CaptureProperty {
  const { field, value } = property;
  const picked = pickedOf(value);
  const next = !picksSeveral(field) ? [item.id] : picked.includes(item.id) ? picked.filter((id) => id !== item.id) : [...picked, item.id].slice(0, MAX_PICKED);
  return {
    ...property,
    value: takesList(field) ? next : (next[0] ?? ""),
    // Its name, for showing it without the instance's answer.
    ...(field.type === "relation" || field.type === "person" ? { titles: { ...property.titles, [item.id]: item.title } } : {}),
  };
}

// A number as the web takes it (number-input.ts); null: not a number.
export const numberOf = (text: string, lang: Locale = locale()): number | null => parseNumberInput(text, decimalSeparator(intlLocale(lang)));
// Something typed that is no number: Save waits instead of leaving it out.
export const numberInvalid = ({ field, value }: CaptureProperty) => field.type === "number" && typeof value === "string" && !!value.trim() && numberOf(value) === null;

function wireValue({ field, value }: CaptureProperty): FieldValue | null {
  if (field.type === "checkbox") return value === true;
  if (takesList(field)) return pickedOf(value).length ? pickedOf(value) : null;
  const text = typeof value === "string" ? value : "";
  if (field.type === "number") return numberOf(text);
  if (field.type === "date") return DATE_VALUE.test(text) ? (field.noTime ? text.slice(0, 10) : text) : null;
  if (field.type === "select" || field.type === "person") return text || null;
  return text.trim().slice(0, MAX_TEXT_VALUE) || null;
}

// What a capture carries: nothing unless something was chosen (instances
// from before are never sent either). The names say later what was not taken.
export type CaptureExtras = { fields?: FieldValues; fieldNames?: string[]; templateId?: string | null; templateName?: string };
export function captureExtras(properties: CaptureProperty[], template: TemplateChoice): CaptureExtras {
  const fields: FieldValues = {};
  const names: string[] = [];
  for (const property of properties.slice(0, MAX_PROPERTIES)) {
    const value = wireValue(property);
    if (value === null) continue;
    fields[property.field.id] = value;
    names.push(property.field.name);
  }
  return {
    ...(names.length ? { fields, fieldNames: names } : {}),
    ...(template === undefined ? {} : template ? { templateId: template.id, templateName: template.name } : { templateId: null }),
  };
}

// As stored with a waiting capture, read carefully; captures of app versions
// from before have none.
export function parseExtras(item: Record<string, unknown>): CaptureExtras {
  const out: CaptureExtras = {};
  if (item.fields && typeof item.fields === "object" && !Array.isArray(item.fields)) {
    const entries = Object.entries(item.fields as Record<string, unknown>).filter((entry): entry is [string, FieldValue] => {
      const [id, value] = entry;
      if (!isId(id)) return false;
      if (Array.isArray(value)) return value.length > 0 && value.length <= MAX_PICKED && value.every((each) => typeof each === "string" && each.length <= 500);
      return typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value)) || (typeof value === "string" && !!value && value.length <= MAX_TEXT_VALUE);
    });
    if (entries.length) {
      out.fields = Object.fromEntries(entries.slice(0, MAX_PROPERTIES));
      const names = parseNames(item.fieldNames);
      if (names.length) out.fieldNames = names;
    }
  }
  if (item.templateId === null) out.templateId = null;
  else if (typeof item.templateId === "string" && UUID.test(item.templateId)) {
    out.templateId = item.templateId;
    const name = label(item.templateName);
    if (name) out.templateName = name;
  }
  return out;
}

const parseNames = (value: unknown) => (Array.isArray(value) ? value.map((name) => label(name)).filter(Boolean).slice(0, MAX_PROPERTIES) : []);
// The properties the instance did not take, from the answer to a save.
export const skippedOf = (value: unknown) => parseNames((value as { skipped?: unknown } | null)?.skipped);

// "Save elsewhere" for a refused capture: properties and template belong to
// their database. In the same one they stay, only a template that may be
// what was not found (404) goes. `dropped`: their names, to say so.
type Place = { id: string; rowId?: string };
export function movedExtras(item: CaptureExtras & { target: Place; failed?: { status: number } }, target: Place): { kept: CaptureExtras; dropped: string[] } {
  const { fields, fieldNames, templateId, templateName } = item;
  const same = item.target.id === target.id && !item.target.rowId && !target.rowId;
  const keepsTemplate = same && (templateId === null || item.failed?.status !== 404);
  return {
    kept: {
      ...(same && fields ? { fields, ...(fieldNames ? { fieldNames } : {}) } : {}),
      ...(keepsTemplate && templateId !== undefined ? { templateId, ...(templateName ? { templateName } : {}) } : {}),
    },
    dropped: [...(keepsTemplate || !templateName ? [] : [templateName]), ...(same || !fields ? [] : (fieldNames ?? []))],
  };
}

// The properties of a kept draft (capture-kept.ts), read carefully.
export function parseProperties(value: unknown): CaptureProperty[] {
  const out: CaptureProperty[] = [];
  for (const item of objects(value)) {
    if (!item.field || typeof item.field !== "object") continue;
    // A person's names come with the instance's answer: any will do here.
    const field = parseField(item.field as Record<string, unknown>, [{ id: "?", title: "?" }]);
    if (!field || out.some((each) => each.field.id === field.id)) continue;
    const raw = item.value;
    let property: PropertyValue;
    if (field.type === "checkbox") property = raw === true;
    else if (takesList(field)) property = Array.isArray(raw) ? (raw as unknown[]).filter((each): each is string => typeof each === "string" && !!each && each.length <= 500).slice(0, MAX_PICKED) : [];
    else if (typeof raw !== "string" || (field.type === "date" && !DATE_VALUE.test(raw))) continue;
    else property = raw.slice(0, MAX_TEXT_VALUE);
    const titles = item.titles && typeof item.titles === "object" ? Object.entries(item.titles as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === "string") : [];
    out.push({ field, value: property, ...(titles.length ? { titles: Object.fromEntries(titles.slice(0, MAX_PICKED)) } : {}) });
    if (out.length >= MAX_PROPERTIES) break;
  }
  return out;
}

// ---- The template ----

export function parseTemplateChoice(value: unknown): TemplateChoice {
  if (value === null) return null;
  const item = value as { id?: unknown; name?: unknown } | undefined;
  return item && typeof item.id === "string" && UUID.test(item.id) ? { id: item.id, name: label(item.name) } : undefined;
}

// The template shown as chosen: the database's default until another is; null: none.
export const shownTemplate = (templates: RecordTemplate[], choice: TemplateChoice): { id: string; name: string } | null => (choice === undefined ? (templates.find((each) => each.default) ?? null) : choice);
// The default again counts as not chosen: the instance uses it by itself.
export function chooseTemplate(templates: RecordTemplate[], id: string | null): TemplateChoice {
  const standard = templates.find((each) => each.default)?.id ?? null;
  if (id === standard) return undefined;
  const chosen = templates.find((each) => each.id === id);
  return chosen ? { id: chosen.id, name: chosen.name } : null;
}

// ---- Dates ----

// A date value for the system's picker, and back: the device's wall time.
// Without a time: noon, which every day has.
export function pickerDate(value: string): Date {
  const [day, time] = value.split("T");
  const [y, m, d] = day.split("-").map(Number);
  const [h, min] = time ? time.split(":").map(Number) : [12, 0];
  return new Date(y, m - 1, d, h, min);
}
export function dateValue(date: Date, timed: boolean): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${localDay(date)}${timed ? `T${two(date.getHours())}:${two(date.getMinutes())}` : ""}`;
}
// "+ Time": the next full hour, on the day chosen; "– Time" takes it away.
export const withTime = (value: string, now = new Date()) => `${value.slice(0, 10)}T${String(Math.min(23, now.getHours() + 1)).padStart(2, "0")}:00`;
export const withoutTime = (value: string) => value.slice(0, 10);
