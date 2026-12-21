import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { bridgeScript, parsePageMessage } from "../src/bridge-script";
import { keyCommandsFrom } from "../src/ipad";
import { decide, navigationState } from "../src/navigation";
import { mayOpenSwitcher, SWITCHER_ACTION, SWITCHER_LINK, SWITCHER_PAUSE_MS, switcherChoice, switcherRequest, withSwitcherCommand } from "../src/profile-picker";
import { addProfile, type ProfileState } from "../src/profiles";
import { shortcutList } from "../src/android/shortcut-list";
import { t, setLocale } from "../src/i18n";

// The profile switcher: Flowplan's "Instanz wechseln …" and the long press
// on the account row (window.FlowplanApp.openProfileSwitcher), the icon's
// quick action and ⇧⌘P open the app's own sheet of its profiles. The page
// asks with nothing and hears nothing back.
const server = "https://flowplan.example.com";
const token = "tokentokentokentokentoken";

function runBridge(options: { origin?: string; top?: boolean; switcherToken?: string } = {}) {
  const posted: unknown[] = [];
  const page: Record<string, unknown> = {
    location: { origin: options.origin ?? server, pathname: "/", search: "", hash: "#home" },
    ReactNativeWebView: { postMessage: (data: string) => posted.push(parsePageMessage(data)) },
    addEventListener: () => {},
    navigator: {},
    document: { documentElement: {}, head: { append() {} }, body: null, createElement: () => ({}), querySelector: () => null },
    getComputedStyle: () => ({ backgroundColor: "" }),
    matchMedia: () => ({ addEventListener() {} }),
    requestAnimationFrame: () => 1,
    MutationObserver: class {
      observe() {}
    },
    innerWidth: 400,
    innerHeight: 800,
  };
  page.window = page;
  page.top = options.top === false ? {} : page;
  page.origin = options.origin ?? server;
  vm.runInNewContext(bridgeScript({ server, platform: "ios", version: "1.1.0", switcherToken: options.switcherToken }), page);
  return { app: page.FlowplanApp as { openProfileSwitcher?: (...args: unknown[]) => unknown } | undefined, posted };
}

test("the bridge offers openProfileSwitcher on the instance's top frame only: no data in, nothing out, the token kept inside", () => {
  const { app, posted } = runBridge({ switcherToken: token });
  assert.equal(typeof app?.openProfileSwitcher, "function");
  // Whatever the page passes, the message carries the type and the token only.
  assert.equal(app!.openProfileSwitcher!({ profiles: "please" }, "x"), undefined);
  assert.deepEqual(posted, [{ type: "openProfileSwitcher", token }]);
  assert.equal(switcherRequest(posted[0], token), true);
  // The function's text does not show the token.
  assert.doesNotMatch(String(app!.openProfileSwitcher), new RegExp(token));
  // Another origin, a frame below the top, or a window without a token: no function.
  assert.equal(runBridge({ origin: "https://evil.example", switcherToken: token }).app, undefined);
  assert.equal(runBridge({ top: false, switcherToken: token }).app, undefined);
  assert.equal(runBridge().app?.openProfileSwitcher, undefined);
  for (const platform of ["ios", "android"] as const) assert.match(bridgeScript({ server, platform, version: "1", switcherToken: token }), /openProfileSwitcher: \(\) => \{ post\(\{ type: "openProfileSwitcher", token: switcherToken \}\); \}/);
});

test("switcherRequest: only the top frame's bridge, with its token", () => {
  assert.equal(switcherRequest({ type: "openProfileSwitcher", token }, token), true);
  // A frame posting to the app itself does not know the token.
  for (const message of [{ type: "openProfileSwitcher" }, { type: "openProfileSwitcher", token: "guess" }, { type: "openProfileSwitcher", token: 1 }, { type: "openProfiles", token }, null, "openProfileSwitcher"])
    assert.equal(switcherRequest(message, token), false, JSON.stringify(message));
  // A missing or short token of the window never matches.
  assert.equal(switcherRequest({ type: "openProfileSwitcher", token: "" }, ""), false);
  assert.equal(switcherRequest({ type: "openProfileSwitcher", token: "short" }, "short"), false);
});

test("one sheet at a time; the page's requests only in front and not right after closing", () => {
  const now = 100_000;
  const base = { open: false, front: true, closedAt: 0, now, fromPage: true };
  assert.equal(mayOpenSwitcher(base), true);
  assert.equal(mayOpenSwitcher({ ...base, open: true }), false, "one at a time");
  assert.equal(mayOpenSwitcher({ ...base, open: true, fromPage: false }), false, "one at a time, also for the app's own ways");
  assert.equal(mayOpenSwitcher({ ...base, front: false }), false, "setup, settings or the lock over the window");
  assert.equal(mayOpenSwitcher({ ...base, closedAt: now - 100 }), false, "just closed: the page cannot keep it open");
  assert.equal(mayOpenSwitcher({ ...base, closedAt: now - SWITCHER_PAUSE_MS }), true);
  assert.equal(mayOpenSwitcher({ ...base, closedAt: now + 60_000 }), true, "a clock set back blocks nothing");
  // Quick action and ⇧⌘P: at once, also over the settings.
  assert.equal(mayOpenSwitcher({ ...base, front: false, closedAt: now - 1, fromPage: false }), true);
});

