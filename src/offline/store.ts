// The offline copy of one profile's instance on the device (iOS): the
// caches the page fills through the bridge (lib/offline-store.ts in
// Flowplan; Cache Storage in a browser), kept as files in the app's
// container – modules/flowplan-native's FlowplanOfflineFiles writes them
// with "complete until first user authentication" protection, excluded from
// backups. Per profile one folder; removing the profile removes it.
//
//   <profile>/<cache>/index.json   key → status, headers, size, file
//   <profile>/<cache>/<sha256(key)>.b   the body
//
// The index is written after the body, so a body without an entry (an
// interrupted write) is removed the next time the cache is read, and an
// entry without its body is forgotten. It lists every entry, so it is not
// written for each of them (a copy of thousands would write mostly lists):
// after a second or INDEX_BATCH changes, and at once before the marker (which
// says what is stored), before a cache goes and when the app is left. What an
// end in between loses, the page stores again with its next refresh. Every
// write goes through src/offline/policy.ts.
import { DATA_CACHE, MARKER_KEY, SETTINGS_CACHE, base64Bytes, cacheKind, checkEntry, cleanKey, estimate, lookupAllowed, MAX_PROFILE, DISK_RESERVE, type Entry, type Refusal } from "./policy";

export interface OfflineFiles {
  // Paths are relative to the copies' folder; null: no such file.
  read(path: string): Promise<string | null>;
  write(path: string, base64: string): Promise<void>;
  readText(path: string): Promise<string | null>;
  writeText(path: string, text: string): Promise<void>;
  // A file or a folder with everything in it; missing is fine.
  remove(path: string): Promise<void>;
  // Names in a folder (none when it is missing).
  list(path: string): Promise<string[]>;
  // Free bytes on the device.
  available(): Promise<number>;
}

type Meta = { status: number; statusText: string; headers: [string, string][]; size: number; file: string; at: number };
type CacheState = {
  name: string;
  entries: Map<string, Meta>;
  // Of all entries together.
  bytes: number;
  // The index on the device is behind; by how many changes, and the timer
  // that writes it.
  dirty: boolean;
  changes: number;
  timer: ReturnType<typeof setTimeout> | null;
  writing: Promise<void> | null;
  removed: boolean;
  // Writes of one cache one after another.
  queue: Promise<unknown>;
};

const PROFILE = /^[a-z0-9]{1,32}$/;
const INDEX = "index.json";
export const INDEX_DELAY = 1000;
export const INDEX_BATCH = 50;

export type StoredEntry = Entry;
export type CopyState = {
  enabled: boolean;
  // The marker the page wrote (components/offline.ts OfflineMarker).
  marker: Record<string, unknown> | null;
  // The app's page is stored: the copy can be opened without a connection.
  page: boolean;
  bytes: number;
};

export class OfflineCopy {
  private caches = new Map<string, Promise<CacheState>>();
  // Every cache on the device, read once (usage()); later ones pass through cache().
  private everything: Promise<unknown> | null = null;
  // The app is being left: every change is written at once.
  private leaving = false;
  // The profile is gone: nothing is kept any more.
  private wiped = false;

  constructor(
    readonly profile: string,
    private files: OfflineFiles,
    private hash: (key: string) => Promise<string>,
    private now: () => number = Date.now,
  ) {
    if (!PROFILE.test(profile)) throw new Error("invalid profile");
  }

  private dir(name: string) {
    return `${this.profile}/${name}`;
  }

  private cache(name: string): Promise<CacheState> {
    let state = this.caches.get(name);
    if (!state) {
      state = this.load(name);
      this.caches.set(name, state);
    }
    return state;
  }

