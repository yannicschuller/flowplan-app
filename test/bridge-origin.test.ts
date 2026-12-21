import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { backScript, bridgeScript, downloadScript, parsePageMessage, registerScript, signOutScript } from "../src/bridge-script";
import { fromBridge, postFromApp } from "../src/bridge-token";
import { decide, navigationState } from "../src/navigation";
import { offlineScript, returnScript } from "../src/offline/loader";

// The bridge exists only in a document whose own origin is the instance, and
// the app takes a page's message only with the window's token, which only
// the top frame's bridge and the app's own scripts know.
const server = "https://flowplan.example.com";
const token = "windowtokenwindowtoken12";

function runBridge(options: { origin?: string; documentOrigin?: string; switcherToken?: string; callToken?: string } = {}) {
  const posted: Record<string, unknown>[] = [];
  const page: Record<string, unknown> = {
    location: { origin: options.origin ?? server, pathname: "/", search: "", hash: "" },
    ReactNativeWebView: { postMessage: (data: string) => posted.push(JSON.parse(data)) },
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
  page.top = page;
  page.origin = options.documentOrigin ?? options.origin ?? server;
  vm.runInNewContext(bridgeScript({ server, platform: "android", version: "1.4.1", deviceKey: { id: "i".repeat(22), secret: "s".repeat(43) }, switcherToken: options.switcherToken, callToken: options.callToken }), page);
  return { app: page.FlowplanApp as Record<string, (...args: unknown[]) => unknown> | undefined, posted };
}

test("a document with the instance's address but an opaque origin gets no bridge", () => {
  assert.equal(typeof runBridge({ switcherToken: token }).app?.saveFile, "function");
  // Served with a sandbox policy (an uploaded file's preview): origin "null".
  assert.equal(runBridge({ documentOrigin: "null", switcherToken: token }).app, undefined);
  assert.equal(runBridge({ documentOrigin: "https://evil.example", switcherToken: token }).app, undefined);
  for (const platform of ["ios", "android"] as const)
    assert.ok(bridgeScript({ server, platform, version: "1" }).includes(`window.origin !== ${JSON.stringify(server)}`));
});

test("every message of the bridge carries the window's token; the call messages keep theirs", () => {
  const callToken = "calltokencalltokencall12";
  const { app, posted } = runBridge({ switcherToken: token, callToken });
  app!.haptic("light");
  app!.saveFile("a.txt", "eA==", "text/plain");
  app!.openSettings();
  app!.signIn("sso");
  app!.print({ html: "<p>x</p>" });
  (app!.calls as unknown as { join: (context: unknown) => boolean }).join({ kind: "page", id: "p1" });
  assert.deepEqual(
    posted.map((message) => [message.type, message.token]),
    [
      ["haptic", token],
      ["saveFile", token],
      ["openSettings", token],
      ["signIn", token],
      ["print", token],
      ["callJoin", callToken],
    ],
  );
  // The token is not readable from the page's bridge.
  assert.doesNotMatch(JSON.stringify(app), new RegExp(token));
  for (const value of Object.values(app!)) if (typeof value === "function") assert.doesNotMatch(String(value), new RegExp(token));
});

test("the app's own scripts post with the window's token", () => {
  const posted: Record<string, unknown>[] = [];
  const window = { ReactNativeWebView: { postMessage: (data: string) => posted.push(parsePageMessage(data) as Record<string, unknown>) } };
  new Function("window", backScript(token))(window);
  new Function("window", postFromApp(`{ type: "offlineReturn" }`, token))(window);
  assert.deepEqual(posted, [
    { type: "back", handled: null, token },
    { type: "offlineReturn", token },
  ]);
  for (const script of [registerScript({ installationId: "x" }, token), signOutScript(token), downloadScript(`${server}/api/files/1`, token), returnScript(token)]) {
    assert.doesNotThrow(() => new Function(script));
    assert.ok(script.includes(JSON.stringify({ token })), script.slice(0, 60));
  }
  assert.ok(offlineScript(token).includes(JSON.stringify({ token })));
  // Without a token (tests, older callers) the messages are as before.
  assert.ok(backScript().includes("Object.assign({ type: \"back\", handled }, {})"));
});

test("the app takes a page's message only with the window's token", () => {
  assert.equal(fromBridge({ type: "saveFile", token }, token), true);
  for (const message of [{ type: "saveFile" }, { type: "saveFile", token: "other" }, { type: "openSettings", token: null }, { type: "signIn", token: token.slice(1) }])
    assert.equal(fromBridge(message, token), false, JSON.stringify(message));
  // No (or too short a) token in the window: nothing.
  assert.equal(fromBridge({ type: "saveFile", token: "" }, ""), false);
  assert.equal(fromBridge({ type: "saveFile", token: "short" }, "short"), false);
  // The call layer's messages carry the call token (checked where handled);
  // the instance's own check of its files asks only for a reload.
  for (const type of ["callProxy", "callStream", "callJoin", "staleCopy"]) assert.equal(fromBridge({ type }, token), true, type);
  // The window checks it before anything else.
  const shell = readFileSync(new URL("../src/screens/Shell.tsx", import.meta.url), "utf8");
  assert.match(shell, /const message = parsePageMessage\(event\.nativeEvent\.data\);\s*\/\/[^\n]*\n\s*\/\/[^\n]*\n\s*if \(!message \|\| !fromBridge\(message, switcherToken\)\) return;/);
  assert.match(shell, /case "download":\s*run\(downloadScript\(decision\.url, switcherToken\)\);\s*return false;/);
});

test("the instance's API is never the window's document", () => {
  const nav = (url: string, extra: { mainFrame?: boolean; newWindow?: boolean } = {}) => decide(url, { server, mainFrame: true, state: navigationState(), now: 1000, ...extra });
  for (const path of ["/api/files/f1/html?scripts=1", "/api/files/f1", "/api/share/tok/files/f1/html", "/api/export/x", "/api/calendar-sync/connections", "/api/reports"]) {
    assert.deepEqual(nav(`${server}${path}`), { kind: "download", url: `${server}${path}` }, path);
    assert.deepEqual(nav(`${server}${path}`, { newWindow: true }), { kind: "download", url: `${server}${path}` }, `${path} (new window)`);
    // In a frame of the page (the viewer's preview) it loads as before.
    assert.deepEqual(nav(`${server}${path}`, { mainFrame: false }), { kind: "allow" }, `${path} (frame)`);
  }
  // What a person is sent to at the top level stays.
  for (const path of ["/api/auth/login?returnTo=%2F", "/api/auth/callback?code=x", "/api/auth/verify?token=x", "/api/calendar-sync/connect/google", "/api/calendar-sync/callback/microsoft?code=x", "/api/report"])
    assert.deepEqual(nav(`${server}${path}`), { kind: "allow" }, path);
  assert.deepEqual(nav(`${server}/api/auth/desktop`), { kind: "signIn", via: null });
  // Pages of the instance and other sites as before.
  assert.deepEqual(nav(`${server}/#inbox`), { kind: "allow" });
  assert.deepEqual(nav(`${server}/share/x`, { newWindow: true }), { kind: "open", url: `${server}/share/x` });
  assert.equal(nav("https://example.org/api/files/x").kind, "external");
});
