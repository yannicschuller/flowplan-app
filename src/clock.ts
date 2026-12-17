// The person's time format from their instance (flowplan#1276): GET
// /api/me/clock answers { clock: "auto" | "12" | "24", hours24 } – the
// setting (Settings → Appearance & language → Time format) and the clock
// the instance resolves for them (null: it does not know). The app asks
// every signed-in profile's instance with that profile's device token – at
// the start, after a profile switch and back in the foreground at most every
// few minutes – and keeps the answer per profile (store.ts, LASTING_KEYS
// "clock"): the app's own texts, widgets and Live Activities use it offline
// too (i18n.ts → resolveHours24). It also tells each instance this device's
// clock (PUT /api/me/device-clock { hours24 }, once per start of the app or
// when it changes): on "Automatic" the instance uses it where no device
// asks – pushes, e-mails, chat apps. An instance from before answers 404:
// the app keeps the device's clock, without a word. Pure functions with the
// requests passed in, tested in test/clock.test.ts; native/clock.ts wires
// them to the store.
import type { ClockSetting, PersonClock } from "./i18n";
import { call, type Connection, type Fetch } from "./widgets/api";

// What the app keeps per profile: the person's clock (null: the instance
// does not have the setting) and when it was asked.
export type ClockRecord = { person: PersonClock | null; at: number };

// Asked again back in the foreground after this long.
export const CLOCK_REFRESH_MS = 5 * 60_000;

const SETTINGS: readonly ClockSetting[] = ["auto", "12", "24"];

export function parsePersonClock(value: unknown): PersonClock | null {
  if (!value || typeof value !== "object") return null;
  const { clock, hours24 } = value as Record<string, unknown>;
  if (typeof clock !== "string" || !SETTINGS.includes(clock as ClockSetting)) return null;
  return { clock: clock as ClockSetting, hours24: typeof hours24 === "boolean" ? hours24 : null };
}

export function parseClockRecord(raw: string | null | undefined): ClockRecord | null {
  try {
    const value = JSON.parse(raw || "null") as Record<string, unknown> | null;
    if (!value || typeof value !== "object" || typeof value.at !== "number" || !Number.isFinite(value.at)) return null;
    if (value.person === null) return { person: null, at: value.at };
    const person = parsePersonClock(value.person);
    return person ? { person, at: value.at } : null;
  } catch {
    return null;
  }
}
export const serializeClockRecord = (record: ClockRecord) => JSON.stringify(record);

// The answer of GET /api/me/clock: the person's clock, "unsupported" (an
// instance from before: 404), or nothing usable (offline, signed out, an
// error – the last answer stays).
export type ClockAnswer = { ok: true; person: PersonClock } | { ok: false; unsupported: boolean };
export async function fetchPersonClock(connection: Connection, fetcher: Fetch): Promise<ClockAnswer> {
  const answer = await call<Record<string, unknown>>(connection, "/api/me/clock", {}, fetcher);
  if (answer.ok) {
    const person = parsePersonClock(answer.value);
    return person ? { ok: true, person } : { ok: false, unsupported: false };
  }
  return { ok: false, unsupported: "status" in answer && answer.status === 404 };
}

// PUT /api/me/device-clock; true when the instance took it (204 has no
// body, which call() reports as "no JSON answer" with the status).
export async function reportDeviceClock(connection: Connection, hours24: boolean, fetcher: Fetch): Promise<boolean> {
  const answer = await call(connection, "/api/me/device-clock", { method: "PUT", body: JSON.stringify({ hours24 }) }, fetcher);
  return answer.ok || ("status" in answer && answer.status >= 200 && answer.status < 300);
}

export type ClockDeps = {
  // Every profile with its connection (null: not signed in there).
  profiles: () => { id: string; connection: Connection | null }[];
  record: (id: string) => ClockRecord | null;
  setRecord: (id: string, record: ClockRecord) => void;
  // The device's clock now (null: unknown – nothing is reported).
  device: () => boolean | null;
  now: () => number;
  fetcher: Fetch;
};

// What each instance heard of this device's clock in this run of the app
// (profile and instance → hours24): told once per start, or when it changes.
const reported = new Map<string, boolean>();
export const resetReported = () => reported.clear();

const samePerson = (a: PersonClock | null | undefined, b: PersonClock | null | undefined) =>
  (a?.clock ?? null) === (b?.clock ?? null) && (a?.hours24 ?? null) === (b?.hours24 ?? null);

let running: Promise<string[]> | null = null;

// Asks the instances whose answer is older than CLOCK_REFRESH_MS (force:
// all of them) and reports the device's clock where it has not been told
// yet. Answers the profiles whose person's clock changed. Runs once at a
// time: a call while one runs gets that one's answer.
export function syncClocks(deps: ClockDeps, options: { force?: boolean } = {}): Promise<string[]> {
  if (running) return running;
  running = (async () => {
    const changed: string[] = [];
    const now = deps.now();
    for (const { id, connection } of deps.profiles()) {
      if (!connection) continue;
      const before = deps.record(id);
      let supported = before ? before.person !== null : true;
      if (options.force || !before || now - before.at >= CLOCK_REFRESH_MS) {
        const answer = await fetchPersonClock(connection, deps.fetcher);
        if (answer.ok || answer.unsupported) {
          const person = answer.ok ? answer.person : null;
          supported = person !== null;
          deps.setRecord(id, { person, at: now });
          if (!samePerson(before?.person, person)) changed.push(id);
        }
      }
      const device = deps.device();
      const key = `${id} ${connection.server}`;
      if (supported && device !== null && reported.get(key) !== device && (await reportDeviceClock(connection, device, deps.fetcher))) reported.set(key, device);
    }
    return changed;
  })().finally(() => {
    running = null;
  });
  return running;
}
