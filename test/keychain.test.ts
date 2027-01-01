// The app's start while the keychain cannot be read (src/store.ts,
// src/native/profiles-read.ts): the real store on a keychain that fails.
import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { load, show, stubs } from "./screen";
import { PROFILES_KEY, serializeProfiles, type ProfileState } from "../src/profiles";

// locked: nothing can be read, or only this item cannot.
const chain = { items: new Map<string, string>(), locked: false as boolean | string, writes: 0 };
let front = (_: string) => {};
const pins: number[] = [];
Object.assign(stubs, {
  "expo-secure-store": {
    AFTER_FIRST_UNLOCK: 1,
    getItem(key: string) {
      if (chain.locked === true || chain.locked === key) throw new Error("User interaction is not allowed.");
      return chain.items.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      chain.writes++;
      chain.items.set(key, value);
    },
    deleteItemAsync: async (key: string) => {
      chain.writes++;
      chain.items.delete(key);
    },
  },
  "expo-crypto": { getRandomBytes: (n: number) => new Uint8Array(n), randomUUID: () => "id" },
});
Object.assign(stubs["/modules/flowplan-native/src"], { setCertificatePins: (list: unknown[]) => void pins.push(list.length), inspectCertificate: async () => null });
(stubs["react-native"] as { AppState: unknown }).AppState = {
  currentState: "active",
  addEventListener: (_: string, heard: (state: string) => void) => {
    front = heard;
    return { remove: () => (front = () => {}) };
  },
};

const profile = { id: "a1", name: "Work", server: "https://plan.example" };
const stored = serializeProfiles({ profiles: [profile], active: "a1" });
type Store = { store: { profiles: () => ProfileState; profilesRead: () => boolean; setProfiles: (next: ProfileState) => void; server: () => string | null } };

// A new process: the modules anew, the keychain as it is.
function start() {
  const { store } = load("../src/store") as Store;
  const { useSharedState } = load("../src/windows") as typeof import("../src/windows");
  const { useProfilesRead, READ_AGAIN_MS: waits } = load("../src/native/profiles-read") as typeof import("../src/native/profiles-read");
  const open = () => show(() => ({ type: "start", props: { run: useProfilesRead(), shared: useSharedState("profiles", store.profiles) } }), {});
  const app = open();
  // As App.tsx saves them: in the keychain and for every window.
  const save = (next: ProfileState) => {
    store.setProfiles(next);
    (app.find("start").shared as [ProfileState, (next: ProfileState) => void])[1](next);
  };
  return { store, waits, app, save, open };
}
const run = (app: ReturnType<typeof start>["app"]) => app.find("start").run;

beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout"] });
  Object.assign(chain, { items: new Map([[PROFILES_KEY, stored]]), locked: false, writes: 0 });
});
afterEach(() => mock.timers.reset());

test("a keychain that answers: the app starts at once, once", async () => {
  const { app, store } = start();
  assert.equal(run(app), 0);
  front("active");
  await app.settle();
  assert.equal(run(app), 0);
  assert.equal(store.server(), profile.server);
});

test("not readable yet: nothing is written or kept, and the app starts with the profiles once they are there", async () => {
  chain.locked = true;
  const { app, store, waits } = start();
  assert.equal(run(app), null, "the splash screen stays");
  assert.deepEqual([store.profiles().profiles, store.profilesRead()], [[], false]);
  mock.timers.tick(waits[0]);
  await app.settle();
  assert.equal(run(app), null);
  chain.locked = false;
  mock.timers.tick(waits[1]);
  await app.settle();
  assert.equal(run(app), 0);
  assert.deepEqual(store.profiles().profiles, [profile]);
  assert.equal(chain.writes, 0);
  assert.equal(chain.items.get(PROFILES_KEY), stored);
});

test("never readable: the app starts without the list after some seconds, and anew when it comes back later", async () => {
  chain.locked = true;
  const { app, store, waits } = start();
  for (const wait of waits) {
    assert.equal(run(app), null);
    mock.timers.tick(wait);
    await app.settle();
  }
  assert.equal(run(app), 0);
  assert.equal(store.profilesRead(), false);
  assert.equal(chain.writes, 0);
  chain.locked = false;
  front("active");
  await app.settle();
  assert.equal(run(app), 1);
  assert.deepEqual(store.profiles().profiles, [profile]);
});

