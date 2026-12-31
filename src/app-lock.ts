// The app lock (Settings → App lock): when the app is locked, and when the
// system is asked to unlock it. One for all windows (windows.ts): they share
// the lock, so they share its prompt too.
//
// The prompt itself takes the app out of the front (iOS: inactive; an older
// Android's PIN screen: background) and brings it back. So coming back never
// starts a prompt by itself: each lock asks once on its own, everything else
// is the button (round 5, P-06: Face ID started again with every change of
// the app's state, and the prompts cancelled each other for good).
//
// Unlocked only by a success of the system. Pure – screens/Lock.tsx hands in
// the system's calls.

// How long the app may be in the background before the lock asks again.
export const LOCK_AFTER_MS = 60_000;
// The button is under the system's prompt. Pressed although one is running,
// that one is only just opening (a double tap) or, after this time, lost.
export const PROMPT_LOST_MS = 2000;

export function createAppLock(system: {
  // Whether the person turned the lock on.
  enabled: () => boolean;
  // The system's prompt: true only when it confirmed the person.
  authenticate: () => Promise<boolean>;
  // Ends a prompt without an answer, so the next one can open (Android).
  cancel: () => Promise<unknown>;
  now?: () => number;
}) {
  const now = system.now ?? Date.now;
  const listeners = new Set<() => void>();
  // A start of the app is locked (null: not asked yet).
  let state: boolean | null = null;
  // This lock has asked on its own.
  let asked = false;
  let running: { since: number } | null = null;
  let backgroundSince = 0;

  const locked = () => (state ??= system.enabled());
  const set = (next: boolean) => {
    if (locked() === next) return;
    state = next;
    listeners.forEach((listener) => listener());
  };

  const prompt = async () => {
    const mine = { since: now() };
    running = mine;
    asked = true;
    const success = await system.authenticate().catch(() => false);
    if (running === mine) running = null;
    // Also the late one of a prompt that was given up: the person confirmed.
    if (!success) return;
    // Confirmed on a screen of the system that put the app in the background:
    // the time there does not count, what follows does.
    if (backgroundSince) backgroundSince = now();
    set(false);
  };

  return {
    locked,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    // The app's state (AppState), at the start and with every change.
    change(next: string) {
      if (next === "background") backgroundSince ||= now();
      if (next !== "active") return;
      if (backgroundSince && now() - backgroundSince > LOCK_AFTER_MS && system.enabled()) {
        set(true);
        // A new lock asks again, unless its prompt is still open.
        if (!running) asked = false;
      }
      backgroundSince = 0;
      if (locked() && !asked && !running) void prompt();
    },
    // The button "Unlock".
    async unlock() {
      if (!locked()) return;
      if (running) {
        if (now() - running.since < PROMPT_LOST_MS) return;
        running = null;
        await system.cancel().catch(() => {});
        // Pressed again meanwhile, or unlocked after all.
        if (running || !locked()) return;
      }
      await prompt();
    },
  };
}
