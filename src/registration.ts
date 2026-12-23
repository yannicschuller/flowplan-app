// What the registration with the instance waits for (App.tsx → register):
// the push fields (native/push.ts) and the verifier of the confirmation key
// (native/approvals.ts). Both ask the system – notifications, the keychain,
// the network –, and a call there that never answers, or fails, must not
// keep the device from being registered: without the registration there is
// no quick capture, no widgets and no question about notifications
// (flowplan#1559). So each has a time limit; the registration goes without
// what is missing, and once more when it arrives after all.
//
// The instance replaces its entry for this installation with every
// registration (registerMobileDevice in Flowplan's lib/mobile-devices.ts):
// a push address or key left out is one deleted. So what did not answer is
// filled in from what the app remembers of the last time (`known`), and
// where the app remembers nothing, App.tsx leaves a device that is
// registered already as it is until the answer comes.
//
// Pure – App.tsx hands in the calls and what is remembered.
export const REGISTRATION_WAIT_MS = 6000;

export type Part<T> = {
  // For the log, e.g. "push address".
  name: string;
  ask: () => Promise<T>;
  // What the app remembers of it (undefined: nothing).
  known: () => T | undefined;
};
// `sure`: the system answered; otherwise `value` is what is remembered.
export type Answer<T> = { value: T | undefined; sure: boolean };
export type Answers<P, K> = { push: Answer<P>; key: Answer<K> };

// An error for the log: never a token or a key that a message might carry.
export const errorText = (error: unknown) => {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return [typeof code === "string" ? code : "", typeof message === "string" ? message : String(error)]
    .filter(Boolean)
    .join(": ")
    .replace(/[A-Za-z0-9_+/=-]{24,}/g, "…")
    .slice(0, 300);
};

// Asks for both at once and calls `send` with the answers: after both
// answered or failed, at the latest after `waitMs`; then again for each
// answer that arrives later (late: true).
export async function gatherRegistration<P, K>(
  parts: { push: Part<P>; key: Part<K> },
  send: (answers: Answers<P, K>, late: boolean) => void,
  log: (text: string) => void,
  waitMs = REGISTRATION_WAIT_MS,
): Promise<void> {
  let sent = false;
  const answers: { push?: Answer<P>; key?: Answer<K> } = {};
  const remembered = <T>(part: Part<T>): Answer<T> => {
    try {
      return { value: part.known(), sure: false };
    } catch (error) {
      log(`${part.name}: ${errorText(error)}`);
      return { value: undefined, sure: false };
    }
  };
  // What there is now; a part without an answer as it is remembered.
  const now = (): Answers<P, K> => ({ push: answers.push ?? remembered(parts.push), key: answers.key ?? remembered(parts.key) });
  const ask = async <T>(part: Part<T>, set: (answer: Answer<T>) => void) => {
    try {
      const value = await part.ask();
      set({ value, sure: true });
      if (sent) {
        log(`${part.name}: answered late, registering again`);
        send(now(), true);
      }
    } catch (error) {
      log(`${part.name}: ${errorText(error)}`);
    }
  };
  const both = Promise.all([ask(parts.push, (answer) => (answers.push = answer)), ask(parts.key, (answer) => (answers.key = answer))]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<"late">((resolve) => {
    timer = setTimeout(() => resolve("late"), waitMs);
  });
  if ((await Promise.race([both, limit])) === "late")
    for (const part of ["push", "key"] as const) if (!answers[part]) log(`${parts[part].name}: no answer after ${waitMs} ms`);
  clearTimeout(timer);
  sent = true;
  send(now(), false);
}

// Whether to register with these answers. Not when the push address is
// unknown and the instance already has this device: registering would
// delete the address it may have.
export const canRegister = (answers: Answers<unknown, unknown>, registered: boolean) =>
  answers.push.sure || answers.push.value !== undefined || !registered;
