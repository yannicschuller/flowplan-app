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

async function checkOne(deps: RunDeps, entry: WatchEntry, account: WatchAccount): Promise<CheckResult> {
  let auth: ImapAuth;
  if (account.auth.kind === "password") auth = { kind: "password", password: account.auth.password };
  else {
    const fresh = await refreshAccess(account.auth, deps.servers.get(entry.profile) ?? null, deps.fetch);
    if (fresh.refreshToken) deps.store.updateAuth(entry.profile, entry.accountId, { ...account.auth, refreshToken: fresh.refreshToken });
    auth = { kind: "oauth", accessToken: fresh.accessToken };
  }
  const transport = await deps.connect(account.host, account.port);
  return checkInbox(transport, { user: account.user, auth, state: entry.state });
}

let running: Promise<void> | null = null;

// notify false: only state and badge (the app is in front).
export function runMailCheck(deps: RunDeps, options: { notify: boolean }): Promise<void> {
  if (running) return running;
  running = run(deps, options).finally(() => {
    running = null;
  });
  return running;
}

async function run(deps: RunDeps, options: { notify: boolean }) {
  const { store } = deps;
  store.keepProfiles([...deps.servers.keys()]);
  const entries = store.entries();
  if (!entries.length) return;
  const timeout = deps.timeoutMs ?? 25_000;
  const notices: MailNotice[] = [];
  await Promise.all(
    entries.map(async (entry) => {
      const account = store.account(entry.profile, entry.accountId);
      if (!account) return store.unwatch(entry.profile, entry.accountId);
      try {
        const result = await withTimeout(checkOne(deps, entry, account), timeout);
        if (!store.record(entry.profile, entry.accountId, entry.revision, { state: result.state, unseen: result.unseen, checkedAt: deps.now(), error: null })) return;
        if (options.notify && deps.mayNotify && !silenced(store.quiet(entry.profile), deps.now())) notices.push(...plannedNotices(entry, result, deps.texts));
      } catch (error) {
        store.record(entry.profile, entry.accountId, entry.revision, { checkedAt: deps.now(), error: errorCode(error) });
      }
    }),
  );
  for (const notice of notices) await deps.notify(notice).catch(() => {});
  await deps.setBadge(mailUnread(store.entries())).catch(() => {});
}
