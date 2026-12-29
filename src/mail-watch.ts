// New mail in the background ("Neue Mails im Hintergrund prüfen"):
// the page's mail client hands the app one account's IMAP sign-in, once,
// over the bridge (window.FlowplanApp.mailWatch, bridge-script.ts); the app
// keeps it on this device only (src/native/mail-watch.ts) and its background
// task asks the inbox for new mail (src/mail-imap.ts), shows sender and
// subject as a local notification and counts the unread on the app icon.
// The instance never sees any of it: the page has the sign-in from the
// person's end-to-end encrypted mail vault, the app talks to the mail
// server directly. Pure, for test/mail-watch.test.ts.
//
// The handover (the same shape as the desktop app's, flowplan-desktop):
//   { accountId, label, host, port, tls, user,
//     auth: { kind: "password", password }
//         | { kind: "oauth", refreshToken, tokenEndpoint, clientId, scope },
//     revision }
// revision: the page's hash of the rest, to see whether the app's copy is
// still current (status answers it back, never the secret).

export type WatchAuth =
  | { kind: "password"; password: string }
  | { kind: "oauth"; refreshToken: string; tokenEndpoint: string; clientId: string; scope: string };

export type WatchAccount = {
  accountId: string;
  label: string;
  host: string;
  port: number;
  tls: true;
  user: string;
  auth: WatchAuth;
  revision: string;
};

// Per profile: what the person's status in Flowplan says about "Nicht
// stören" (lib/chat-presence.ts OwnStatus in Flowplan), as the page last
// reported it.
export type Quiet = { dndUntil: number | null; quiet: { from: number; to: number; timeZone: string } | null };

export const ACCOUNT_ID = /^[a-z0-9]{1,32}$/;
export const MAX_WATCHED = 10;
// Where an OAuth refresh may go: the providers the mail client signs in with
// (lib/mail/oauth.ts in Flowplan).
export const TOKEN_HOSTS = ["login.microsoftonline.com", "oauth2.googleapis.com"];

const LOCAL_SUFFIXES = [".local", ".localhost", ".internal", ".lan", ".home", ".home.arpa", ".corp", ".intranet", ".private", ".test", ".invalid", ".example"];

// A host name the app may connect to: a DNS name with a dot, not a local
// one, and no IP literal (the module checks the resolved addresses again,
// modules/flowplan-mail).
export function hostAllowed(host: string): boolean {
  const name = host.toLowerCase().replace(/\.$/, "");
  if (!name || name.length > 253 || !name.includes(".")) return false;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(name)) return false;
  // IPv4 literals (and every all-numeric name); IPv6 never passes the pattern.
  if (/^[0-9.]+$/.test(name) || /\.\d+$/.test(name)) return false;
  if (name === "localhost" || LOCAL_SUFFIXES.some((suffix) => name.endsWith(suffix))) return false;
  return true;
}

export function tokenEndpointAllowed(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return parsed.protocol === "https:" && !parsed.port && !parsed.username && !parsed.password && TOKEN_HOSTS.includes(parsed.hostname) && !parsed.search && !parsed.hash;
}

const str = (value: unknown, max: number) => (typeof value === "string" && value.length <= max ? value : null);
const plain = (value: string) => !/[\x00-\x1f\x7f]/.test(value);