  private async load(name: string): Promise<CacheState> {
    const state: CacheState = { name, entries: new Map(), bytes: 0, dirty: false, changes: 0, timer: null, writing: null, removed: false, queue: Promise.resolve() };
    const listed = new Set(await this.files.list(this.dir(name)).catch(() => [] as string[]));
    let raw: { entries?: Record<string, Meta> } | null = null;
    try {
      raw = JSON.parse((await this.files.readText(`${this.dir(name)}/${INDEX}`)) || "null");
    } catch {}
    const kept = new Set<string>();
    for (const [key, meta] of Object.entries(raw?.entries || {})) {
      if (!meta || typeof meta.file !== "string" || !listed.has(meta.file) || cleanKey(key) !== key) continue;
      state.entries.set(key, meta);
      state.bytes += meta.size;
      kept.add(meta.file);
    }
    // Bodies of interrupted writes.
    for (const file of listed) if (file !== INDEX && !kept.has(file)) await this.files.remove(`${this.dir(name)}/${file}`).catch(() => {});
    return state;
  }

  // An entry in place of the one before (null: none any more).
  private change(state: CacheState, key: string, meta: Meta | null) {
    state.bytes += (meta?.size ?? 0) - (state.entries.get(key)?.size ?? 0);
    if (meta) state.entries.set(key, meta);
    else state.entries.delete(key);
    state.dirty = true;
    state.changes++;
  }

  // The index now, with every change so far; nothing to do when it is up to date.
  private async flush(state: CacheState): Promise<void> {
    if (state.timer) clearTimeout(state.timer);
    state.timer = null;
    while (!state.removed && (state.dirty || state.writing)) {
      state.writing ??= this.write(state).finally(() => {
        state.writing = null;
      });
      await state.writing;
    }
  }

  private async write(state: CacheState) {
    state.dirty = false;
    state.changes = 0;
    try {
      await this.files.writeText(`${this.dir(state.name)}/${INDEX}`, JSON.stringify({ v: 1, entries: Object.fromEntries(state.entries) }));
    } catch (error) {
      state.dirty = true;
      throw error;
    }
  }

  // The index soon, with the changes that follow; the marker's at once.
  private async flushSoon(state: CacheState): Promise<void> {
    if (this.leaving || state.changes >= INDEX_BATCH || cacheKind(state.name) === "settings") return this.flush(state);
    state.timer ??= setTimeout(() => void this.flush(state).catch(() => {}), INDEX_DELAY);
  }

  // Everything put so far stays, whatever happens to the app next.
  async save(): Promise<void> {
    await Promise.all([...this.caches.values()].map(async (state) => this.flush(await state)));
  }

  // The app goes to the background (it may be ended there without a word) or
  // is back.
  leave(leaving: boolean): Promise<void> {
    this.leaving = leaving;
    return leaving ? this.save() : Promise.resolve();
  }

  async names(): Promise<string[]> {
    const listed = await this.files.list(this.profile).catch(() => [] as string[]);
    return listed.filter((name) => cacheKind(name)).sort();
  }

  async keys(cache: string): Promise<string[]> {
    if (!cacheKind(cache)) return [];
    return [...(await this.cache(cache)).entries.keys()];
  }

  // Bytes of every entry, from the list: the page adds them up after each
  // refresh, and would read the whole copy for it.
  async sizes(cache: string): Promise<[string, number][]> {
    if (!cacheKind(cache)) return [];
    return [...(await this.cache(cache)).entries].map(([key, meta]) => [key, meta.size]);
  }

  async match(cache: string | null, key: string): Promise<Entry | null> {
    if (cache === null) {
      if (!lookupAllowed(key)) return null;
      // The current files first: the data and settings caches, then the
      // builds (newest names last – any holds the same bytes).
      for (const name of await this.names()) {
        const hit = await this.match(name, key);
        if (hit) return hit;
      }
      return null;
    }
    if (!cacheKind(cache) || cleanKey(key) !== key) return null;
    const state = await this.cache(cache);
    const meta = state.entries.get(key);
    if (!meta) return null;
    const body = await this.files.read(`${this.dir(cache)}/${meta.file}`).catch(() => null);
    if (body === null) {
      this.change(state, key, null);
      void this.flushSoon(state).catch(() => {});
      return null;
    }
    return { status: meta.status, statusText: meta.statusText, headers: meta.headers, body };
  }

