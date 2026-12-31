// One sheet at a time on iOS (src/sheets.ts). Android stacks its sheets:
// there all that are asked for show, under the lock only the call.
import { useCallback, useEffect, useState } from "react";
import { Platform } from "react-native";
import { followSheets, NO_SHEETS, sheetGone, type AskedSheets, type SheetName } from "../sheets";

const ONE_AT_A_TIME = Platform.OS === "ios";
// A sheet that was never presented reports no end: the next one comes anyway.
const GONE_AFTER_MS = 1500;

export function useSheets(asked: AskedSheets, locked: boolean) {
  const [state, setState] = useState(NO_SHEETS);
  // Followed while rendering: a sheet opens and closes with what asked for it.
  const now = ONE_AT_A_TIME ? followSheets(state, asked, locked) : state;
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