// The handover, checked: null for anything else.
export function parseWatchAccount(input: unknown): WatchAccount | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const accountId = str(raw.accountId, 32);
  const host = str(raw.host, 253);
  const user = str(raw.user, 320);
  const revision = str(raw.revision, 128);
  const label = typeof raw.label === "string" ? raw.label.replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, 80) : "";
  if (!accountId || !ACCOUNT_ID.test(accountId) || !host || !hostAllowed(host) || !user || !plain(user) || !revision || !/^[A-Za-z0-9_-]{8,128}$/.test(revision)) return null;
  // Implicit TLS on 993 only, as the mail client itself (lib/mail-app/accounts.ts in Flowplan).
  if (raw.port !== 993 || raw.tls !== true) return null;
  const auth = raw.auth as Record<string, unknown> | null;
  if (!auth || typeof auth !== "object") return null;
  let parsed: WatchAuth;
  if (auth.kind === "password") {
    const password = str(auth.password, 1024);
    if (!password || /[\r\n\x00]/.test(password)) return null;
    parsed = { kind: "password", password };
  } else if (auth.kind === "oauth") {
    const refreshToken = str(auth.refreshToken, 8192);
    const tokenEndpoint = str(auth.tokenEndpoint, 300);
    const clientId = str(auth.clientId, 200);
    const scope = str(auth.scope, 1000);
    if (!refreshToken || !plain(refreshToken) || !tokenEndpoint || !tokenEndpointAllowed(tokenEndpoint) || !clientId || !/^[A-Za-z0-9._-]+$/.test(clientId) || scope === null || !plain(scope)) return null;
    parsed = { kind: "oauth", refreshToken, tokenEndpoint, clientId, scope };
  } else return null;
  return { accountId, label, host: host.toLowerCase().replace(/\.$/, ""), port: 993, tls: true, user, auth: parsed, revision };
}

export function parseQuiet(input: unknown): Quiet | null {
  if (!input || typeof input !== "object") return null;
  const raw = input as Record<string, unknown>;
  const dndUntil = typeof raw.dndUntil === "number" && Number.isFinite(raw.dndUntil) && raw.dndUntil > 0 ? raw.dndUntil : null;
  let quiet: Quiet["quiet"] = null;
  const q = raw.quiet as Record<string, unknown> | null;
  if (q && typeof q === "object") {
    const minutes = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1439 ? v : null);
    const from = minutes(q.from),
      to = minutes(q.to);
    const timeZone = typeof q.timeZone === "string" && /^[A-Za-z0-9_+\-/]{1,64}$/.test(q.timeZone) ? q.timeZone : "UTC";
    if (from !== null && to !== null) quiet = { from, to, timeZone };
  }
  return { dndUntil, quiet };
}

// Minutes after midnight of `now` in `timeZone` (UTC when unknown).
export function localMinutes(now: number, timeZone: string) {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(now));
    const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0);
    const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
    return (hour % 24) * 60 + minute;
  } catch {
    const d = new Date(now);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  }
}

// "Nicht stören" now: by hand until a time, or in the quiet hours (from–to,
// across midnight when from > to) – as Flowplan decides it for push.
export function silenced(quiet: Quiet | null, now: number): boolean {
  if (!quiet) return false;
  if (quiet.dndUntil !== null && quiet.dndUntil > now) return true;
  const q = quiet.quiet;
  if (!q || q.from === q.to) return false;
  const m = localMinutes(now, q.timeZone);
  return q.from < q.to ? m >= q.from && m < q.to : m >= q.from || m < q.to;
}

// The mail in the page's mail client (lib/mail-app/route.ts in Flowplan):
// #mail/<account>/INBOX/<uid>.
export function mailPath(accountId: string, uid: number | null): string {
  if (!ACCOUNT_ID.test(accountId)) return "/#mail";
  return uid && Number.isInteger(uid) && uid > 0 ? `/#mail/${accountId}/INBOX/${uid}` : `/#mail/${accountId}/INBOX`;
}

// ---- What the app keeps ----

// Without the secret: the list (one entry per profile and account) and the
// last check. The secret has its own keychain item per entry.
export type WatchEntry = {
  profile: string;
  accountId: string;
  label: string;
  revision: string;
  state: { uidValidity: number; uidNext: number } | null;
  unseen: number;
  checkedAt: number | null;
  error: string | null;
};

