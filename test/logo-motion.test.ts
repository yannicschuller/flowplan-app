import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { coverAnimation, CYCLE_MS, EASE_IN_OUT, EASE_OUT, markAnimation, partPhase, sample, SETTLE, SPLASH_MARK_SIZE, startPhase, STILL_OPACITY, TRACKS } from "../src/logo-motion";
import { effectiveMotion } from "../src/motion";

// flowplan#851: the mark as a loading animation – "stack" at start-up,
// "flow" while the window loads again, the still mark with reduced motion.
const src = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const close = (a: number, b: number, message?: string) => assert.ok(Math.abs(a - b) < 1e-9, `${message ?? ""} ${a} ≠ ${b}`);
const parts = ["plan", "l1", "l2"] as const;

test("cycles: stack 1.6 s × 1.6, flow 1.6 s", () => {
  assert.equal(CYCLE_MS.stack, 2560);
  assert.equal(CYCLE_MS.flow, 1600);
});

test("stack: the plan drops in from 5 units above, the layers rise one after the other to .72 and .42", () => {
  const { plan, l1, l2 } = TRACKS.stack;
  assert.deepEqual([plan.at, plan.opacity, plan.y], [[0, 0.18, 0.78, 1], [0, 1, 1, 0], [-5, 0, 0, 0]]);
  assert.deepEqual(plan.easing, SETTLE);
  for (const [layer, to] of [[l1, 0.72], [l2, 0.42]] as const) {
    assert.deepEqual([layer.at, layer.opacity, layer.y], [[0, 0.08, 0.26, 0.78, 1], [0, 0, to, to, 0], [-3, -3, 0, 0, 0]]);
    assert.deepEqual(layer.easing, EASE_OUT);
  }
  // animation-delay --dur × .18 and × .36 in a cycle of --dur × 1.6.
  close(l1.delay * CYCLE_MS.stack, 288);
  close(l2.delay * CYCLE_MS.stack, 576);
  assert.equal(plan.delay, 0);
});

test("flow: the layers pulse .25 → 1 → .25, the second 22 % later; the plan stays", () => {
  const { plan, l1, l2 } = TRACKS.flow;
  for (const layer of [l1, l2]) {
    assert.deepEqual([layer.at, layer.opacity], [[0, 0.35, 1], [0.25, 1, 0.25]]);
    assert.deepEqual(layer.y, [0, 0, 0]);
    assert.deepEqual(layer.easing, EASE_IN_OUT);
  }
  assert.equal(l1.delay, 0);
  assert.equal(l2.delay, 0.22);
  for (let t = 0; t <= 1; t += 0.05) assert.deepEqual(sample(plan, partPhase(plan, t, "flow")), { opacity: 1, y: 0 });
  // Half a pulse apart, they are never both bright.
  close(sample(l1, partPhase(l1, 0.35, "flow")).opacity, 1);
  assert.ok(sample(l2, partPhase(l2, 0.35, "flow")).opacity < 0.7);
  close(sample(l2, partPhase(l2, 0.57, "flow")).opacity, 1);
});

test("stack starts on the whole, still mark – the splash's picture – and holds before it fades", () => {
  close(startPhase("stack"), 0.36 / 1.6 + 0.26);
  assert.equal(startPhase("flow"), 0);
  for (const part of parts) {
    const track = TRACKS.stack[part];
    const first = sample(track, partPhase(track, 0, "stack"));
    close(first.opacity, STILL_OPACITY[part], part);
    close(first.y, 0, part);
  }
  // Still whole a quarter of a second later (the hold).
  for (const part of parts) {
    const track = TRACKS.stack[part];
    close(sample(track, partPhase(track, 250 / CYCLE_MS.stack, "stack")).opacity, STILL_OPACITY[part], part);
  }
  // Every part goes through nothing once per cycle, and the loop is seamless.
  for (const part of parts) {
    const track = TRACKS.stack[part];
    const values = Array.from({ length: 101 }, (_, i) => sample(track, partPhase(track, i / 100, "stack")).opacity);
    assert.ok(Math.min(...values) < 0.05, part);
    close(values[0], values[100], part);
  }
});

test("phases wrap into 0…1", () => {
  for (const animation of ["stack", "flow"] as const)
    for (const part of parts)
      for (let t = 0; t < 1; t += 0.01) {
        const phase = partPhase(TRACKS[animation][part], t, animation);
        assert.ok(phase >= 0 && phase < 1, `${animation} ${part} ${t}: ${phase}`);
      }
});

test("reduced motion: the still mark – only 'normal' moves (also the system's Reduce Motion)", () => {
  assert.equal(markAnimation("normal", "stack"), "stack");
  assert.equal(markAnimation("normal", "flow"), "flow");
  for (const motion of ["reduced", "off", effectiveMotion("normal", true)] as const) {
    assert.equal(markAnimation(motion, "stack"), null, motion);
    assert.equal(markAnimation(motion, "flow"), null, motion);
  }
  assert.deepEqual(STILL_OPACITY, { plan: 1, l1: 0.72, l2: 0.42 });
});

test("the cover: stack at start-up at the splash's size, flow at every later load", () => {
  assert.equal(coverAnimation(false), "stack");
  assert.equal(coverAnimation(true), "flow");
  assert.match(src("app.config.ts"), new RegExp(`imageWidth: ${SPLASH_MARK_SIZE},`));
  const cover = src("src/screens/Connecting.tsx");
  assert.match(cover, /const wanted = coverAnimation\(started \|\| !!switchingTo\);/);
  assert.match(cover, /if \(visible && animation !== wanted\) setAnimation\(wanted\);/);
  assert.match(cover, /const size = startUp \? SPLASH_MARK_SIZE : 64;/);
  // The text stays the label, announced as progress; the mark is decoration.
  assert.match(cover, /accessibilityRole="progressbar"/);
  assert.match(cover, /const label = switchingTo \? t\("switchingTo"/);
  assert.match(cover, /useAnnounced\(visible && active && label\);/);
  assert.match(cover, /accessibilityLabel=\{label\}/);
  const shell = src("src/screens/Shell.tsx");
  assert.match(shell, /setConnecting\(false\);\s*\n\s*setStarted\(true\);/);
  assert.match(shell, /started=\{started\}\s+active=\{active\}/);
});

test("the mark: the web app's geometry, native-driver layers, no Reanimated", () => {
  const mark = src("src/mark.tsx");
  assert.match(mark, /viewBox="0 0 32 32"/);
  assert.match(mark, /<Rect width="32" height="32" rx="9"/);
  assert.match(mark, /stopColor="#4146e6"/);
  assert.match(mark, /stopColor="#6a3fe0"/);
  assert.match(mark, /"M16 6\.8 25\.2 11\.4 16 16 6\.8 11\.4Z"/);
  assert.match(mark, /l1: "M6\.8 16 16 20\.6 25\.2 16", l2: "M6\.8 20\.6 16 25\.2 25\.2 20\.6"/);
  assert.match(mark, /strokeWidth=\{2\.3\} strokeLinecap="round" strokeLinejoin="round"/);
  assert.match(mark, /useNativeDriver: true/);
  assert.match(mark, /importantForAccessibility="no-hide-descendants"/);
  assert.doesNotMatch(mark, /react-native-reanimated|lottie/);
  const pkg = JSON.parse(src("package.json"));
  const sdk = JSON.parse(src("node_modules/expo/bundledNativeModules.json"));
  assert.equal(pkg.dependencies["react-native-svg"], sdk["react-native-svg"], "the Expo SDK's version");
});
