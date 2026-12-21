// What Android tablets, foldables and ChromeOS decide, as plain functions
// (the native side: modules/flowplan-android/src/windows.ts, the wiring:
// window-features.ts). Pure – tested in test/android-tablet.test.ts.
import type { KeyCommand } from "../../modules/flowplan-ipad/src";
import type { KeyboardShortcut } from "../../modules/flowplan-android/src/windows";

// Keys that are a character on the iPad but named on Android.
const NAMED: Record<string, string> = { "\r": "enter", "\t": "tab", " ": "space", "\b": "backspace" };

// The overlay's entries (Meta + /) from the page's checked key commands
// (ipad.ts keyCommandsFrom): each action once – a second combination works
// but is not listed, as on the iPad. The page sends Ctrl where the iPad has
// ⌘ (lib/app-shortcuts.ts: not a Mac), so the keys are the ones that work.
export function androidShortcuts(commands: KeyCommand[]): KeyboardShortcut[] {
  return commands.filter((command) => !command.hidden).map((command) => ({ title: command.title, key: NAMED[command.input] ?? command.input, modifiers: [...command.modifiers] }));
}

// Whether back belongs to this window: the one with the input focus. Before
// any had it (a single window, an older build), the main window.
export function hasBackFocus(focused: string | null | undefined, window: { scene: string | null; main: boolean }) {
  return focused === undefined ? window.main : focused === window.scene;
}