test("closed without the list and opened again in the same process: the profiles are there", async () => {
  chain.locked = true;
  const { app, store, waits, open } = start();
  for (const wait of waits) {
    mock.timers.tick(wait);
    await app.settle();
  }
  assert.equal(run(app), 0);
  chain.locked = false;
  const again = open();
  await again.settle();
  assert.equal(run(again), 0);
  assert.deepEqual((again.find("start").shared as [ProfileState])[0].profiles, [profile]);
  assert.equal(store.server(), profile.server);
  assert.equal(chain.items.get(PROFILES_KEY), stored);
});

test("an instance added without the list is kept, and nothing starts anew for it", async () => {
  chain.locked = true;
  chain.items.clear();
  const { app, store, waits, save } = start();
  for (const wait of waits) {
    mock.timers.tick(wait);
    await app.settle();
  }
  save({ profiles: [profile], active: "a1" });
  await app.settle();
  assert.equal(chain.items.get(PROFILES_KEY), stored);
  front("active");
  await app.settle();
  assert.equal(run(app), 0);
  assert.equal(store.server(), profile.server);
});

test("while the list cannot be read, no pinned certificate goes", () => {
  const pin = { origin: profile.server, host: "plan.example", sha256: "ab".repeat(32) };
  chain.items.set("flowplan.certificatePins", JSON.stringify([pin]));
  const { store } = load("../src/store") as Store;
  const { syncCertificatePins } = load("../src/certs/review") as typeof import("../src/certs/review");
  chain.locked = PROFILES_KEY;
  assert.equal(store.profilesRead(), false);
  syncCertificatePins([]);
  assert.deepEqual([pins.at(-1), chain.writes], [1, 0]);
  // Known, and the profile is gone: its pin goes too.
  chain.locked = false;
  assert.equal(store.profilesRead(), true);
  syncCertificatePins([]);
  assert.deepEqual([pins.at(-1), chain.items.has("flowplan.certificatePins")], [0, false]);
});

test("a refresh that cannot read the keychain takes nothing for signed out", async () => {
  const none = () => {};
  const badges: number[] = [];
  Object.assign(stubs, {
    "expo-constants": { default: { expoConfig: { extra: {} } } },
    "expo-notifications": { setBadgeCountAsync: async (count: number) => void badges.push(count) },
    "react-native-android-widget": { requestWidgetUpdate: async () => {} },
    "./mail-watch": { forgetMailWatches: none, watchedMailUnread: () => 0 },
    "../widgets/android": { renderAdminLive: none, renderAdminStatus: none, renderAdminStorage: none, renderInbox: none, renderTasks: none },
    "./actions": { setQuickActions: none },
    "../android/shortcuts": { syncShortcuts: none },
    "./suite": { clearSuiteAnswers: none, connection: () => null, refreshSuite: async () => {}, timeZone: () => "UTC" },
    "./push": { http: none },
    "./widget-push": { leaveWidgetPush: none, syncWidgetPush: none },
    "./spotlight": { syncSpotlight: none },
    "./local-reminders": { syncLocalReminders: none },
    "./live-push": { endLiveActivity: none, watchLiveActivity: none },
    "./wear": { watchCopies: none },
  });
  Object.assign(stubs["/modules/flowplan-native/src"], { addTimerStopListener: none, hideTimer: none, setTimerStopTexts: none, setTimerTile: none, showTimer: none });
  const token = "flowplan.profile.a1.deviceToken";
  chain.items.set(token, "fpd_1");
  chain.locked = true;
  load("../src/store", "android");
  const { refresh } = load("../src/native/sync", "android") as typeof import("../src/native/sync");
  assert.deepEqual(await refresh(), { failed: true });
  assert.deepEqual([badges, chain.writes], [[], 0]);
  // The list again, its token not yet: it stays where it is.
  chain.locked = token;
  await refresh();
  assert.equal(chain.items.get(token), "fpd_1");
});

test("everything that cleans up by the list of profiles waits until it is known", () => {
  const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8");
  for (const [path, name] of [["native/push.ts", "cleanUpPushKeys"], ["native/watch.ts", "syncWatch"], ["native/suite.ts", "syncWidgetSession"]])
    assert.match(read(path), new RegExp(`export function ${name}\\(\\) \\{\\n  if \\([^\\n]*!store\\.profilesRead\\(\\)\\) return`), name);
  const app = read("App.tsx");
  assert.match(app, /if \(store\.profilesRead\(\)\) void wipeOrphanCopies\(/);
  assert.match(app, /if \(store\.profilesRead\(\)\) syncIntentProfiles\(profiles\);/);
});
