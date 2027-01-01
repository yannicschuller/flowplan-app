// An answer of the system the app goes on without: `fallback` when none came
// in time (or the question failed). In the simulators with iOS 27 the
// question about notifications is never answered.
export function withTimeLimit<T>(answer: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    answer.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

// How far an upload is: bytes that went out, of all.
export type SentBytes = (sent: number, total: number) => void;
// In whole percent: what a bar shows, and no more often than it changes.
export const percentOf = (sent: number, total: number) => (total > 0 ? Math.min(100, Math.floor((sent / total) * 100)) : 0);

// A request's time limit: `ms` in which nothing happened, counted anew
// whenever bytes of its body went out (`report`) – a large file on a slow line
// goes through, a line gone silent ends. The end reaches the request as an
// abort, and whoever waits for it `within` the limit also where the network
// stack does not listen to the signal. `stop` ends it the same way before its
// time: what it sends is not wanted any more. `clear` once there is an answer.
export function requestLimit(ms: number, stop?: AbortSignal) {
  const controller = new AbortController();
  let bytes = 0;
  let passed = false;
  let timer: ReturnType<typeof setTimeout>;
  let end: (error: Error) => void = () => {};
  const over = new Promise<never>((_resolve, reject) => (end = reject));
  over.catch(() => {});
  const start = () => {
    timer = setTimeout(() => {
      passed = true;
      controller.abort();
      end(new Error("timeout"));
    }, ms);
  };
  start();
  const stopped = () => {
    clearTimeout(timer);
    controller.abort();
    end(new Error("stopped"));
  };
  if (stop?.aborted) stopped();
  else stop?.addEventListener("abort", stopped);
  return {
    signal: controller.signal,
    within: <T>(answer: Promise<T>): Promise<T> => Promise.race([answer, over]),
    // Passed to the upload; the bytes go on to `then`.
    report:
      (then?: SentBytes): SentBytes =>
      (sent, total) => {
        if (passed || stop?.aborted) return;
        if (sent > bytes) {
          bytes = sent;
          clearTimeout(timer);
          start();
        }
        then?.(sent, total);
      },
    clear: () => {
      clearTimeout(timer);
      stop?.removeEventListener("abort", stopped);
    },
    // Whether it ended the request, and whether bytes had gone out by then.
    get passed() {
      return passed;
    },
    get begun() {
      return bytes > 0;
    },
  };
}
