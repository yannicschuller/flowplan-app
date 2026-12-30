// Links to a page of an instance, from outside the app (flowplan#972):
//
// - flowplan://open?url=<https address> – Flowplan's "In der App öffnen"
//   in a browser (lib/open-in-app.ts there), for any instance, hosted or
//   self-hosted;
// - https://app.flowplan.org/#page=… itself – a Universal Link (iOS) or a
//   verified App Link (Android) of the hosts this build claims
//   (src/app-link-hosts.js, app.config.ts extra.appLinkHosts).
//
// Either opens in the profile of its instance (the active one when it is
// on that instance, else the first). An instance without a profile is
// never opened on its own: the app asks whether to add it (or to open the
// link in the browser). Only https addresses of pages – no credentials, no
// /api/, no /.well-known/, nothing on a host the build does not claim for
// the second form.
import { safePath } from "./navigation";
import { findByServer, type ProfileState } from "./profiles";

const MAX_LENGTH = 4000;

export type OpenLinkTarget =
  | { kind: "profile"; profileId: string; path: string }
  | { kind: "unknown"; origin: string; url: string; path: string };

// The https address a link stands for, or null.
export function linkedAddress(link: string, hosts: readonly string[]): string | null {
  if (typeof link !== "string" || !link || link.length > MAX_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol === "flowplan:") {
    if (url.hostname !== "open") return null;
    const address = url.searchParams.get("url");
    return address && address.length <= MAX_LENGTH ? address : null;
  }
  if (url.protocol === "https:" && hosts.includes(url.hostname.toLowerCase()) && !url.port) return url.href;
  return null;
}

export function openLinkTarget(link: string, profiles: ProfileState, hosts: readonly string[]): OpenLinkTarget | null {
  const address = linkedAddress(link, hosts);
  if (!address) return null;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const path = safePath(`${url.pathname}${url.search}${url.hash}`);
  if (!path || path.startsWith("/api/") || path.startsWith("/.well-known/")) return null;
  const active = profiles.profiles.find((p) => p.id === profiles.active && p.server === url.origin);
  const profile = active ?? profiles.profiles.find((p) => p.server === url.origin);
  if (profile) return { kind: "profile", profileId: profile.id, path };
  return { kind: "unknown", origin: url.origin, url: url.href, path };
}

// A link in a page of one instance to another one (a chat message, a
// document): the profile of exactly that origin – scheme, host and port,
// also plain http, which the profile was set up with – and the page there.
// Only the app itself ("/", as APP_LINK_PATHS); shared pages, files and
// anything without a profile (null) stay the browser's. Nothing but the path
// goes along: the profile has its own session.
export function linkedProfile(link: string, profiles: ProfileState): { profileId: string; path: string } | null {
  if (typeof link !== "string" || link.length > MAX_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.pathname !== "/") return null;
  const profile = findByServer(profiles, url.origin);
  const path = safePath(`${url.pathname}${url.search}${url.hash}`);
  return profile && path ? { profileId: profile.id, path } : null;
}
