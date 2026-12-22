// What goes to the native recogniser and what comes back from it – pure, so
// the tests run it without React Native (index.ts is the native wrapper).
//
// Coordinates are points of the page's ink canvas, origin top left.

export type InkPoint = [number, number];
export type InkStroke = { points: InkPoint[] };
export type InkRequest = { id: string; width: number; height: number; strokes: InkStroke[] };
// box: [x, y, width, height] in the request's points.
export type InkLine = { text: string; box: [number, number, number, number] };
export type InkResult = { text: string; lines: InkLine[] };

// For ios/FlowplanInkModule.swift (FPInkRequest.parse): one JSON string
// instead of hundreds of thousands of bridged numbers; each stroke flat as
// [x0, y0, x1, y1, …].
export function inkPayload(request: InkRequest) {
  return JSON.stringify({
    id: request.id,
    width: request.width,
    height: request.height,
    strokes: request.strokes.map((stroke) => stroke.points.flat()),
  });
}

const round = (value: number) => Math.round(value * 10) / 10;

// The native answer ({ lines: [{ text, box }] }, Vision's order), checked,
// in reading order: rows top to bottom – lines whose middle lies within the
// first line of a row belong to it – and left to right within a row.
export function inkResult(raw: unknown): InkResult {
  const list = raw && typeof raw === "object" && Array.isArray((raw as { lines?: unknown }).lines) ? (raw as { lines: unknown[] }).lines : [];
  const lines: InkLine[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const { text, box } = entry as { text?: unknown; box?: unknown };
    if (typeof text !== "string" || !text.trim() || !Array.isArray(box) || box.length !== 4) continue;
    if (!box.every((value) => typeof value === "number" && Number.isFinite(value))) continue;
    const [x, y, w, h] = box as number[];
    lines.push({ text: text.trim(), box: [round(x), round(y), round(Math.max(0, w)), round(Math.max(0, h))] });
  }
  const ordered = orderLines(lines);
  return { text: ordered.map((line) => line.text).join("\n"), lines: ordered };
}

export function orderLines(lines: InkLine[]): InkLine[] {
  const sorted = [...lines].sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);
  const rows: { top: number; bottom: number; lines: InkLine[] }[] = [];
  for (const line of sorted) {
    const middle = line.box[1] + line.box[3] / 2;
    const row = rows[rows.length - 1];
    if (row && middle >= row.top && middle <= row.bottom) row.lines.push(line);
    else rows.push({ top: line.box[1], bottom: line.box[1] + line.box[3], lines: [line] });
  }
  return rows.flatMap((row) => row.lines.sort((a, b) => a.box[0] - b.box[0]));
}

// ---- Android (ML Kit Digital Ink Recognition) ----
//
// ML Kit reads one line of ink at a time and gives no boxes, so the strokes
// are grouped into lines here and each line is read on its own
// (android/…/FlowplanInkModule.kt). A line's box is its strokes' bounds.

type Bounds = { left: number; top: number; right: number; bottom: number };
const bounds = (points: InkPoint[]): Bounds => {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const [x, y] of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return { left, top, right, bottom };
};
const height = (b: Bounds) => b.bottom - b.top;
const union = (a: Bounds, b: Bounds): Bounds => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) });
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
};

export type InkLineGroup = { box: [number, number, number, number]; strokes: InkStroke[] };

// The strokes as lines of handwriting: a stroke joins the row it overlaps
// most vertically (at least 40 % of the lower of the two heights, so an "l"
// or a "g" stays in its row), else starts a row; marks much lower than the
// row height (the dot of an i, an accent, a dash) join the nearest row
// within one row height; a row splits where the gap between strokes is
// wider than three typical stroke heights (two columns of notes). The strokes keep
// the order they were written in – the recogniser reads them as written.
export function inkLineGroups(request: InkRequest): InkLineGroup[] {
  const strokes = request.strokes.map((stroke, index) => ({ stroke, index, box: bounds(stroke.points) })).filter((s) => s.stroke.points.length && Number.isFinite(s.box.left));
  if (!strokes.length) return [];
  const typical = Math.max(1, median(strokes.map((s) => height(s.box))));
  const small = strokes.filter((s) => height(s.box) < typical * 0.35);
  const large = strokes.filter((s) => height(s.box) >= typical * 0.35);
  type Row = { box: Bounds; members: typeof strokes };
  const rows: Row[] = [];
  for (const s of [...large].sort((a, b) => a.box.top - b.box.top || a.box.left - b.box.left)) {
    let best: Row | null = null;
    let bestOverlap = 0;
    for (const row of rows) {
      const overlap = Math.min(row.box.bottom, s.box.bottom) - Math.max(row.box.top, s.box.top);
      const needed = 0.4 * Math.max(1, Math.min(height(row.box), height(s.box)));
      if (overlap >= needed && overlap > bestOverlap) {
        best = row;
        bestOverlap = overlap;
      }
    }
    if (best) {
      best.members.push(s);
      best.box = union(best.box, s.box);
    } else rows.push({ box: s.box, members: [s] });
  }
  for (const s of small) {
    const middle = (s.box.top + s.box.bottom) / 2;
    let best: Row | null = null;
    let bestDistance = Infinity;
    for (const row of rows) {
      const distance = middle < row.box.top ? row.box.top - middle : middle > row.box.bottom ? middle - row.box.bottom : 0;
      if (distance <= Math.max(typical, height(row.box)) && distance < bestDistance) {
        best = row;
        bestDistance = distance;
      }
    }
    if (best) {
      best.members.push(s);
      best.box = union(best.box, s.box);
    } else rows.push({ box: s.box, members: [s] });
  }
  const lines: InkLineGroup[] = [];
  for (const row of rows) {
    const gap = 3 * typical;
    const byX = [...row.members].sort((a, b) => a.box.left - b.box.left);
    let part: typeof strokes = [];
    let right = -Infinity;
    const flush = () => {
      if (!part.length) return;
      const box = part.map((s) => s.box).reduce(union);
      const ordered = [...part].sort((a, b) => a.index - b.index).map((s) => s.stroke);
      lines.push({ box: [round(box.left), round(box.top), round(box.right - box.left), round(box.bottom - box.top)], strokes: ordered });
      part = [];
    };
    for (const s of byX) {
      if (part.length && s.box.left - right > gap) flush();
      part.push(s);
      right = Math.max(right, s.box.right);
    }
    flush();
  }
  return lines;
}

// For android/…/FlowplanInkModule.kt: the lines to read, each with its box
// and its strokes flat as [x0, y0, x1, y1, …], and the languages to read
// them in (the phone's, BCP 47; the module takes the first ML Kit has a
// model for, else English). The answer is the same { lines: [{ text, box }] }
// as from iOS.
export function androidInkPayload(request: InkRequest, languages: string[]) {
  return JSON.stringify({
    id: request.id,
    width: request.width,
    height: request.height,
    languages: [...new Set(languages.filter((l) => typeof l === "string" && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/.test(l)))].slice(0, 10),
    lines: inkLineGroups(request).map((line) => ({ box: line.box, strokes: line.strokes.map((stroke) => stroke.points.flat()) })),
  });
}
