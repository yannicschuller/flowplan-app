// The system's text size for the page (flowplan#1570): Android's "Font size"
// and iOS's Dynamic Type arrive as React Native's fontScale. The bridge
// carries it (window.FlowplanApp.textScale) and a change comes as the event
// "flowplan:text-scale"; Flowplan multiplies the text of pages with it
// (lib/app-text-scale.ts there). The page does it itself, on both systems
// alike, because only it knows which text may grow: Android's textZoom also
// enlarges bars and buttons of a fixed height (so it stays at 100), and iOS
// has nothing like it. An instance from before ignores the value.
//
// Up to 150 %: beyond that (iOS's accessibility sizes reach 310 %) a phone's
// line holds a few words only. Never below 100 %: the page's sizes are its
// smallest readable ones, and a smaller choice is in Flowplan's own settings.
export const TEXT_SCALE_MAX = 1.5;

export function textScaleOf(fontScale: unknown): number {
  if (typeof fontScale !== "number" || !Number.isFinite(fontScale)) return 1;
  return Math.round(Math.min(TEXT_SCALE_MAX, Math.max(1, fontScale)) * 1000) / 1000;
}

// Told to the page when the size changes while it is open.
export function textScaleScript(scale: number) {
  return `window.dispatchEvent(new CustomEvent("flowplan:text-scale", { detail: ${textScaleOf(scale)} })); true;`;
}
