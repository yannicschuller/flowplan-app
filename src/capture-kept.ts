// What was typed into the capture sheet and not saved: kept on the device
// when the sheet closes, the app goes to the background or a moment after
// the last keystroke, and there again when the sheet opens next, also after
// the app was killed. Per profile, newest first: a capture that arrives with
// a text or target of its own (Siri, a widget) leaves an older draft alone
// and gets its own. Gone once saved or discarded. "Save to" never offers an
// end-to-end encrypted space (the instance leaves them out), so nothing of
// one is ever in here. Pure; the file is src/native/capture-queue.ts's.
import { parseRememberedTarget, type RememberedTarget } from "./capture-draft";
import { parseProperties, parseTemplateChoice, type CaptureProperty, type TemplateChoice } from "./capture-fields";

export type KeptCapture = {
  id: string;
  title: string;
  text: string;
  asTask: boolean;
  target: RememberedTarget | null;
  // Of the target's database.
  properties: CaptureProperty[];
  template: TemplateChoice;
};

export const MAX_KEPT = 20;
const ID = /^[A-Za-z0-9_-]{8,128}$/;
const str = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");

// The target alone is no draft: the sheet remembers it anyway.
export const keptEmpty = (item: Pick<KeptCapture, "title" | "text" | "properties" | "template">) => !item.title.trim() && !item.text.trim() && !item.properties.length && item.template === undefined;

// The draft at its place, a new one first; an empty one goes.
export function withKept(items: KeptCapture[], item: KeptCapture): KeptCapture[] {
  if (keptEmpty(item)) return withoutKept(items, item.id);
  return items.some((each) => each.id === item.id) ? items.map((each) => (each.id === item.id ? item : each)) : [item, ...items].slice(0, MAX_KEPT);
}
export const withoutKept = (items: KeptCapture[], id: string) => items.filter((each) => each.id !== id);

export function parseKept(raw: string | null | undefined): KeptCapture[] {
  try {
    const value = JSON.parse(raw || "[]") as unknown;
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const out: KeptCapture[] = [];
    for (const each of value as unknown[]) {
      if (!each || typeof each !== "object") continue;
      const item = each as Record<string, unknown>;
      if (typeof item.id !== "string" || !ID.test(item.id) || seen.has(item.id)) continue;
      const target = parseRememberedTarget(JSON.stringify(item.target ?? null));
      const kept: KeptCapture = {
        id: item.id,
        title: str(item.title, 10_000),
        text: str(item.text, 100_000),
        asTask: item.asTask === true,
        target,
        properties: target ? parseProperties(item.properties) : [],
        template: target ? parseTemplateChoice(item.template) : undefined,
      };
      if (keptEmpty(kept)) continue;
      seen.add(kept.id);
      out.push(kept);
    }
    return out.slice(0, MAX_KEPT);
  } catch {
    return [];
  }
}
export const serializeKept = (items: KeptCapture[]) => (items.length ? JSON.stringify(items) : null);
