// The Flowplan mark as a loading animation (flowplan#851): the mark itself
// stays as it is, only its three parts move – the plan on top and the two
// layers beneath it (src/mark.tsx draws them).
//
//   stack – at start-up, right after the native splash: the plan settles
//           from 5 px (of 32) above while it fades in, the two layers rise
//           one after the other to their opacities, a short hold, all fade
//           out, again. Cycle 1.6 s × 1.6.
//   flow  – while the instance's page loads again (a profile switch, a
//           reload): the two layers light up one after the other, the plan
//           stays still. Cycle 1.6 s.
//   still – the mark as on the splash: the system's "Reduce motion" or the
//           person's "Animations" other than "normal" (src/motion.ts).
//
// The values are those of the approved web reference (CSS keyframes with
// animation-delay); here every part reads its own phase of one looping
// clock, so the delays become phase offsets. Pure – the component maps the
// keyframes onto Animated interpolations.
import type { Motion } from "./motion";

export type MarkAnimation = "stack" | "flow";
export type MarkPart = "plan" | "l1" | "l2";

// The layers' opacities in the still mark (components/brand-mark.tsx of
// the web app).
export const STILL_OPACITY: Record<MarkPart, number> = { plan: 1, l1: 0.72, l2: 0.42 };

const BASE_MS = 1600;
export const CYCLE_MS: Record<MarkAnimation, number> = { stack: BASE_MS * 1.6, flow: BASE_MS };

// CSS timing functions as cubic Bézier control points.
export type Bezier = readonly [number, number, number, number];
export const EASE_OUT: Bezier = [0, 0, 0.58, 1];
export const EASE_IN_OUT: Bezier = [0.42, 0, 0.58, 1];
export const SETTLE: Bezier = [0.2, 0.8, 0.2, 1];

// One keyframe track: at (0…1 of the part's own cycle), opacity and the
// vertical offset in units of the 32-unit viewBox (negative: above).
export type Track = {
  at: readonly number[];
  opacity: readonly number[];
  y: readonly number[];
  easing: Bezier;
  // When the part's cycle starts, as a fraction of the whole cycle.
  delay: number;
};

const rise = (to: number, delay: number): Track => ({
  at: [0, 0.08, 0.26, 0.78, 1],
  opacity: [0, 0, to, to, 0],
  y: [-3, -3, 0, 0, 0],
  easing: EASE_OUT,
  delay,
});

const pulse = (delay: number): Track => ({
  at: [0, 0.35, 1],
  opacity: [0.25, 1, 0.25],
  y: [0, 0, 0],
  easing: EASE_IN_OUT,
  delay,
});

const still = (part: MarkPart): Track => ({ at: [0, 1], opacity: [STILL_OPACITY[part], STILL_OPACITY[part]], y: [0, 0], easing: EASE_IN_OUT, delay: 0 });

export const TRACKS: Record<MarkAnimation, Record<MarkPart, Track>> = {
  stack: {
    plan: { at: [0, 0.18, 0.78, 1], opacity: [0, 1, 1, 0], y: [-5, 0, 0, 0], easing: SETTLE, delay: 0 },
    // animation-delay: --dur × .18 and × .36 of a cycle of --dur × 1.6.
    l1: rise(STILL_OPACITY.l1, 0.18 / 1.6),
    l2: rise(STILL_OPACITY.l2, 0.36 / 1.6),
  },
  flow: { plan: still("plan"), l1: pulse(0), l2: pulse(0.22) },
};

// Where the clock starts. The splash shows the whole, still mark, so
// "stack" starts at the moment its last layer has risen: the first frame is
// the splash, and the hold leads into the first fade – no blink at the
// hand-over. "flow" starts at the beginning.
export function startPhase(animation: MarkAnimation): number {
  if (animation === "flow") return 0;
  const l2 = TRACKS.stack.l2;
  return l2.delay + l2.at[2];
}

// The phase a part is in when the clock (0…1, looping) is at `clock`.
export function partPhase(track: Track, clock: number, animation: MarkAnimation): number {
  const phase = (clock + startPhase(animation) - track.delay) % 1;
  return phase < 0 ? phase + 1 : phase;
}

// Linear between keyframes (the component eases each segment like CSS).
export function sample(track: Track, phase: number): { opacity: number; y: number } {
  const { at } = track;
  for (let i = 1; i < at.length; i++) {
    if (phase <= at[i]) {
      const span = at[i] - at[i - 1];
      const f = span > 0 ? (phase - at[i - 1]) / span : 1;
      return {
        opacity: track.opacity[i - 1] + (track.opacity[i] - track.opacity[i - 1]) * f,
        y: track.y[i - 1] + (track.y[i] - track.y[i - 1]) * f,
      };
    }
  }
  return { opacity: track.opacity[at.length - 1], y: track.y[at.length - 1] };
}

// Which animation shows: only with "normal" motion – with "reduced" (short
// fades only) and "off" (also the system's Reduce Motion) the still mark.
export function markAnimation(motion: Motion, wanted: MarkAnimation): MarkAnimation | null {
  return motion === "normal" ? wanted : null;
}

// The "Connecting" cover (screens/Connecting.tsx): "stack" while the app
// starts and connects to its instance for the first time; every later
// load of the window (another profile, a new attempt, a crashed web view)
// "flow".
export function coverAnimation(started: boolean): MarkAnimation {
  return started ? "flow" : "stack";
}

// The splash's mark (app.config.ts: expo-splash-screen imageWidth) – the
// cover shows the mark at this size at start-up so the hand-over is seamless.
export const SPLASH_MARK_SIZE = 112;
