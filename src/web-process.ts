// The web view's process ended (WKWebView's content process, Android's
// render process): what the window loads then. The system ends it to win
// back memory, mostly while the app is in the background: the same page
// comes back. A page that needs more memory than the device has would end it
// again and again, so ends in front of the person are counted: after the
// second within a minute the instance's start page loads instead, and if
// that ends too nothing loads by itself any more. In the background the page
// comes back only for a call, and once a minute at most: the system would
// take the memory again.
//
// Pure: the window (screens/Shell.tsx) feeds in the events and the time.
import { originOf } from "./server";

export const ENDS_WITHIN_MS = 60_000;
// iOS tells of an end in the background only once the app is back.
export const BACK_IN_FRONT_MS = 3000;

// again: the page that was open; start: the instance's start page, and the
// person hears why; stop: nothing, the person decides.
export type AfterEnd = "again" | "start" | "stop";

export class ProcessEnds {
  private ends: number[] = [];
  // Since when the app is in front (null: in the background).
  private since: number | null;
  // When the page last came back in the background.
  private away = -Infinity;

  // An app that starts is in front from the beginning.
  constructor(inFront = true) {
    this.since = inFront ? -Infinity : null;
  }

  front(inFront: boolean, at: number) {
    if (!inFront) this.since = null;
    else this.since ??= at;
  }

  ended(at: number): AfterEnd {
    if (this.since === null || at - this.since < BACK_IN_FRONT_MS) return "again";
    this.ends = [...this.ends.filter((end) => at - end < ENDS_WITHIN_MS), at];
    return this.ends.length === 1 ? "again" : this.ends.length === 2 ? "start" : "stop";
  }

  // For a call in the background: whether the page may come back now.
  mayLoadAway(at: number) {
    if (at - this.away < ENDS_WITHIN_MS) return false;
    this.away = at;
    return true;
  }

  // The person asked for the page once more.
  clear() {
    this.ends = [];
  }
}

// The address that brings the open page back into a new web view: only a
// page of the instance (not the identity provider's, nor an address of a
// sign-in that works once).
export function openPageOf(url: string, server: string): string | null {
  return originOf(url) === server && !new URL(url).pathname.startsWith("/api/") ? url : null;
}
