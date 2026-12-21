// The app's windows on Android tablets, foldables and ChromeOS (Kotlin in
// android/: Windows.kt, FlowplanWindowsModule.kt), as modules/flowplan-ipad
// on the iPad: whether a window can open another one now, opening one, the
// page's shortcuts for the keyboard overlay (Meta + /) and which window has
// the input focus (back goes to it). A window is named by its scene id; the
// main activity by null. Every function does nothing elsewhere or in an
// older build.
import { Platform } from "react-native";
import { requireOptionalNativeModule, type EventSubscription } from "expo";

// One entry of the overlay: its title, the key (one character, or "up",
// "escape", "f5", "enter", "tab", "space", "backspace" …) and the modifiers.
export type KeyboardShortcut = { title: string; key: string; modifiers: ("command" | "alternate" | "control" | "shift")[] };

type NativeModule = {
  windowsAvailable(): boolean;
  openWindow(url: string): Promise<boolean>;
  setKeyboardShortcuts(window: string, items: KeyboardShortcut[]): void;
  focusedWindow(): string | null;
  addListener(event: "onWindowFocus", listener: (event: { window: string }) => void): EventSubscription;
};

const native = Platform.OS === "android" ? requireOptionalNativeModule<NativeModule>("FlowplanAndroidWindows") : null;
const none = { remove() {} };
// The native side names the main activity "".
const toNative = (scene: string | null) => scene ?? "";
const fromNative = (window: string) => (window ? window : null);

// Whether this build has the windows at all (Android with the module).
export const androidWindowsSupported = () => !!native;

// Whether the window can open another one now: split screen, a desktop
// window, or a large screen (asked again after every resize).
export function androidWindowsAvailable(): boolean {
  try {
    return native?.windowsAvailable() === true;
  } catch {
    return false;
  }
}

// False: no window opened (the page then opens in the window that asked).
export async function openAndroidWindow(url: string): Promise<boolean> {
  try {
    return (await native?.openWindow(url)) === true;
  } catch {
    return false;
  }
}

export function setAndroidKeyboardShortcuts(scene: string | null, items: KeyboardShortcut[]) {
  try {
    native?.setKeyboardShortcuts(toNative(scene), items);
  } catch {}
}

// The window with the input focus: its scene (null: the main activity);
// undefined while none had it yet.
export function focusedAndroidWindow(): string | null | undefined {
  try {
    const window = native?.focusedWindow();
    return typeof window === "string" ? fromNative(window) : undefined;
  } catch {
    return undefined;
  }
}

export function addAndroidWindowFocusListener(listener: (scene: string | null) => void) {
  if (!native) return none;
  return native.addListener("onWindowFocus", ({ window }) => listener(fromNative(String(window ?? ""))));
}
