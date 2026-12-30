import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import config from "../app.config";
import { linkedAddress, linkedProfile, openLinkTarget } from "../src/open-links";
import { pathOfAppLink } from "../src/navigation";
import type { ProfileState } from "../src/profiles";

const require = createRequire(import.meta.url);
const { appLinkHosts, APP_LINK_PATHS } = require("../src/app-link-hosts.js") as {
  appLinkHosts: (value: string | undefined, personal?: boolean) => string[];
  APP_LINK_PATHS: string[];
};

const HOSTED = "https://app.flowplan.org";
const OWN = "https://flowplan.example.com";
const PAGE = "3f2b8c1e-7d4a-4b6e-9a1c-2e5f6a7b8c9d";
const ROW = "9a1c2e5f-6a7b-4c9d-8e1f-3f2b8c1e7d4a";
const HOSTS = ["app.flowplan.org"];
const profiles: ProfileState = {
  profiles: [
    { id: "own", name: "Firma", server: OWN },
    { id: "hosted", name: "app.flowplan.org", server: HOSTED },
  ],
  active: "own",
};
const open = (url: string) => `flowplan://open?url=${encodeURIComponent(url)}`;

test("“In der App öffnen” from a browser: the page in the profile of its instance", () => {
  assert.deepEqual(openLinkTarget(open(`${OWN}/#page=${PAGE}&row=${ROW}`), profiles, HOSTS), { kind: "profile", profileId: "own", path: `/#page=${PAGE}&row=${ROW}` });
  assert.deepEqual(openLinkTarget(open(`${HOSTED}/?workspace=w#inbox`), profiles, HOSTS), { kind: "profile", profileId: "hosted", path: "/?workspace=w#inbox" });
  assert.deepEqual(openLinkTarget(open(`${OWN}/`), profiles, HOSTS), { kind: "profile", profileId: "own", path: "/" });
  // Flowplan's own link, exactly as lib/open-in-app.ts builds it (URLSearchParams).
  assert.deepEqual(openLinkTarget(`flowplan://open?${new URLSearchParams({ url: `${OWN}/#page=${PAGE}` })}`, profiles, HOSTS), { kind: "profile", profileId: "own", path: `/#page=${PAGE}` });
  // The older flowplan://open?path= of widgets and notifications is untouched.
  assert.equal(openLinkTarget("flowplan://open?path=%2F%23inbox", profiles, HOSTS), null);
  assert.equal(pathOfAppLink(open(`${OWN}/#page=${PAGE}`)), null, "and the path form does not take url=");
});

test("an instance without a profile is asked about, never opened on its own", () => {
  assert.deepEqual(openLinkTarget(open(`https://other.example.org/#page=${PAGE}`), profiles, HOSTS), {
    kind: "unknown",
    origin: "https://other.example.org",
    url: `https://other.example.org/#page=${PAGE}`,
    path: `/#page=${PAGE}`,
  });
  assert.equal(openLinkTarget(`${HOSTED}/#page=${PAGE}`, { profiles: [], active: null }, HOSTS)?.kind, "unknown", "a Universal Link before any profile");
});

test("Universal Links and App Links: only the hosts the build claims", () => {
  assert.deepEqual(openLinkTarget(`${HOSTED}/#page=${PAGE}`, profiles, HOSTS), { kind: "profile", profileId: "hosted", path: `/#page=${PAGE}` });
  assert.deepEqual(openLinkTarget(`https://APP.flowplan.org/#page=${PAGE}`, profiles, HOSTS)?.kind, "profile");
  assert.equal(linkedAddress(`${OWN}/#page=${PAGE}`, HOSTS), null, "another https address is no link into the app");
  assert.equal(linkedAddress(`${HOSTED}/#page=${PAGE}`, []), null, "a build that claims nothing");
  assert.equal(linkedAddress(`https://app.flowplan.org:8443/`, HOSTS), null);
  assert.equal(linkedAddress(`http://app.flowplan.org/`, HOSTS), null);
});

test("refused: plain http, credentials, endpoints, other schemes, odd paths", () => {
  for (const bad of [
    open(`http://flowplan.example.com/#page=${PAGE}`),
    open("http://192.168.1.10/"),
    open(`https://u:p@flowplan.example.com/`),
    open(`${OWN}/api/export/x`),
    open(`${OWN}/.well-known/assetlinks.json`),
    open("javascript:alert(1)"),
    open("file:///etc/passwd"),
    open(`flowplan://open?url=${encodeURIComponent(OWN)}`),
    "flowplan://open?url=",
    "flowplan://open",
    "flowplan://delete?url=https%3A%2F%2Fflowplan.example.com%2F",
    `${HOSTED}/api/files/x`,
    open(`${OWN}/#${"a".repeat(5000)}`),
  ])
    assert.equal(openLinkTarget(bad, profiles, HOSTS), null, bad);
});

test("the active profile wins when it is on the linked instance", () => {
  const state: ProfileState = { profiles: [...profiles.profiles], active: "hosted" };
  assert.equal(openLinkTarget(`${HOSTED}/`, state, HOSTS)?.kind, "profile");
  assert.deepEqual(openLinkTarget(open(`${OWN}/`), state, HOSTS), { kind: "profile", profileId: "own", path: "/" }, "another instance: its own profile");
});

test("the claimed hosts: app.flowplan.org by default, none in personal builds, checked", () => {
  assert.deepEqual(appLinkHosts(undefined), ["app.flowplan.org"]);
  assert.deepEqual(appLinkHosts(""), ["app.flowplan.org"]);
  assert.deepEqual(appLinkHosts(undefined, true), []);
  assert.deepEqual(appLinkHosts("off"), []);
  assert.deepEqual(appLinkHosts("App.Flowplan.org, flowplan.example.com,app.flowplan.org"), ["app.flowplan.org", "flowplan.example.com"]);
  assert.throws(() => appLinkHosts("https://app.flowplan.org"));
  assert.throws(() => appLinkHosts("localhost"));
  assert.deepEqual(APP_LINK_PATHS, ["/"]);
});

test("the build declares the associated domain and the verified intent filter", () => {
  const hosts = appLinkHosts(process.env.FLOWPLAN_APP_LINK_HOSTS, process.env.FLOWPLAN_PERSONAL === "1");
  assert.deepEqual(config.extra?.appLinkHosts, hosts);
  if (!hosts.length) return;
  assert.deepEqual(config.ios?.associatedDomains, hosts.map((h) => `applinks:${h}`));
  const filter = config.android?.intentFilters?.find((f) => f.autoVerify);
  assert.ok(filter, "an App Link filter with autoVerify");
  assert.equal(filter.action, "VIEW");
  assert.deepEqual([...(filter.category as string[])].sort(), ["BROWSABLE", "DEFAULT"]);
  assert.deepEqual(filter.data, hosts.map((host) => ({ scheme: "https", host, path: "/" })));
});

test("the app hands links to open-links.ts before its other link forms", () => {
  const app = readFileSync(join(import.meta.dirname, "..", "src", "App.tsx"), "utf8");
  const linked = app.indexOf("openLinkTarget(link, store.profiles(), LINK_HOSTS)");
  assert.ok(linked > 0);
  assert.ok(linked < app.indexOf("const path = pathOfAppLink(link);"));
  // An unknown instance: the browser fallback is the in-app browser, so a
  // Universal Link does not come straight back to the app.
  assert.match(app, /WebBrowser\.openBrowserAsync\(target\.url\)/);
});

test("a link to another instance in a page: its profile, only on exactly its origin (round 4, N-05)", () => {
  const state: ProfileState = { profiles: [...profiles.profiles, { id: "lan", name: "LAN", server: "http://192.168.1.10:3000" }], active: "own" };
  assert.deepEqual(linkedProfile(`${HOSTED}/#page=${PAGE}`, state), { profileId: "hosted", path: `/#page=${PAGE}` });
  assert.deepEqual(linkedProfile(`http://192.168.1.10:3000/#page=${PAGE}&row=${ROW}`, state), { profileId: "lan", path: `/#page=${PAGE}&row=${ROW}` });
  assert.deepEqual(linkedProfile(HOSTED, state), { profileId: "hosted", path: "/" });
  for (const other of [
    `http://app.flowplan.org/#page=${PAGE}`,
    `https://192.168.1.10:3000/#page=${PAGE}`,
    `http://192.168.1.10/#page=${PAGE}`,
    `https://app.flowplan.org.evil.example/#page=${PAGE}`,
    `https://app.flowplan.org@evil.example/#page=${PAGE}`,
    `https://u:p@app.flowplan.org/#page=${PAGE}`,
    `https://other.example.org/#page=${PAGE}`,
    `${HOSTED}/api/files/x`,
    `${HOSTED}/share/x`,
    "mailto:a@example.com",
    "javascript:alert(1)",
    `${HOSTED}/#${"a".repeat(5000)}`,
  ])
    assert.equal(linkedProfile(other, state), null, other);
});

test("every way out of the window asks for the profile first", () => {
  const read = (file: string) => readFileSync(join(import.meta.dirname, "..", "src", file), "utf8");
  const shell = read("screens/Shell.tsx");
  assert.match(shell, /const leaveTo = \(url: string\) => \{\s*if \(!onProfileLink\(url\)\) void Linking\.openURL\(url\)/);
  assert.match(shell, /case "external":\s*leaveTo\(decision\.url\);/);
  assert.match(shell, /else setSource\(\{ uri: server \}\);\s*leaveTo\(url\);/);
  assert.match(read("App.tsx"), /linkedProfile\(url, store\.profiles\(\)\)/);
  assert.match(read("screens/PageWindow.tsx"), /linkedProfile\(url, profiles\)/);
});
