// A number as typed, by the same rules as Flowplan on the web
// (lib/number-input.ts and parseNumber of lib/table-database.ts there), so
// that the capture sheet takes what a number property takes in the browser:
// "1234,5", "1.234,5" and "1,234.5" in every language; one separator before
// exactly three digits ("1.234") is read by the app's language. null: not a
// number. Pure; without \p{Sc} and formatToParts, which not every Hermes has.
export type Decimal = "." | ",";

// Unicode's currency signs (general category Sc).
const CURRENCY = "[$\\u00a2-\\u00a5\\u058f\\u060b\\u07fe\\u07ff\\u09f2\\u09f3\\u09fb\\u0af1\\u0bf9\\u0e3f\\u17db\\u20a0-\\u20cf\\ua838\\ufdfc\\ufe69\\uff04\\uffe0\\uffe1\\uffe5\\uffe6]";
const SIGNS = new RegExp(`^([-\\u2212]?)\\s*${CURRENCY}\\s*|\\s*${CURRENCY}$`, "g");
const AMBIGUOUS = /^(-?\d{1,3})([.,])(\d{3})$/;
const EXPONENT = /^-?(?:\d+(?:\.\d*)?|\.\d+)e[+-]?\d+$/i;

// The language's decimal separator.
export function decimalSeparator(tag: string): Decimal {
  try {
    return new Intl.NumberFormat(tag).format(1.5).includes(",") ? "," : ".";
  } catch {
    return ".";
  }
}

function parseNumber(raw: string): number | null {
  // Narrow and non-breaking spaces group thousands too; plain ones do not.
  const value = raw.trim().replace(/[\u00a0\u202f]/g, "").replace(/^\u2212/, "-");
  if (!/^-?(?:\d+(?:[.,]\d+)*|[.,]\d+)$/.test(value)) return null;
  const dots = value.split(".").length - 1,
    commas = value.split(",").length - 1;
  let normal: string;
  if (dots && commas) {
    // Both: the last one is the decimal one, the other groups thousands.
    const decimal = value.lastIndexOf(".") > value.lastIndexOf(",") ? "." : ",";
    if ((decimal === "." ? dots : commas) !== 1) return null;
    if (!/^-?\d{1,3}(?:[.,]\d{3})*[.,]\d+$/.test(value)) return null;
    normal = value.split(decimal === "." ? "," : ".").join("").replace(",", ".");
  } else if (dots > 1 || commas > 1) {
    if (!/^-?\d{1,3}(?:[.,]\d{3})+$/.test(value)) return null;
    normal = value.replace(/[.,]/g, "");
  } else normal = value.replace(",", ".");
  const number = Number(normal);
  return Number.isFinite(number) ? number : null;
}

export function parseNumberInput(raw: string, decimal: Decimal): number | null {
  const value = raw.trim().replace(SIGNS, "$1").replace(/^\u2212/, "-");
  const ambiguous = AMBIGUOUS.exec(value);
  if (ambiguous && ambiguous[2] !== decimal) return Number(ambiguous[1] + ambiguous[3]);
  const number = parseNumber(value);
  if (number !== null) return number;
  if (!EXPONENT.test(value)) return null;
  const written = Number(value);
  return Number.isFinite(written) ? written : null;
}