test("a tap switches to another profile; the active one, or one gone meanwhile, only closes", () => {
  let state: ProfileState = { profiles: [], active: null };
  state = addProfile(state, { server: "https://a.example", name: "Work" }, "work").state;
  state = addProfile(state, { server: "https://b.example", name: "Private" }, "private").state;
  assert.equal(state.active, "private");
  assert.deepEqual(switcherChoice(state, "work"), { switchTo: "work" });
  assert.equal(switcherChoice(state, "private"), null);
  assert.equal(switcherChoice(state, "gone"), null);
});

test("⇧⌘P: the app's key command next to the page's; a page shortcut on the same keys gives way", () => {
  const page = keyCommandsFrom([
    { action: "search", title: "Search", input: "k", modifiers: ["command"] },
    { action: "palette", title: "Palette", input: "P", modifiers: ["shift", "command"] },
    { action: SWITCHER_ACTION, title: "Fake", input: "j", modifiers: ["command"] },
  ]);
  const list = withSwitcherCommand(page, "Switch profile");
  assert.deepEqual(list, [
    { action: "search", title: "Search", input: "k", modifiers: ["command"] },
    { action: SWITCHER_ACTION, title: "Switch profile", input: "p", modifiers: ["command", "shift"] },
  ]);
  // Instances without shortcuts get it as well; the list stays within 40.
  assert.equal(withSwitcherCommand([], "x").length, 1);
  const many = Array.from({ length: 40 }, (_, i) => ({ action: `a${i}`, title: `A${i}`, input: String.fromCharCode(97 + (i % 26)), modifiers: [i < 26 ? "command" : "control"] as ("command" | "control")[] }));
  const full = withSwitcherCommand(many, "x");
  assert.equal(full.length, 40);
  assert.equal(full.at(-1)?.action, SWITCHER_ACTION);
});

test("Android's shortcut opens the switcher; a page's link to it is an app link, never from a frame", () => {
  setLocale("en");
  const list = shortcutList({ signedIn: false, profile: null, recent: [] });
  assert.equal(list.find((item) => item.id === "server")?.url, SWITCHER_LINK);
  assert.deepEqual(decide(SWITCHER_LINK, { server, mainFrame: true, state: navigationState(), now: 1 }), { kind: "appLink", url: SWITCHER_LINK });
  assert.deepEqual(decide(SWITCHER_LINK, { server, mainFrame: false, state: navigationState(), now: 1 }), { kind: "block" });
});

test("the switcher's texts exist in German, English, French and Chinese", () => {
  for (const locale of ["de", "en", "fr", "zh"] as const) {
    setLocale(locale);
    for (const key of ["switchProfile", "switcherAdd", "switcherManage", "done"] as const) {
      const text = t(key);
      assert.ok(text && text !== key, `${locale} ${key}`);
    }
  }
  setLocale("de");
  assert.equal(t("switcherAdd"), "Profil hinzufügen …");
  assert.equal(t("switcherManage"), "Profile verwalten");
  setLocale("en");
});

