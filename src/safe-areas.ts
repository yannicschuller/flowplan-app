// Who keeps the page clear of the system bars (status bar, notch, home
// indicator / navigation bar): the app, with bars of its own above and below
// the web view in the page's colours ("app"), or the page itself, drawing
// edge to edge with env(safe-area-inset-*) (viewport-fit=cover, "page").
//
// iOS: the page whenever it draws edge to edge – WKWebView always reports
// the safe areas.
//
// Android: newer Android System WebViews (Chromium 136 and later) report the
// system bars as env(safe-area-inset-*) too – even with the app's bars
// around the web view, because React Native passes the window insets on
// unchanged. The page then kept clear of bars the app had already made room
// for: empty space at the top and bottom (#61 in Flowplan). So the page
// measures what its web view reports (bridge-script.ts) and gets the safe
// areas only when the web view reports the system bars where the app's
// insets say they are; otherwise the app keeps its bars and the page sets
// its own insets to zero (app/globals.css in Flowplan: the attribute
// data-app-safe-areas="page" on <html> lets them through).
export type SafeAreaMode = "app" | "page";
export type Insets = { top: number; right: number; bottom: number; left: number };

const EDGES = ["top", "right", "bottom", "left"] as const;
// CSS pixels and density-independent pixels differ by rounding only.
const TOLERANCE = 4;

// The insets the page measured, or null for anything else.
export function parseInsets(value: unknown): Insets | null {
  if (!value || typeof value !== "object") return null;
  const insets = {} as Insets;
  for (const edge of EDGES) {
    const n = (value as Record<string, unknown>)[edge];
    if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 10000) return null;
    insets[edge] = n;
  }
  return insets;
}

export function safeAreaMode(input: {
  platform: string;
  // The page draws edge to edge (viewport-fit=cover).
  cover: boolean;
  // What the web view reports as env(safe-area-inset-*) (Android; null
  // while the page loads).
  measured: Insets | null;
  // The app's insets (react-native-safe-area-context).
  native: Insets;
  keyboard: boolean;
  previous: SafeAreaMode;
}): SafeAreaMode {
  if (!input.cover) return "app";
  if (input.platform === "ios") return "page";
  if (input.platform !== "android") return "app";
  // The keyboard changes the insets the web view reports; what holds before
  // it opened holds while it is open (the app makes room for it either way).
  if (input.keyboard) return input.previous;
  // Not measured yet (the page is still loading): as before.
  const measured = input.measured;
  if (!measured) return input.previous;
  const native = input.native;
  const edges = EDGES.filter((edge) => native[edge] > 0);
  // No system bars to keep clear of: the app's bars are empty anyway.
  if (!edges.length) return "app";
  if (input.previous === "page") {
    // While the window turns, the web view may report its new insets a
    // little after the app: the page keeps them while it gets every one.
    return edges.every((edge) => measured[edge] > 0) ? "page" : "app";
  }
  return edges.every((edge) => measured[edge] >= native[edge] - TOLERANCE) ? "page" : "app";
}

// The padding of the app's own sheets (ui.tsx SheetBody: capture, sharing
// and quick capture, scan, voice note) and of the widget settings (#1041 in
// Flowplan). iOS presents a page sheet below the status bar: only its sides
// and the home indicator are its own. Android ignores the page sheet – every
// Modal, and the widget settings' activity, fills the screen edge to edge
// (React Native 0.88, enforced from Android 15) – so the content keeps clear
// of the status bar and the camera cutout itself, and of the keyboard, which
// no longer shrinks an edge-to-edge window.
export type SheetEdge = (typeof EDGES)[number];

export function sheetEdges(platform: string): SheetEdge[] {
  return platform === "android" ? ["top", "right", "bottom", "left"] : ["right", "bottom", "left"];
}

// The room the open keyboard takes at the bottom of an edge-to-edge window
// (Android). React Native reports the keyboard's height above the navigation
// bar (ReactRootView: the IME's inset less the system bars'), while the
// window reaches down behind that bar: the bar's height comes on top.
// Without it the last lines above the keyboard – a field, the page's
// formatting bar – lay behind it. 0 while it is closed (and for a floating
// keyboard, which covers no edge and is reported as less than nothing).
export function keyboardSpace(reported: number, navigationBar: number) {
  return reported > 0 ? reported + Math.max(0, navigationBar) : 0;
}

// What the keyboard of an iPhone or iPad covers of the screen, from its lower
// edge, by the frame it reports. The page makes room for it itself; this is
// for what the app draws over the page. 0 for a closed one (its frame lies
// below the screen, or at the top with "Prefer Cross-Fade Transitions") and
// for one that floats on an iPad.
export function keyboardCover(frame: { screenY: number; width: number }, screen: { width: number; height: number }) {
  if (frame.screenY <= 0 || frame.width < screen.width) return 0;
  return Math.max(0, screen.height - frame.screenY);
}

// Android, a phone in landscape (Android's "compact" height): above the
// keyboard are only some 125 dp. While one searches there, a sheet gives its
// heading's room to the search and its hits (round 5, F-11).
export const LOW_WINDOW = 480;
export const searchNeedsHeading = (input: { platform: string; height: number; keyboard: number; searching: boolean }) =>
  input.platform === "android" && input.searching && input.keyboard > 0 && input.height < LOW_WINDOW;

export function sheetPadding(input: { platform: string; edges?: readonly SheetEdge[]; insets: Insets; keyboard: number }): Insets {
  const edges = input.edges ?? sheetEdges(input.platform);
  const side = (edge: SheetEdge) => (edges.includes(edge) ? input.insets[edge] : 0);
  // As in the main window (Shell.tsx): the keyboard down to the window's edge.
  const keyboard = input.platform === "android" && edges.includes("bottom") ? keyboardSpace(input.keyboard, input.insets.bottom) : 0;
  return { top: side("top"), right: side("right"), bottom: Math.max(side("bottom"), keyboard), left: side("left") };
}
