// Whether notifications are allowed, from expo-notifications' answer. Its
// status alone is not enough on Android 13 and later: there it says "denied"
// from the start, before the person was ever asked, and only canAskAgain
// tells that the system would still show its question. Pure, so the tests run
// it in Node.
export type PushState = "granted" | "denied" | "undetermined";

export function pushStateOf(answer: { status: string; granted?: boolean; canAskAgain?: boolean }): PushState {
  if (answer.status === "granted") return "granted";
  if (answer.status === "undetermined") return "undetermined";
  // The permission is there, but notifications are off in the system
  // settings: a question would change nothing.
  return answer.canAskAgain && !answer.granted ? "undetermined" : "denied";
}

// For the page (mail settings), which only knows "off in the system
// settings": asked and refused is off, also where Android would ask again.
export const reportedPushState = (state: PushState, asked: boolean): PushState => (state === "undetermined" && asked ? "denied" : state);

// The app's own question after the first sign-in: once per installation. The
// permission is read first, and a second registration that is answered
// meanwhile must not ask as well – Android queues a second question and
// shows it right after "Don't allow". null: not asked now. `asking` hears
// when it begins and ends.
export function pushQuestion(deps: { asked: () => boolean; setAsked: () => void; permission: () => Promise<PushState>; ask: () => Promise<PushState> }) {
  let running = false;
  return async (asking: (on: boolean) => void): Promise<PushState | null> => {
    if (running || deps.asked()) return null;
    running = true;
    asking(true);
    try {
      // Asked elsewhere meanwhile (the mail check): not again.
      if ((await deps.permission()) !== "undetermined" || deps.asked()) return null;
      deps.setAsked();
      return await deps.ask();
    } finally {
      running = false;
      asking(false);
    }
  };
}

// One question at a time: whoever asks while it is open gets its answer.
export function sharedAnswer<T>(ask: () => Promise<T>): () => Promise<T> {
  let open: Promise<T> | null = null;
  return () => {
    open ??= ask().finally(() => {
      open = null;
    });
    return open;
  };
}