export function parseEntries(raw: string | null): WatchEntry[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as unknown;
    if (!Array.isArray(list)) return [];
    const out: WatchEntry[] = [];
    for (const item of list.slice(0, 50)) {
      if (!item || typeof item !== "object") continue;
      const e = item as Record<string, unknown>;
      if (typeof e.profile !== "string" || !/^[a-z0-9]{1,32}$/.test(e.profile) || typeof e.accountId !== "string" || !ACCOUNT_ID.test(e.accountId)) continue;
      const s = e.state as Record<string, unknown> | null;
      const state = s && Number.isInteger(s.uidValidity) && Number.isInteger(s.uidNext) ? { uidValidity: s.uidValidity as number, uidNext: s.uidNext as number } : null;
      out.push({
        profile: e.profile,
        accountId: e.accountId,
        label: typeof e.label === "string" ? e.label.slice(0, 80) : "",
        revision: typeof e.revision === "string" ? e.revision.slice(0, 128) : "",
        state,
        unseen: Number.isInteger(e.unseen) && (e.unseen as number) >= 0 ? (e.unseen as number) : 0,
        checkedAt: typeof e.checkedAt === "number" ? e.checkedAt : null,
        error: typeof e.error === "string" ? e.error.slice(0, 40) : null,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export const secretKey = (profile: string, accountId: string) => `flowplan.mailWatch.${profile}.${accountId}`;

// The badge: unread in every watched inbox (added to the instance's own
// unread count, native/sync.ts).
export const mailUnread = (entries: WatchEntry[]) => entries.reduce((n, e) => n + (e.error === "auth" ? 0 : e.unseen), 0);

// What the page learns (status): per account of its profile only whether
// it is watched, the revision, when it was checked and what went wrong.
export function statusFor(entries: WatchEntry[], profile: string) {
  return entries
    .filter((e) => e.profile === profile)
    .map((e) => ({ accountId: e.accountId, revision: e.revision, checkedAt: e.checkedAt, error: e.error }));
}

export type MailNotice = { id: string; title: string; subtitle: string; body: string; path: string; profile: string };

// The notifications of one check of one account: the newest few one by one,
// the rest as one "n more".
export function plannedNotices(
  entry: Pick<WatchEntry, "profile" | "accountId" | "label">,
  result: { mails: { uid: number; from: string; subject: string }[]; newCount: number },
  texts: { noSubject: string; more: (count: number) => string; unknownSender: string },
  shown = 3,
): MailNotice[] {
  const out: MailNotice[] = [];
  for (const mail of result.mails.slice(0, shown))
    out.push({
      id: `mail-${entry.profile}-${entry.accountId}-${mail.uid}`,
      title: (mail.from || texts.unknownSender).slice(0, 120),
      subtitle: entry.label,
      body: (mail.subject || texts.noSubject).slice(0, 300),
      path: mailPath(entry.accountId, mail.uid),
      profile: entry.profile,
    });
  const rest = result.newCount - out.length;
  if (rest > 0)
    out.push({
      id: `mail-${entry.profile}-${entry.accountId}-more`,
      title: entry.label,
      subtitle: "",
      body: texts.more(rest),
      path: mailPath(entry.accountId, null),
      profile: entry.profile,
    });
  return out;
}

// The page's messages (bridge-script.ts → { type: "mailWatch", id, op, … }).
export type MailWatchCall =
  | { id: string; op: "status" }
  | { id: string; op: "watch"; account: WatchAccount }
  | { id: string; op: "unwatch"; accountId: string }
  | { id: string; op: "unwatchAll" }
  | { id: string; op: "quiet"; quiet: Quiet };

export function parseMailWatchCall(message: { id?: unknown; op?: unknown; account?: unknown; accountId?: unknown; quiet?: unknown }): MailWatchCall | null {
  const id = typeof message.id === "string" && /^[A-Za-z0-9#_-]{1,40}$/.test(message.id) ? message.id : null;
  if (!id) return null;
  switch (message.op) {
    case "status":
      return { id, op: "status" };
    case "unwatchAll":
      return { id, op: "unwatchAll" };
    case "unwatch":
      return typeof message.accountId === "string" && ACCOUNT_ID.test(message.accountId) ? { id, op: "unwatch", accountId: message.accountId } : null;
    case "watch": {
      const account = parseWatchAccount(message.account);
      return account ? { id, op: "watch", account } : null;
    }
    case "quiet": {
      const quiet = parseQuiet(message.quiet);
      return quiet ? { id, op: "quiet", quiet } : null;
    }
  }
  return null;
}

// The answer to the page: the event "flowplan:mail-watch" { id, ok, … }.
export function mailWatchScript(detail: Record<string, unknown>) {
  return `window.dispatchEvent(new CustomEvent("flowplan:mail-watch", { detail: ${JSON.stringify(detail).replace(/</g, "\\u003c")} })); true;`;
}
