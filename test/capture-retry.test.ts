// When waiting captures are tried again (src/capture-retry.ts): after every
// try that left something, with growing pauses, only while the app is in front.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CaptureRetry, RETRY_PAUSES } from "../src/capture-retry";

// Lets the promises of a run go through.
const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
function retryWith(answers: boolean[]) {
  const runs: number[] = [];
  const retry = new CaptureRetry(async () => {
    runs.push(Date.now());
    return answers[Math.min(runs.length - 1, answers.length - 1)];
  });
  return { retry, runs };
}

test("what is left waiting is tried again with growing pauses, until nothing is", async (t) => {
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { retry, runs } = retryWith([...Array(RETRY_PAUSES.length + 2).fill(true), false]);
  await retry.now();
  for (const pause of [...RETRY_PAUSES, RETRY_PAUSES.at(-1)!, RETRY_PAUSES.at(-1)!]) {
    const before = runs.length;
    mock.timers.tick(pause - 1);
    await settle();
    assert.equal(runs.length, before, `not before ${pause} ms`);
    mock.timers.tick(1);
    await settle();
    assert.equal(runs.length, before + 1, `after ${pause} ms`);
  }
  mock.timers.tick(3_600_000);
  await settle();
  assert.equal(runs.length, RETRY_PAUSES.length + 3, "nothing left: no more tries");
});

test("a capture that arrived and a new chance begin with the short pause again", async (t) => {
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { retry, runs } = retryWith([true]);
  await retry.now();
  for (const pause of RETRY_PAUSES.slice(0, 3)) {
    mock.timers.tick(pause);
    await settle();
  }
  assert.equal(runs.length, 4);
  // E.g. the registration: at once, and the pause after it is the first one.
  await retry.now();
  assert.equal(runs.length, 5);
  mock.timers.tick(RETRY_PAUSES[0]);
  await settle();
  assert.equal(runs.length, 6);
  // The next one is planned with the second pause; after a capture arrived
  // the one after it is the first again.
  retry.arrived();
  mock.timers.tick(RETRY_PAUSES[1]);
  await settle();
  assert.equal(runs.length, 7);
  mock.timers.tick(RETRY_PAUSES[0]);
  await settle();
  assert.equal(runs.length, 8);
});

test("nothing runs in the background; back in front it goes at once", async (t) => {
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { retry, runs } = retryWith([true]);
  await retry.now();
  retry.pause();
  retry.left();
  mock.timers.tick(3_600_000);
  await settle();
  assert.equal(runs.length, 1);
  // A registration meanwhile: one try, none planned after it.
  await retry.now();
  mock.timers.tick(3_600_000);
  await settle();
  assert.equal(runs.length, 2);
  await retry.resume();
  assert.equal(runs.length, 3);
  // The sheet sent on its own and something is left: one plan, not two.
  retry.left();
  retry.left();
  mock.timers.tick(RETRY_PAUSES[0]);
  await settle();
  assert.equal(runs.length, 4);
});

test("a new chance during a run goes once more after it", async () => {
  const ends: (() => void)[] = [];
  const retry = new CaptureRetry(() => new Promise((resolve) => ends.push(() => resolve(false))));
  const first = retry.now();
  void retry.now();
  void retry.now();
  assert.equal(ends.length, 1);
  ends[0]();
  await settle();
  assert.equal(ends.length, 2);
  ends[1]();
  await first;
  assert.equal(ends.length, 2);
});

test("the app: a registration is a new chance, and waits for what is on its way", () => {
  const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");
  const app = read("src/App.tsx");
  const answer = app.slice(app.indexOf('case "registered"'), app.indexOf('case "refresh"'));
  assert.ok(answer.indexOf("store.setDeviceToken(body.deviceToken)") < answer.indexOf("void sendWaitingCaptures()"));
  const register = app.slice(app.indexOf("const register = useCallback("), app.indexOf("await gatherRegistration<"));
  assert.match(register, /if \(store\.deviceToken\(\)\) \{\s*await capturesSettled\(profile\.id\);\s*if \(run !== registerRun\.current\) return;/);
  const native = read("src/native/capture-queue.ts");
  assert.match(native, /state === "background"\) retry\.pause\(\)/);
  assert.match(native, /else if \(outcome === "wait"\) retry\.left\(\)/);
});
