// A page to open once its instance is there: a link or a notification of
// another profile, a share, the quick action that started the app. It
// belongs to its profile: the page of the one being left must not take it.
// The window loads the instance at this address at once; only when that
// profile's page ended up elsewhere is it asked for again. Pure, so the
// tests run it in Node.
import { originOf } from "./server";

export type PendingPath = { profile: string; path: string };

export const pendingFor = (profile: string | null, path: string | null | undefined): PendingPath | null => (profile && path ? { profile, path } : null);
export const pathFor = (pending: PendingPath | null, profile: string): string | null => (pending && pending.profile === profile ? pending.path : null);

// The page the window reports: whose window it is, where it is, and whether
// it still loads (iOS reports a page's own history changes meanwhile; an
// address opened then gets lost).
export type LoadedPage = { profile: string; url: string; loading: boolean };

export function afterLoad(pending: PendingPath | null, page: LoadedPage, server: string): { pending: PendingPath | null; open: string | null } {
  const path = pathFor(pending, page.profile);
  if (path === null) return { pending, open: null };
  if (page.url === new URL(path, server).href) return { pending: null, open: null };
  return page.loading ? { pending, open: null } : { pending: null, open: path };
}

// An address of the instance the window is leaving: its last events arrive
// while the next one is about to load, and must neither count as its page
// nor go to the system browser as a foreign one. `before`: the instances
// left just now; `fading`: the next one has not started to load, so nothing
// but the old page can report.
export function ofLeftInstance(url: string, server: string, before: readonly (string | null)[], fading: boolean): boolean {
  const origin = originOf(url);
  if (origin === server) return false;
  return fading || (!!origin && before.includes(origin));
}
