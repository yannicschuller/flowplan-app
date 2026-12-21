// Apple's "Rate this app" prompt (SKStoreReviewController / AppStore.requestReview)
// without React Native: when the app may ask (src/ios-review.ts asks,
// test/ios-review.test.ts). Only on this device, nothing goes to any server.
//
// The app asks rarely and only at a good moment: used on at least 5
// different days, the first start at least 14 days ago, at most once in 120
// days and never twice for the same app version; and only after a while of
// working in the instance's live page (src/ios-review.ts: two minutes in
// front, signed in, online, no error, no lock, no other question). Apple
// shows the prompt at most three times a year anyway and may show nothing.
const DAY = 24 * 60 * 60 * 1000;

export const MIN_DAYS_USED = 5;
export const MIN_AGE = 14 * DAY;
export const ASK_AGAIN_AFTER = 120 * DAY;
// How long the live page is in front before the app may ask.
export const ACTIVE_BEFORE_ASKING = 2 * 60 * 1000;

// Flowplan in the App Store (README: "download on the App Store").
export const APP_STORE_ID = "6825801344";
// Settings → "Rate Flowplan": the App Store's "Write a Review" page of the app.
export const WRITE_REVIEW_URL = `itms-apps://apps.apple.com/app/id${APP_STORE_ID}?action=write-review`;
export const WRITE_REVIEW_WEB_URL = `https://apps.apple.com/app/id${APP_STORE_ID}?action=write-review`;

// `first`: the first use the app counted; `days`: on how many different
// local days it was used; `lastDay`: the last of them (YYYY-MM-DD);
// `askedAt` and `askedVersion`: the last time the app asked, and for which
// version.
export type ReviewState = { first: number; days: number; lastDay: string; askedAt: number; askedVersion: string | null };

export const EMPTY: ReviewState = { first: 0, days: 0, lastDay: "", askedAt: 0, askedVersion: null };

const VERSION = /^\d+(\.\d+){0,3}$/;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const time = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

export function parseReviewState(raw: string | null): ReviewState {
  try {
    const value = JSON.parse(raw || "null") as Record<string, unknown> | null;
    if (!value || typeof value !== "object") return { ...EMPTY };
    const days = typeof value.days === "number" && Number.isInteger(value.days) && value.days > 0 ? value.days : 0;
    return {
      first: time(value.first),
      days,
      lastDay: typeof value.lastDay === "string" && DAY_KEY.test(value.lastDay) ? value.lastDay : "",
      askedAt: time(value.askedAt),
      askedVersion: typeof value.askedVersion === "string" && VERSION.test(value.askedVersion) ? value.askedVersion : null,
    };
  } catch {
    return { ...EMPTY };
  }
}

// The device's local day of `now` (a day starts at midnight where the person is).
export function dayKey(now: number) {
  const date = new Date(now);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// The app was used at `now`: the first use is remembered, every new local
// day counts once. The same state (the same object) when nothing changed.
export function recordUse(state: ReviewState, now: number): ReviewState {
  const day = dayKey(now);
  if (state.first && state.lastDay === day) return state;
  return { ...state, first: state.first || now, days: state.lastDay === day ? state.days : state.days + 1, lastDay: day };
}

// Whether the app may ask now, for the installed `version`. The moment
// (live page, online, nothing else on the screen) is the caller's.
export function reviewDue(state: ReviewState, now: number, version: string | null | undefined) {
  if (!version || !VERSION.test(version)) return false;
  if (!state.first || state.days < MIN_DAYS_USED || now - state.first < MIN_AGE) return false;
  if (state.askedVersion === version) return false;
  return !state.askedAt || now - state.askedAt >= ASK_AGAIN_AFTER;
}

// Asked (whether Apple showed the prompt or not: it never says).
export const markAsked = (state: ReviewState, now: number, version: string): ReviewState => ({ ...state, askedAt: now, askedVersion: version });
