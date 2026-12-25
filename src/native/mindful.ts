// Focus sessions as mindful minutes (flowplan#1471): the person's switch
// (Settings → Widgets & watch, off by default), what the app has seen of
// the focus (mindful.ts decides when a session is over) and the write to
// Health Connect on Android – write only. iOS (Apple Health) is not here
// yet: mindfulSupported() is false there.
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { healthAvailability, healthPermitted, requestHealthPermission, writeMindfulSession, type HealthAvailability } from "../../modules/flowplan-health/src";
import { observeFocus, parseSeen, remember } from "../mindful";
import { t } from "../i18n";
import { store } from "../store";

const ON_KEY = "flowplan.mindful";
const SEEN_KEY = "flowplan.mindful.focus";
const WRITTEN_KEY = "flowplan.mindful.written";

const read = (key: string) => {
  try {
    return SecureStore.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string | null) => {
  try {
    if (value === null) void SecureStore.deleteItemAsync(key).catch(() => {});
    else SecureStore.setItem(key, value);
  } catch {}
};

export const mindfulSupported = () => Platform.OS === "android";
export const mindfulOn = () => mindfulSupported() && read(ON_KEY) === "on";
export const mindfulAvailability = (): HealthAvailability => (mindfulSupported() ? healthAvailability() : "unavailable");

// Switching on asks Health Connect for the write permission (its own
// screen); answers whether it is on now. Switching off forgets what was seen.
export async function setMindful(on: boolean): Promise<boolean> {
  if (!on || !mindfulSupported()) {
    write(ON_KEY, null);
    write(SEEN_KEY, null);
    return false;
  }
  if (healthAvailability() !== "available") return false;
  const granted = (await healthPermitted()) || (await requestHealthPermission());
  if (!granted) return false;
  write(ON_KEY, "on");
  // Only sessions from now on.
  write(SEEN_KEY, null);
  return true;
}

// One look at the focus (activities.ts after each answer of the instance;
// `stoppedAt` when the app ended it itself). Writes what is over.
let queue: Promise<void> = Promise.resolve();
export function noteFocus(data: Record<string, unknown> | null | undefined, stoppedAt?: number) {
  if (!mindfulOn()) return;
  queue = queue.then(() => note(data, stoppedAt)).catch(() => {});
}

async function note(data: Record<string, unknown> | null | undefined, stoppedAt?: number) {
  const profile = store.profiles().active ?? null;
  const result = observeFocus(parseSeen(read(SEEN_KEY)), profile, data, Date.now(), stoppedAt);
  write(SEEN_KEY, result.seen ? JSON.stringify(result.seen) : null);
  if (!result.sessions.length) return;
  let written: string[] = [];
  try {
    written = JSON.parse(read(WRITTEN_KEY) || "[]") as string[];
    if (!Array.isArray(written)) written = [];
  } catch {}
  for (const session of result.sessions) {
    if (written.includes(session.id)) continue;
    // Nothing of the task: start, end and the app's word for it.
    if (await writeMindfulSession({ ...session, title: t("focus") })) written = remember(written, session.id);
  }
  write(WRITTEN_KEY, JSON.stringify(written));
}
