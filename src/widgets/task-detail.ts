// The second line of a task in the task widgets (flowplan#1033): what the
// task belongs to – "Projects › Website relaunch", from the instance's
// `context` – and up to two of its tags as "#tag", instead of only the
// page or database. Instances from before it (or the widget's "Show tags
// and relations" switched off) send neither: the line stays the page.
// iOS draws the same line (FPTaskDetail in plugins/widget-suite/ios).

// About what one line of a medium widget holds; the platform cuts the rest.
export const DETAIL_CHARS = 40;
export const DETAIL_TAGS = 2;
const TAG_CHARS = 16;
// The record's title is never cut shorter than this to make room for tags.
const MIN_BASE = 12;

type Input = { page?: unknown; context?: unknown; tags?: unknown };

const text = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");
// By characters as people see them (an emoji is one).
const length = (value: string) => Array.from(value).length;
export function clipText(value: string, max: number) {
  const chars = Array.from(value);
  return chars.length > max ? `${chars.slice(0, Math.max(1, max - 1)).join("").trimEnd()}…` : value;
}

export function taskDetail(input: Input, max = DETAIL_CHARS): string {
  const page = text(input.page);
  const context = input.context && typeof input.context === "object" ? (input.context as Record<string, unknown>) : {};
  const title = text(context.title);
  const database = text(context.database);
  const tags = (Array.isArray(input.tags) ? input.tags : [])
    .map(text)
    .map((tag) => tag.replace(/^#+/, ""))
    .filter(Boolean)
    .slice(0, DETAIL_TAGS)
    .map((tag) => `#${clipText(tag, TAG_CHARS)}`);
  const join = (base: string, shown: string[]) => [base, shown.join(" ")].filter(Boolean).join(" · ");

  // The record with its database, else the page.
  const bases = title ? [database ? `${database} › ${title}` : title, title] : [page];
  for (const base of bases) {
    const line = join(base, tags);
    if (length(line) <= max) return line;
  }
  // Too long: the record's title (or the page) gets shorter so the tags stay,
  // then only one tag, then the title alone.
  const base = bases[bases.length - 1];
  for (const shown of [tags, tags.slice(0, 1)]) {
    if (!shown.length) continue;
    const tagText = shown.join(" ");
    if (!base) return clipText(tagText, max);
    const room = max - length(tagText) - 3;
    if (room >= MIN_BASE) return join(clipText(base, room), shown);
  }
  return clipText(base || tags.join(" "), max);
}
