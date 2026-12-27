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