test("#354: a further iPad window opens its own switcher; the switch happens in the main window", async () => {
  const { readFileSync } = await import("node:fs");
  const { requestChannel } = await import("../src/windows");
  // The channel: heard by the main window only while it listens.
  const channel = requestChannel<{ type: string }>();
  assert.equal(channel.send({ type: "addProfile" }), false);
  const heard: string[] = [];
  const stop = channel.listen((request) => heard.push(request.type));
  assert.equal(channel.send({ type: "switchProfile" }), true);
  stop();
  assert.equal(channel.send({ type: "manageProfiles" }), false);
  assert.deepEqual(heard, ["switchProfile"]);
  // The window that asked shows the sheet – not the system's way to the main window.
  const window = readFileSync("src/screens/PageWindow.tsx", "utf8");
  assert.match(window, /<ProfileSwitcher\b/);
  assert.match(window, /onProfileSwitcher=\{\(from\) => openSwitcher\(from\)\}/);
  assert.doesNotMatch(window, /openURL\(SWITCHER_LINK\)/);
  assert.match(window, /mainRequests\.send\(/);
  // The main window does what the sheet asks (App.tsx switchTo).
  const app = readFileSync("src/App.tsx", "utf8");
  assert.match(app, /mainRequests\.listen\(/);
});

test("#651: another profile can be removed from the switcher – not the active one, and the web sign-in of its host only when no other profile shares it", async () => {
  const { switcherRemoval, webSessionToForget } = await import("../src/profile-picker");
  let state: ProfileState = { profiles: [], active: null };
  state = addProfile(state, { name: "Arbeit", server: "https://work.example.com" }, "work").state;
  state = addProfile(state, { name: "Privat", server: "https://notes.example" }, "home").state;
  state = addProfile(state, { name: "Test", server: "https://notes.example:8443" }, "test").state;
  state = { ...state, active: "work" };
  // The active profile goes through the settings' "Sign out and remove".
  assert.equal(switcherRemoval(state, "work"), null);
  assert.equal(switcherRemoval(state, "gone"), null);
  assert.equal(switcherRemoval(state, "home")?.server, "https://notes.example");
  // Cookies do not tell ports apart: the same host on another port keeps its sign-in.
  assert.equal(webSessionToForget(state, switcherRemoval(state, "home")!), null);
  const alone: ProfileState = { profiles: state.profiles.filter((p) => p.id !== "test"), active: "work" };
  assert.equal(webSessionToForget(alone, switcherRemoval(alone, "home")!), "https://notes.example");
  // Another subdomain is another host.
  const sub = { ...addProfile(alone, { server: "https://eu.work.example.com" }, "eu").state, active: "eu" };
  assert.equal(webSessionToForget(sub, switcherRemoval(sub, "work")!), "https://work.example.com");
});

test("#651: the switcher's rows offer removal – long press, swipe on iOS, a screen reader action – confirmed first, and the main window does it", async () => {
  const { readFileSync } = await import("node:fs");
  const list = readFileSync("src/screens/Profiles.tsx", "utf8");
  assert.match(list, /const removable = !!onRemove && !isActive;/);
  assert.match(list, /onLongPress=\{removable \? \(\) => menu\(profile\) : undefined\}/);
  assert.match(list, /accessibilityActions=\{removable \? \[\{ name: "activate" \}, \{ name: "remove", label: t\("removeProfile"\) \}\] : undefined\}/);
  assert.match(list, /removable && Platform\.OS === "ios" \? \(\s*<SwipeToRemove/);
  assert.match(list, /const remove = \(profile: Profile\) => confirmRemoval\(profile, \(\) => onRemove\?\.\(profile\.id\)\);/);
  assert.match(list, /Alert\.alert\(t\("removeProfileTitle"\), t\("removeOtherConfirm"/);
  // Both windows' sheets: the main window removes.
  assert.match(readFileSync("src/screens/ProfileSwitcher.tsx", "utf8"), /onSwitch=\{onSwitch\} onRemove=\{onRemove\}/);
  assert.match(readFileSync("src/screens/PageWindow.tsx", "utf8"), /onRemove=\{\(id\) => mainRequests\.send\(\{ type: "removeProfile", id \}\)\}/);
  const app = readFileSync("src/App.tsx", "utf8");
  assert.match(app, /request\.type === "removeProfile"\) \{\s*removeOther\(request\.id\);/);
  assert.match(app, /onRemove=\{removeOther\}/);
  // What goes, in this order: the widgets' push registration is read before the profile's keys go.
  const body = app.slice(app.indexOf("const removeOther = "), app.indexOf("// The profile screen (#69)"));
  const steps = ["switcherRemoval(state, id)", "store.deviceTokenOf(id)", "leaveWidgetPush(id)", "leavePush(id)", "store.forgetInstance(id)", "clearSuiteAnswers(id)", "leaveInstance(profile.server, token)", "forgetWebSession(web)", "removeProfile(store.profiles(), id)", "dropProfile(id)"];
  let at = -1;
  for (const step of steps) {
    const next = body.indexOf(step);
    assert.ok(next > at, `${step} in order`);
    at = next;
  }
  // The native side clears only that host's cookies.
  const swift = readFileSync("modules/flowplan-native/ios/FlowplanNativeModule.swift", "utf8");
  assert.match(swift, /AsyncFunction\("forgetWebSession"\)/);
  assert.match(swift, /domain == host \|\| domain == "\." \+ host/);
  const kotlin = readFileSync("modules/flowplan-native/android/src/main/java/app/flowplan/nativeshell/FlowplanNativeModule.kt", "utf8");
  assert.match(kotlin, /AsyncFunction\("forgetWebSession"\)/);
  assert.match(kotlin, /WebStorage\.getInstance\(\)\.deleteOrigin\(origin\)/);
  // The texts, with the address and the name.
  setLocale("de");
  assert.equal(t("removeProfileTitle"), "Profil entfernen?");
  assert.match(t("removeOtherConfirm", { server: "notes.example", name: "Privat" }), /^Die App meldet dieses Gerät bei notes\.example ab .*„Privat“.*Deine Daten auf dem Server bleiben\.$/);
  setLocale("en");
  assert.equal(t("remove"), "Remove");
  assert.match(t("removeOtherConfirm", { server: "notes.example", name: "Private" }), /signs this device out of notes\.example .*“Private”/);
});
