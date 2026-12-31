// Which of the app's sheets is on the screen (App.tsx). iOS presents them
// all from the window's one view controller, and that refuses a second one
// while the first is there or still leaving; React Native's Modal does not
// try again, so the refused sheet never comes. Therefore one at a time: the
// next one waits until the last is gone (the Modal's onDismiss). The call
// comes first, else the one asked for last; the others return after it as
// they were.
//
// Pure; src/native/sheets.ts keeps the state in the window.

export type SheetName = "call" | "settings" | "switcher" | "capture" | "share" | "scan" | "voice";
// What each sheet is open for (another request counts as asked for anew);
// nothing: closed.
export type AskedSheets = Record<SheetName, unknown>;
export type Sheets = {
  asked: Partial<AskedSheets>;
  // The sheets asked for, the newest last.
  order: SheetName[];
  on: SheetName | null;
  // On its way out: nothing else may come yet.
  leaving: SheetName | null;
};
export const NO_SHEETS: Sheets = { asked: {}, order: [], on: null, leaving: null };

// The same object while nothing changes. With the app locked only the call
// shows, as the system's own call screen does. `held`: a screen of the
// system lies over them (the camera, the photo library, the scanner). Taking
// a sheet away takes only that screen, and the empty sheet stays for good.
export function followSheets(state: Sheets, asked: AskedSheets, locked: boolean, held = false): Sheets {
  const names = Object.keys(asked) as SheetName[];
  const isNew = (name: SheetName) => !!asked[name] && asked[name] !== state.asked[name];
  const changed = names.some((name) => isNew(name) || !asked[name] !== !state.asked[name]);
  const order = changed ? [...state.order.filter((name) => asked[name] && !isNew(name)), ...names.filter(isNew)] : state.order;
  const wanted = asked.call ? "call" : locked ? null : (order.at(-1) ?? null);
  const next = changed ? { ...state, asked, order } : state;
  if (state.leaving || held || wanted === state.on) return next;
  return state.on ? { ...next, on: null, leaving: state.on } : { ...next, on: wanted };
}

export const sheetGone = (state: Sheets, name: SheetName): Sheets => (state.leaving === name ? { ...state, leaving: null } : state);
