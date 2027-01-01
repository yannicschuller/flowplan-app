// When captures that still wait are tried again while the app is in front:
// no answer on a slow line, the instance still working on the first try, a
// server error. Every try without success waits longer for the next one; a
// new chance (start, foreground, network, registration) and a capture that
// arrived begin anew. In the background nothing runs; coming back is a new
// chance. Pure, so the tests run it with short pauses.
export const RETRY_PAUSES = [3_000, 10_000, 30_000, 60_000, 120_000, 300_000];

export class CaptureRetry {
  private step = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private again = false;
  private paused = false;

  // `run` sends what waits and says whether something is left that another
  // try may send.
  constructor(
    private run: () => Promise<boolean>,
    private pauses: readonly number[] = RETRY_PAUSES,
  ) {}

  // A new chance: at once.
  now(): Promise<void> {
    this.step = 0;
    return this.attempt();
  }

  // The app is in front (again).
  resume(): Promise<void> {
    this.paused = false;
    return this.now();
  }

  // A capture arrived.
  arrived() {
    this.step = 0;
  }

  // Something was left waiting (also by the capture sheet, which sends on its own).
  left() {
    if (this.timer || this.running || this.paused) return;
    this.timer = setTimeout(() => void this.attempt(), this.pauses[Math.min(this.step, this.pauses.length - 1)]);
    this.step += 1;
  }

  // The app went to the background.
  pause() {
    this.paused = true;
    this.clear();
  }

  private clear() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private async attempt() {
    this.clear();
    // Once more after the run under way: it may have begun without what makes
    // this a new chance.
    this.again = true;
    if (this.running) return;
    this.running = true;
    let left = false;
    while (this.again) {
      this.again = false;
      left = await this.run().catch(() => true);
    }
    this.running = false;
    if (left) this.left();
  }
}
