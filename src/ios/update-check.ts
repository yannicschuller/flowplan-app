// The App Store update check's rules without React Native (test/ios-update.test.ts,
// src/ios-update.ts): the request to Apple's public lookup, what its answer
// must look like, when to ask again and whether a version is offered.
const DAY = 24 * 60 * 60 * 1000;

export type StoreRelease = { version: string; trackId: number; url: string };
// `skipped`: the store version the person said "Later" to; it and every
// older one stay quiet, only a newer one is offered again.
export type StoreCheckState = { at: number; skipped?: string };

const VERSION = /^\d+(\.\d+){0,3}$/;

// Apple's lookup for this app: only its bundle id and, when known, the
// store's country (two letters) – nothing about the person or the device.
export function lookupUrl(bundleId: string, country?: string | null) {
  const query = new URLSearchParams({ bundleId });
  if (country && /^[A-Za-z]{2}$/.test(country)) query.set("country", country.toLowerCase());
  return `https://itunes.apple.com/lookup?${query.toString()}`;
}

// The release of exactly this app in the answer, or null (not in that
// store, another app, something unexpected).
export function parseLookup(value: unknown, bundleId: string): StoreRelease | null {
  if (!value || typeof value !== "object") return null;
  const results = (value as { results?: unknown }).results;
  if (!Array.isArray(results)) return null;
  for (const result of results) {
    if (!result || typeof result !== "object") continue;
    const { bundleId: id, version, trackId, trackViewUrl } = result as Record<string, unknown>;
    if (id !== bundleId) continue;
    if (typeof version !== "string" || !VERSION.test(version)) return null;
    if (typeof trackId !== "number" || !Number.isInteger(trackId) || trackId <= 0) return null;
    let url = `https://apps.apple.com/app/id${trackId}`;
    if (typeof trackViewUrl === "string") {
      try {
        const parsed = new URL(trackViewUrl);
        if (parsed.protocol === "https:" && parsed.hostname === "apps.apple.com") url = parsed.toString();
      } catch {}
    }
    return { version, trackId, url };
  }
  return null;
}

// Semantic versions, numbers only ("1.2" = "1.2.0"); negative: a is older.
export function compareVersions(a: string, b: string) {
  const left = a.split(".").map((part) => Number(part) || 0);
  const right = b.split(".").map((part) => Number(part) || 0);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff) return diff < 0 ? -1 : 1;
  }
  return 0;
}

export function parseStoreCheck(raw: string | null): StoreCheckState {
  try {
    const value = JSON.parse(raw || "null") as StoreCheckState | null;
    if (value && typeof value.at === "number") return typeof value.skipped === "string" && VERSION.test(value.skipped) ? { at: value.at, skipped: value.skipped } : { at: value.at };
  } catch {}
  return { at: 0 };
}

// At most once a day.
export const storeCheckDue = (state: StoreCheckState, now: number) => now - state.at >= DAY;

// Whether to tell about `release`: newer than the installed version and
// newer than the one the person said "Later" to.
export function offerRelease(release: StoreRelease, installed: string, state: StoreCheckState) {
  if (!VERSION.test(installed) || compareVersions(release.version, installed) <= 0) return false;
  return !(state.skipped && compareVersions(release.version, state.skipped) <= 0);
}

// "Update": the App Store app's page of this app.
export const storeLink = (release: StoreRelease) => `itms-apps://apps.apple.com/app/id${release.trackId}`;
