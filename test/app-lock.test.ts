import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createAppLock, LOCK_AFTER_MS, PROMPT_LOST_MS } from "../src/app-lock";
import { load, show, stubs } from "./screen";

// Round 5, P-06: Face ID started again with every change of the app's state,
// for good. The system here behaves like iOS: its prompt takes the app out of
// the front, its answer brings it back.
const tick = () => new Promise((resolve) => setImmediate(resolve));
function setUp(options: { on?: boolean; leaves?: string } = {}) {
  const phone = { now: 1_000_000, on: options.on ?? true, open: 0, most: 0, asked: 0, cancelled: 0 };
  const answers: ((success: boolean) => void)[] = [];
  const lock = createAppLock({
    enabled: () => phone.on,
    now: () => phone.now,
    authenticate: () => {
      phone.asked++;
      phone.most = Math.max(phone.most, ++phone.open);
      queueMicrotask(() => lock.change(options.leaves ?? "inactive"));
      return new Promise((resolve) => answers.push(resolve));
    },
    cancel: async () => void phone.cancelled++,
  });
  // The system's answer to prompt n; the app is in front again before or after it.
  const answer = async (n: number, success: boolean, frontFirst = false) => {
    phone.open--;
    if (frontFirst) lock.change("active");
    answers[n](success);
    await tick();
    if (!frontFirst) lock.change("active");
    await tick();
  };
  const away = async (ms: number) => {
    lock.change("inactive");
    lock.change("background");
    phone.now += ms;
    lock.change("active");
    await tick();
  };
  return { lock, phone, answer, away };
}

test("a start with the lock on asks once; a success unlocks, whichever comes first, the answer or the app", async () => {
  for (const frontFirst of [false, true]) {
    const { lock, phone, answer } = setUp();
    assert.equal(lock.locked(), true);
    lock.change("active");
    await tick();
    assert.equal(lock.locked(), true);
    await answer(0, true, frontFirst);
    assert.equal(lock.locked(), false);
    for (let i = 0; i < 5; i++) lock.change(i % 2 ? "active" : "inactive");
    assert.deepEqual([phone.asked, phone.most], [1, 1]);
  }
});

test("cancelled: no prompt by itself any more, the button asks again and unlocks", async () => {
  const { lock, phone, answer } = setUp();
  lock.change("active");
  await tick();
  await answer(0, false);
  for (let i = 0; i < 20; i++) lock.change(i % 2 ? "active" : "inactive");
  await tick();
  assert.equal(phone.asked, 1);
  assert.equal(lock.locked(), true);
  void lock.unlock();
  await tick();
  await answer(1, false, true);
  assert.equal(lock.locked(), true);
  void lock.unlock();
  await tick();
  await answer(2, true);
  assert.equal(lock.locked(), false);
  assert.deepEqual([phone.asked, phone.most], [3, 1]);
});

test("not in front yet (started in the background): locked, asked once it is", async () => {
  const { lock, phone } = setUp();
  lock.change("background");
  lock.change("inactive");
  await tick();
  assert.deepEqual([lock.locked(), phone.asked], [true, 0]);
  lock.change("active");
  assert.equal(phone.asked, 1);
});

test("more than a minute in the background locks and asks once; less does not, nor with the lock off", async () => {
  const { lock, phone, answer, away } = setUp();
  lock.change("active");
  await tick();
  await answer(0, true);
  await away(LOCK_AFTER_MS);
  assert.deepEqual([lock.locked(), phone.asked], [false, 1]);
  await away(LOCK_AFTER_MS + 1);
  assert.deepEqual([lock.locked(), phone.asked], [true, 2]);
  await answer(1, false);
  assert.deepEqual([lock.locked(), phone.asked], [true, 2]);
  // Locked still and away again for long: a new lock, asked once more.
  await away(LOCK_AFTER_MS + 1);
  await answer(2, true);
  assert.deepEqual([lock.locked(), phone.asked, phone.most], [false, 3, 1]);
  const off = setUp({ on: false });
  off.lock.change("active");
  await off.away(LOCK_AFTER_MS * 100);
  assert.deepEqual([off.lock.locked(), off.phone.asked], [false, 0]);
});

test("a long PIN screen that puts the app in the background: its success unlocks and stays; leaving right after still counts", async () => {
  const { lock, phone, answer } = setUp({ leaves: "background" });
  lock.change("active");
  await tick();
  phone.now += LOCK_AFTER_MS * 3;
  await answer(0, true);
  assert.deepEqual([lock.locked(), phone.asked], [false, 1]);
  // The app in front before the answer: no second prompt beside the first.
  const late = setUp({ leaves: "background" });
  late.lock.change("active");
  await tick();
  late.phone.now += LOCK_AFTER_MS * 3;
  await late.answer(0, true, true);
  assert.deepEqual([late.lock.locked(), late.phone.asked], [false, 1]);
  // Confirmed, but the person went on to another app.
  const left = setUp({ leaves: "background" });
  left.lock.change("active");
  await tick();
  left.phone.open--;
  const front = left.lock.change;
  left.lock.change = () => {};
  await left.answer(0, true);
  left.lock.change = front;
  left.phone.now += LOCK_AFTER_MS + 1;
  left.lock.change("active");
  assert.equal(left.lock.locked(), true);
});

