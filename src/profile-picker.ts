// The profile screen (screens/Setup.tsx) from inside the instance's page
// (#69): the sign-in pages' "Other server? Switch profile" calls
// window.FlowplanApp.openProfiles (bridge-script.ts) – older apps get there
// through the link flowplan://change-server, which every version opens.
// The page stays behind it, and Cancel comes back to it; a profile that was
// never signed in can get another address or go. Below: the profile switcher,
// the quick sheet. Pure functions, tested in test/profile-picker.test.ts and
// test/profile-switcher.test.ts.
import type { KeyCommand } from "../modules/flowplan-ipad/src";
import { activeProfile, type Profile, type ProfileState } from "./profiles";

// The page while the profile screen lies over it: it stays (`shown`) as long
// as its profile is the active one. Another profile's page begins anew
// (`window`, the web view's key) and only once the profile screen is gone:
// nothing of the page before shows meanwhile. The same object while nothing
// changes.
export type PageBehind = { profile: string | null; setup: boolean; shown: boolean; window: number };
export function pageBehind(last: PageBehind, profile: string | null, setup: boolean): PageBehind {
  if (last.profile === profile && last.setup === setup) return last;
  const other = last.setup && last.profile !== profile;
  return { profile, setup, shown: !setup || (last.shown && !other), window: last.window + (other ? 1 : 0) };
}

// The active profile when it has never been signed in on this phone: the
// profile screen offers to change its address or remove it.
export function unsignedProfile(state: ProfileState, everSignedIn: (id: string) => boolean): Profile | null {
  const profile = activeProfile(state);
  return profile && !everSignedIn(profile.id) ? profile : null;
}

// The profile switcher (screens/ProfileSwitcher.tsx): the app's own sheet of
// its profiles – Flowplan's "Instanz wechseln …" in the workspace menu and a
// long press on the own account row (window.FlowplanApp.openProfileSwitcher),
// the icon's quick action "Switch profile" and ⇧⌘P on a hardware keyboard.
// The page asks with nothing and hears nothing back: it never learns the
// names or addresses of the person's other instances.
//
// The page's request counts only with the token of the bridge the app put
// into its top frame (bridge-script.ts): every frame can post messages to
// the app (Android's interface, WebKit's message handlers), only the top
// frame's bridge knows the token.
export function switcherRequest(message: unknown, token: string): boolean {
  if (!message || typeof message !== "object" || (message as { type?: unknown }).type !== "openProfileSwitcher") return false;
  return token.length >= 16 && (message as { token?: unknown }).token === token;
}

// When a page's request opens the sheet: one sheet at a time, only while the
// window is in front (no setup, app settings or app lock over it), and not
// again right after one was closed – a page cannot keep it open. The app's
// own ways (quick action, ⇧⌘P) skip the pause.
// Android's shortcut "Switch profile" opens it with this link (older apps
// open their profile screen with flowplan://change-server).
export const SWITCHER_LINK = "flowplan://switch-profile";
export const SWITCHER_PAUSE_MS = 800;
export function mayOpenSwitcher(state: { open: boolean; front: boolean; closedAt: number; now: number; fromPage: boolean }): boolean {
  if (state.open) return false;
  if (!state.fromPage) return true;
  return state.front && !(state.now - state.closedAt < SWITCHER_PAUSE_MS && state.now >= state.closedAt);
}

// What a tap in the sheet does: another profile switches (App.tsx switchTo:
// push and widgets leave the old instance, the web view keeps its sign-in,
// the new one registers); the active one, or one gone meanwhile, only closes.
export function switcherChoice(state: ProfileState, id: string): { switchTo: string } | null {
  return id !== state.active && state.profiles.some((profile) => profile.id === id) ? { switchTo: id } : null;
}

// Removing a profile from the switcher (#651): only one that is not active
// (the active one goes with the app settings' "Sign out and remove the
// profile", which signs the page out first). One gone meanwhile: nothing.
export function switcherRemoval(state: ProfileState, id: string): Profile | null {
  return id === state.active ? null : (state.profiles.find((profile) => profile.id === id) ?? null);
}

// The instance whose web view cookies go with a removed profile – unless
// another profile has the same host: cookies do not tell ports apart, so
// clearing them would sign that one out as well.
export function webSessionToForget(state: ProfileState, removed: Profile): string | null {
  const host = hostname(removed.server);
  if (!host) return null;
  return state.profiles.some((profile) => profile.id !== removed.id && hostname(profile.server) === host) ? null : removed.server;
}
const hostname = (origin: string) => {
  try {
    return new URL(origin).hostname.toLowerCase();
  } catch {
    return "";
  }
};

// ⇧⌘P on a hardware keyboard (iPad, iPhone): the app's own key command next
// to the page's shortcuts (ipad.ts keyCommandsFrom). A page shortcut on the
// same keys, or with the same action name, gives way.
export const SWITCHER_ACTION = "appProfileSwitcher";
export function withSwitcherCommand(commands: KeyCommand[], title: string): KeyCommand[] {
  const own: KeyCommand = { action: SWITCHER_ACTION, title, input: "p", modifiers: ["command", "shift"] };
  const sameKeys = (command: KeyCommand) => command.input === own.input && [...command.modifiers].sort().join("+") === own.modifiers.join("+");
  return [...commands.filter((command) => command.action !== SWITCHER_ACTION && !sameKeys(command)).slice(0, MAX_KEY_COMMANDS - 1), own];
}
const MAX_KEY_COMMANDS = 40;
