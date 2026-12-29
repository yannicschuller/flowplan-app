// One run of the background mail check (src/mail-watch.ts): every watched
// inbox at once, each within its own time, then the notifications and the
// badge. The device's pieces are passed in (src/native/mail-watch.ts; fakes
// in test/mail-watch.test.ts).
import { checkInbox, ImapError, type CheckResult, type ImapAuth, type MailTransport } from "./mail-imap";
import { mailUnread, plannedNotices, silenced, type MailNotice, type WatchAccount, type WatchAuth, type WatchEntry } from "./mail-watch";
import type { WatchStore } from "./mail-watch-store";

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export type RunDeps = {
  store: WatchStore;
  // The instance's address of each profile (an OAuth refresh is sent with
  // it as Origin: Microsoft binds the refresh tokens of single-page apps
  // to the origin they were issued to).
  servers: Map<string, string>;
  connect(host: string, port: number): Promise<MailTransport>;
  fetch: FetchLike;
  now(): number;
  texts: { noSubject: string; more: (count: number) => string; unknownSender: string };
  // Whether notifications may show at all (permission).
  mayNotify: boolean;
  notify(notice: MailNotice): Promise<void>;
  setBadge(mailUnread: number): Promise<void>;
  timeoutMs?: number;
};

export class OAuthRefreshError extends Error {
  constructor(readonly permanent: boolean) {
    super(permanent ? "invalid_grant" : "token");
  }
}

// A fresh access token for an OAuth account (and the refresh token the
// provider rotated to, if any).
export async function refreshAccess(auth: Extract<WatchAuth, { kind: "oauth" }>, origin: string | null, send: FetchLike): Promise<{ accessToken: string; refreshToken: string | null }> {
  const body = new URLSearchParams({ grant_type: "refresh_token", client_id: auth.clientId, refresh_token: auth.refreshToken, ...(auth.scope ? { scope: auth.scope } : {}) }).toString();
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
  if (origin) headers.Origin = origin;
  let response: Awaited<ReturnType<FetchLike>>;
  try {
    response = await send(auth.tokenEndpoint, { method: "POST", headers, body });
  } catch {
    throw new OAuthRefreshError(false);
  }
  let data: Record<string, unknown> = {};
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {}
  if (!response.ok || typeof data.access_token !== "string") throw new OAuthRefreshError(data.error === "invalid_grant" || data.error === "invalid_client" || data.error === "unauthorized_client");
  return { accessToken: data.access_token, refreshToken: typeof data.refresh_token === "string" && data.refresh_token !== auth.refreshToken ? data.refresh_token : null };
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export const errorCode = (error: unknown): string => {
  if (error instanceof OAuthRefreshError) return error.permanent ? "auth" : "network";
  if (error instanceof ImapError) return error.code === "auth" ? "auth" : error.code === "closed" ? "network" : "protocol";
  const code = (error as { code?: unknown })?.code;
  if (code === "ERR_MAIL_HOST_PRIVATE") return "host";
  if (code === "ERR_MAIL_CERTIFICATE") return "certificate";
  return "network";
};

// A check whose time is up: its connection is closed, also one that opens
// only afterwards.
type Attempt = { over: boolean; transport: MailTransport | null };

async function checkOne(deps: RunDeps, entry: WatchEntry, account: WatchAccount, attempt: Attempt): Promise<CheckResult> {
  let auth: ImapAuth;
  if (account.auth.kind === "password") auth = { kind: "password", password: account.auth.password };
  else {
    const fresh = await refreshAccess(account.auth, deps.servers.get(entry.profile) ?? null, deps.fetch);
    if (fresh.refreshToken) deps.store.updateAuth(entry.profile, entry.accountId, account.revision, { ...account.auth, refreshToken: fresh.refreshToken });
    auth = { kind: "oauth", accessToken: fresh.accessToken };
  }
  if (attempt.over) throw new Error("timeout");
  const transport = await deps.connect(account.host, account.port);
  attempt.transport = transport;
  if (attempt.over) {
    transport.close();
    throw new Error("timeout");
  }
  return checkInbox(transport, { user: account.user, auth, state: entry.state });
}

// After a refused sign-in the next try waits this long, unless the page hands
// over a new one (that clears the error): a wrong password every 15 minutes
// would get the mailbox or the address blocked at the provider.
export const REFUSED_PAUSE = 6 * 60 * 60_000;

const TIMEOUT = 25_000;
let running: { done: Promise<void>; since: number; notify: boolean } | null = null;

// One run at a time. notify false: only state and badge (the app is in
// front); a caller who wants notifications joins with that. A run the system
// put to sleep with the app is over by now: another one follows it.
export function runMailCheck(deps: RunDeps, options: { notify: boolean }): Promise<void> {
  if (running) {
    if (options.notify) running.notify = true;
    const asleep = deps.now() - running.since > 2 * (deps.timeoutMs ?? TIMEOUT);
    return asleep ? running.done.catch(() => {}).then(() => runMailCheck(deps, options)) : running.done;
  }
  const current = { done: Promise.resolve(), since: deps.now(), notify: options.notify };
  running = current;
  current.done = run(deps, current).finally(() => {
    if (running === current) running = null;
  });
  return current.done;
}

async function run(deps: RunDeps, options: { notify: boolean }) {
  const { store } = deps;
  // No profile known: more likely unreadable now than all gone (a removed
  // profile takes its inboxes along itself).
  if (!deps.servers.size) return;
  store.keepProfiles([...deps.servers.keys()]);
  const entries = store.entries();
  if (!entries.length) return;
  const timeout = deps.timeoutMs ?? TIMEOUT;
  const notices: MailNotice[] = [];
  await Promise.all(
    entries.map(async (entry) => {
      if (entry.error === "auth" && entry.checkedAt !== null && deps.now() - entry.checkedAt < REFUSED_PAUSE && deps.now() >= entry.checkedAt) return;
      let account: WatchAccount | null;
      try {
        account = store.account(entry.profile, entry.accountId);
      } catch {
        // Not readable now: next time.
        return;
      }
      if (!account) return store.unwatch(entry.profile, entry.accountId);
      const attempt: Attempt = { over: false, transport: null };
      try {
        const result = await withTimeout(checkOne(deps, entry, account, attempt), timeout);
        if (!store.record(entry.profile, entry.accountId, entry.revision, { state: result.state, unseen: result.unseen, checkedAt: deps.now(), error: null })) return;
        if (options.notify && deps.mayNotify && !silenced(store.quiet(entry.profile), deps.now())) notices.push(...plannedNotices(entry, result, deps.texts));
      } catch (error) {
        attempt.over = true;
        attempt.transport?.close();
        try {
          store.record(entry.profile, entry.accountId, entry.revision, { checkedAt: deps.now(), error: errorCode(error) });
        } catch {}
      }
    }),
  );
  for (const notice of notices) await deps.notify(notice).catch(() => {});
  await deps.setBadge(mailUnread(store.entries())).catch(() => {});
}