  // Whether a key is stored, without reading its body.
  async has(cache: string | null, key: string): Promise<boolean> {
    if (cache === null) {
      if (!lookupAllowed(key)) return false;
      for (const name of await this.names()) if (await this.has(name, key)) return true;
      return false;
    }
    if (!cacheKind(cache) || cleanKey(key) !== key) return false;
    return (await this.cache(cache)).entries.has(key);
  }

  async usage(): Promise<number> {
    await (this.everything ??= this.names().then((names) => Promise.all(names.map((name) => this.cache(name)))));
    let total = 0;
    for (const state of this.caches.values()) total += (await state).bytes;
    return total;
  }

  async estimate() {
    return estimate(await this.usage(), await this.files.available().catch(() => 0));
  }

  // true when kept; otherwise why not.
  async put(cache: string, key: string, input: unknown): Promise<true | Refusal | "full"> {
    if (this.wiped) return "cache";
    const checked = checkEntry(cache, key, input);
    if ("refused" in checked) return checked.refused;
    const { entry } = checked;
    const size = base64Bytes(entry.body);
    const state = await this.cache(cache);
    const run = state.queue.then(async () => {
      // The marker says what is stored: never before the lists that hold it.
      if (cacheKind(cache) === "settings") await this.save();
      const previous = state.entries.get(key)?.size || 0;
      const usage = await this.usage();
      if (usage - previous + size > MAX_PROFILE) return "full" as const;
      if ((await this.files.available().catch(() => 0)) - size < DISK_RESERVE) return "full" as const;
      const file = `${await this.hash(key)}.b`;
      if (state.removed) {
        // Removed meanwhile: a fresh cache takes it.
        return this.put(cache, key, input);
      }
      await this.files.write(`${this.dir(cache)}/${file}`, entry.body);
      this.change(state, key, { status: entry.status, statusText: entry.statusText, headers: entry.headers, size, file, at: this.now() });
      await this.flushSoon(state);
      return true as const;
    });
    state.queue = run.catch(() => {});
    return run;
  }

  async delete(cache: string, key: string): Promise<boolean> {
    if (!cacheKind(cache) || cleanKey(key) !== key) return false;
    const state = await this.cache(cache);
    const run = state.queue.then(async () => {
      const meta = state.entries.get(key);
      if (!meta) return false;
      this.change(state, key, null);
      await this.flushSoon(state);
      await this.files.remove(`${this.dir(cache)}/${meta.file}`).catch(() => {});
      return true;
    });
    state.queue = run.catch(() => {});
    return run;
  }

  async remove(cache: string): Promise<boolean> {
    if (!cacheKind(cache)) return false;
    const existed = (await this.names()).includes(cache);
    // The files of an older build go once the new one's are all there: also in
    // its list. First, while the cache is still known: who asks for it during
    // the write would read it in again, with entries whose files go next.
    await this.save().catch(() => {});
    const state = this.caches.get(cache);
    this.caches.delete(cache);
    if (state) {
      const loaded = await state;
      loaded.removed = true;
      await loaded.writing?.catch(() => {});
    }
    await this.files.remove(this.dir(cache));
    return existed;
  }

  // Everything of this profile (the profile was removed or signed out).
  async wipe() {
    this.wiped = true;
    for (const state of this.caches.values()) (await state).removed = true;
    this.caches.clear();
    await this.files.remove(this.profile);
  }

  async state(): Promise<CopyState> {
    const markerEntry = await this.match(SETTINGS_CACHE, MARKER_KEY);
    let marker: Record<string, unknown> | null = null;
    try {
      marker = markerEntry ? (JSON.parse(atob(markerEntry.body)) as Record<string, unknown>) : null;
    } catch {}
    const page = (await this.keys(DATA_CACHE)).includes("/");
    return { enabled: !!marker, marker, page: !!marker && page, bytes: await this.usage() };
  }
}

// Removes a profile's copy without opening it (profile removed).
export async function wipeProfile(files: OfflineFiles, profile: string) {
  if (PROFILE.test(profile)) await files.remove(profile);
}
