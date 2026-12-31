// One sheet at a time on iOS (src/sheets.ts). Android stacks its sheets:
// there all that are asked for show, under the lock only the call.
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { followSheets, NO_SHEETS, sheetGone, type AskedSheets, type SheetName } from "../sheets";

const ONE_AT_A_TIME = Platform.OS === "ios";
// A sheet that was never presented reports no end: the next one comes anyway.
const GONE_AFTER_MS = 1500;
// The system's screens answer before they have slid away.
const SLIDES_AWAY_MS = 700;

// The camera, the photo library and the scanner lie over the app's sheets:
// what comes next waits until they are gone.
let over = 0;
const listeners = new Set<() => void>();
const covered = (by: 1 | -1) => {
  over += by;
  for (const listener of [...listeners]) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export async function systemScreen<T>(open: () => Promise<T>): Promise<T> {
  covered(1);
  try {
    return await open();
  } finally {
    setTimeout(() => covered(-1), SLIDES_AWAY_MS);
  }
}

export function useSheets(asked: AskedSheets, locked: boolean) {
  const [state, setState] = useState(NO_SHEETS);
  const held = useSyncExternalStore(subscribe, () => over > 0);
  // Followed while rendering: a sheet opens and closes with what asked for it.
  const now = ONE_AT_A_TIME ? followSheets(state, asked, locked, held) : state;
  if (now !== state) setState(now);
  const gone = useCallback((name: SheetName) => setState((last) => sheetGone(last, name)), []);
  const { leaving } = now;
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => gone(leaving), GONE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [leaving, gone]);
  const shows = (name: SheetName) => (ONE_AT_A_TIME ? now.on === name : !!asked[name] && (name === "call" || !locked));
  return { shows, gone };
}