test("the button always works: a double tap opens one prompt, a lost one gives way, and its late success still counts", async () => {
  const { lock, phone, answer } = setUp();
  lock.change("active");
  await tick();
  await lock.unlock();
  assert.equal(phone.asked, 1);
  phone.now += PROMPT_LOST_MS;
  void lock.unlock();
  void lock.unlock();
  await tick();
  assert.deepEqual([phone.asked, phone.cancelled], [2, 1]);
  await answer(0, true);
  assert.equal(lock.locked(), false);
  // The second one's failure after that changes nothing.
  await answer(1, false);
  assert.equal(lock.locked(), false);
});

test("a system that throws counts as no", async () => {
  const lock = createAppLock({ enabled: () => true, authenticate: async () => Promise.reject(new Error("no activity")), cancel: async () => {} });
  lock.change("active");
  await tick();
  assert.equal(lock.locked(), true);
  await lock.unlock();
  assert.equal(lock.locked(), true);
});

test("the windows are told, once per change", async () => {
  const { lock, answer } = setUp();
  let told = 0;
  const stop = lock.subscribe(() => told++);
  lock.change("active");
  await tick();
  await answer(0, true);
  assert.equal(told, 1);
  stop();
});

test("two windows telling the same change: one lock, one prompt", async () => {
  const { lock, phone, answer } = setUp();
  const both = (state: string) => (lock.change(state), lock.change(state));
  both("active");
  await tick();
  assert.equal(phone.asked, 1);
  await answer(0, true);
  both("inactive");
  both("background");
  phone.now += LOCK_AFTER_MS + 1;
  both("active");
  await tick();
  assert.deepEqual([lock.locked(), phone.asked, phone.most], [true, 2, 1]);
});

test("the lock screen never asks by itself; every window tells the lock the app's state", () => {
  const read = (path: string) => readFileSync(join(import.meta.dirname, "..", "src", path), "utf8");
  const screen = read("screens/Lock.tsx");
  assert.doesNotMatch(screen, /useEffect|onUnlocked/);
  for (const file of ["App.tsx", "screens/PageWindow.tsx"]) {
    assert.match(read(file), /appLock\.change\(state\)/);
    assert.match(read(file), /\{locked \? <Lock \/> : null\}/);
  }
});

test("behind the lock and the cover the page is out of a screen reader's reach, and its field without focus, in every window", () => {
  stubs["expo-local-authentication"] = {};
  stubs["/store"] = { store: { appLock: () => true } };
  const { BehindLock } = load("../src/screens/Lock.tsx");
  const page = (hidden: boolean) => show(BehindLock, { hidden, children: "page" }).find("View");
  assert.equal(page(true).importantForAccessibility, "no-hide-descendants");
  assert.equal(page(true).accessibilityElementsHidden, true);
  assert.deepEqual([page(false).importantForAccessibility, page(false).accessibilityElementsHidden], ["auto", false]);
  for (const file of ["App.tsx", "screens/PageWindow.tsx"]) {
    const window = readFileSync(join(import.meta.dirname, "..", "src", file), "utf8");
    const behind = window.slice(window.indexOf("<BehindLock hidden={locked || covered}>"), window.indexOf("</BehindLock>"));
    assert.match(behind, /<Shell\n/, file);
    assert.match(window, /if \(locked\) shell\.current\?\.blur\(\);/, file);
  }
});

test("the cover lies over an open sheet as well: the app switcher shows nothing of it", () => {
  const { SheetBody, SheetCover } = load("../src/ui.tsx") as { SheetBody: unknown; SheetCover: { value: unknown } };
  const covers = () => show(SheetBody, { children: "a typed note" }).elements().filter((each) => each.type === "Cover").length;
  assert.equal(covers(), 0);
  SheetCover.value = { type: "Cover", props: {} };
  assert.equal(covers(), 1);
  const read = (file: string) => readFileSync(join(import.meta.dirname, "..", "src", file), "utf8");
  for (const file of ["App.tsx", "screens/PageWindow.tsx"]) assert.match(read(file), /<SheetCover\.Provider value=\{cover\}>/, file);
  // The profile switcher and the page's menus are drawn by BottomSheet.
  assert.match(read("screens/BottomSheet.tsx"), /\{cover\}\s*<\/Modal>/);
});
