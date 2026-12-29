// What the background mail check keeps on this device (src/mail-watch.ts):
// the list of watched inboxes with their last state, and per inbox its
// sign-in as an item of its own. Pure (the key-value store is passed in:
// the keychain / Keystore in src/native/mail-watch.ts, a Map in
// test/mail-watch.test.ts).
//
// The sign-in items are readable after the first unlock of the phone and
// never leave it (iOS: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, not in backups;
// Android: the Keystore without user authentication) – a background task
// cannot ask for Face ID or a fingerprint. That is the trade-off of this
// opt-in: anyone who can run code as the app on an unlocked-once phone can
// read them, unlike the vault in the page, which needs the passphrase.
import { MAX_WATCHED, parseEntries, parseQuiet, parseWatchAccount, secretKey, type Quiet, type WatchAccount, type WatchEntry } from "./mail-watch";

export type SecretStore = {
  // Throws when the item cannot be read now (iOS before the first unlock):
  // that is not "missing", and nothing is deleted or overwritten for it.
  get(key: string): string | null;
  // false: the store refused.
  set(key: string, value: string): boolean;
  remove(key: string): void;
};

// The device's store reads and writes at once but deletes in its own time:
// until then an item reads as gone, its content is overwritten right away,
// and what is written meanwhile is written again after the deletion.
export function secretStore(raw: { get(key: string): string | null; set(key: string, value: string): void; remove(key: string): Promise<void> }): SecretStore {
  const leaving = new Map<string, string | null>();
  return {
    get: (key) => (leaving.has(key) ? (leaving.get(key) ?? null) : raw.get(key)),
    set(key, value) {
      try {
        raw.set(key, value);
      } catch {
        return false;
      }
      if (leaving.has(key)) leaving.set(key, value);
      return true;
    },
    remove(key) {
      try {
        raw.set(key, "");
      } catch {}
      const underway = leaving.has(key);
      leaving.set(key, null);
      if (underway) return;
      void raw
        .remove(key)
        .catch(() => {})
        .then(() => {
          const value = leaving.get(key) ?? null;
          leaving.delete(key);
          if (value === null) return;
          try {
            raw.set(key, value);
          } catch {}
        });
    },
  };
}

const LIST = "flowplan.mailWatch";
const quietKey = (profile: string) => `flowplan.mailQuiet.${profile}`;

export class WatchStore {
  constructor(private kv: SecretStore) {}

  entries(): WatchEntry[] {
    return parseEntries(this.kv.get(LIST));
  }
  private save(entries: WatchEntry[]) {
    if (entries.length) return this.kv.set(LIST, JSON.stringify(entries));
    this.kv.remove(LIST);
    return true;
  }

  // null: there is none (any more).
  account(profile: string, accountId: string): WatchAccount | null {
    const raw = this.kv.get(secretKey(profile, accountId));
    if (!raw) return null;
    try {
      return parseWatchAccount(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  // Watches an inbox, or takes its new sign-in (same account again): the
  // state stays when only the sign-in changed.
  watch(profile: string, account: WatchAccount): "ok" | "limit" | "failed" {
    let entries: WatchEntry[];
    let previous: WatchAccount | null;
    try {
      entries = this.entries();
      previous = this.account(profile, account.accountId);
    } catch {
      return "failed";
    }
    const index = entries.findIndex((e) => e.profile === profile && e.accountId === account.accountId);
    if (index < 0 && entries.length >= MAX_WATCHED) return "limit";
    const before = index >= 0 ? entries[index] : null;
    // A new host or user starts afresh; only a new password or token keeps
    // the state.
    const sameServer = !!before && !!previous && previous.host === account.host && previous.user === account.user;
    if (!this.kv.set(secretKey(profile, account.accountId), JSON.stringify(account))) return "failed";
    const entry: WatchEntry = {
      profile,
      accountId: account.accountId,
      label: account.label,
      revision: account.revision,
      state: sameServer ? before!.state : null,
      unseen: sameServer ? before!.unseen : 0,
      checkedAt: before?.checkedAt ?? null,
      error: null,
    };
    if (index >= 0) entries[index] = entry;
    else entries.push(entry);
    if (!this.save(entries)) {
      // Not in the list: never checked, so its sign-in does not stay either.
      if (!before) this.kv.remove(secretKey(profile, account.accountId));
      return "failed";
    }
    return "ok";
  }
  // An OAuth refresh brought a new refresh token: the stored sign-in
  // follows (the revision stays the page's) – unless the page handed over
  // another one meanwhile.
  updateAuth(profile: string, accountId: string, revision: string, auth: WatchAccount["auth"]) {
    const account = this.account(profile, accountId);
    if (!account || account.revision !== revision) return;
    this.kv.set(secretKey(profile, accountId), JSON.stringify({ ...account, auth }));
  }

  unwatch(profile: string, accountId: string) {
    this.kv.remove(secretKey(profile, accountId));
    this.save(this.entries().filter((e) => !(e.profile === profile && e.accountId === accountId)));
  }

  // Signed out, profile removed, vault reset: everything of the profile.
  forgetProfile(profile: string) {
    const entries = this.entries();
    for (const e of entries) if (e.profile === profile) this.kv.remove(secretKey(e.profile, e.accountId));
    this.kv.remove(quietKey(profile));
    this.save(entries.filter((e) => e.profile !== profile));
  }

  // Profiles that no longer exist.
  keepProfiles(profiles: string[]) {
    for (const profile of new Set(this.entries().map((e) => e.profile))) if (!profiles.includes(profile)) this.forgetProfile(profile);
  }

  // The result of a check, if the entry is still there with the sign-in it
  // was checked with.
  record(profile: string, accountId: string, revision: string, patch: Partial<Pick<WatchEntry, "state" | "unseen" | "checkedAt" | "error">>) {
    const entries = this.entries();
    const entry = entries.find((e) => e.profile === profile && e.accountId === accountId && e.revision === revision);
    if (!entry) return false;
    Object.assign(entry, patch);
    return this.save(entries);
  }

  quiet(profile: string): Quiet | null {
    try {
      const raw = this.kv.get(quietKey(profile));
      if (!raw) return null;
      return parseQuiet(JSON.parse(raw));
    } catch {
      return null;
    }
  }
  setQuiet(profile: string, quiet: Quiet) {
    this.kv.set(quietKey(profile), JSON.stringify(quiet));
  }
}
