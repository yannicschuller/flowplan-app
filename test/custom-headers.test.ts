// Custom HTTP headers per profile (flowplan#860): which names and values are
// taken, how they are kept in the keychain, that they go to exactly the
// profile's instance and nowhere else, and that no text the app shows or
// copies carries their values.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  checkHeaders,
  headerNames,
  headerProblem,
  headersForUrl,
  headersKey,
  instanceFetch,
  languageHeader,
  instanceHeadersFor,
  MAX_HEADERS,
  parseHeaders,
  readHeaders,
  serializeHeaders,
  setHeaderSource,
  withHeaders,
  writeHeaders,
  type CustomHeader,
} from "../src/custom-headers";
import { checkServer, type HttpResponse } from "../src/server";
import { LASTING_KEYS, lastingKey } from "../src/profiles";
import { widgetProfilesFor, widgetSessionFor } from "../src/widgets/suite";
import { strings, t } from "../src/i18n";
import { decide, loadStarted, mayStay, navigationState, pageRendered } from "../src/navigation";

const root = join(import.meta.dirname, "..");
const src = (path: string) => readFileSync(join(root, path), "utf8");

const instance = "https://flowplan.example.com";
const secret = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const cloudflare: CustomHeader[] = [
  { name: "CF-Access-Client-Id", value: "abc123.access" },
  { name: "CF-Access-Client-Secret", value: secret },
];

test("header names are HTTP tokens, and the app's, the system's and proxies' own names are refused", () => {
  assert.equal(headerProblem("CF-Access-Client-Id", "abc"), null);
  assert.equal(headerProblem("P-Access-Token", "abc"), null);
  assert.equal(headerProblem("X-Custom_Header.1", "abc"), null);
  assert.equal(headerProblem("", "abc"), "nameEmpty");
  for (const name of ["Bad Name", "Bad:Name", "Ümlaut", "a\r\nb", "x".repeat(65), "(x)"]) assert.equal(headerProblem(name, "abc"), "nameInvalid", name);
  // Authorization carries the device token of widgets, push and capture.
  for (const name of ["Authorization", "authorization", "Host", "Cookie", "Content-Length", "Connection", "Transfer-Encoding", "Origin", "User-Agent", "Content-Type", "Idempotency-Key", "X-Forwarded-For", "Proxy-Authorization", "Sec-Fetch-Mode", "Access-Control-Allow-Origin", "Upgrade", "Accept"])
    assert.equal(headerProblem(name, "abc"), "nameReserved", name);
});

test("values are one line of visible ASCII, at most 4096 characters", () => {
  assert.equal(headerProblem("X-Token", "a b\tc"), null);
  assert.equal(headerProblem("X-Token", ""), "valueEmpty");
  for (const value of ["a\r\nX-Evil: 1", "line\nbreak", "naïve", "emoji 🙂", "\u0000", "x".repeat(4097)]) assert.equal(headerProblem("X-Token", value), "valueInvalid", JSON.stringify(value.slice(0, 20)));
  assert.equal(headerProblem("X-Token", "x".repeat(4096)), null);
});

test("the form's rows: trimmed, empty rows dropped, duplicates and more than ten refused", () => {
  const ok = checkHeaders([{ name: " CF-Access-Client-Id ", value: " abc " }, { name: "", value: "" }, { name: "CF-Access-Client-Secret", value: secret }]);
  assert.deepEqual(ok.problems, [null, null, null]);
  assert.deepEqual(ok.headers, [{ name: "CF-Access-Client-Id", value: "abc" }, { name: "CF-Access-Client-Secret", value: secret }]);
  const duplicate = checkHeaders([{ name: "X-A", value: "1" }, { name: "x-a", value: "2" }]);
  assert.deepEqual(duplicate.problems, [null, "nameDuplicate"]);
  assert.deepEqual(duplicate.headers, [], "nothing is saved while a row is wrong");
  const many = checkHeaders(Array.from({ length: MAX_HEADERS + 1 }, (_, i) => ({ name: `X-H${i}`, value: "v" })));
  assert.equal(many.problems.filter(Boolean).length, 1);
  assert.equal(many.problems[MAX_HEADERS], "tooMany");
  assert.deepEqual(checkHeaders([{ name: "Authorization", value: "Basic x" }]).problems, ["nameReserved"]);
});

test("kept in the keychain under the profile's own key, read back checked, gone with the profile", () => {
  const keychain = new Map<string, string>();
  const read = (key: string) => keychain.get(key) ?? null;
  const write = (key: string, value: string | null) => (value === null ? keychain.delete(key) : keychain.set(key, value));
  writeHeaders(write, "work", cloudflare);
  assert.deepEqual([...keychain.keys()], ["flowplan.profile.work.headers"]);
  assert.deepEqual(readHeaders(read, "work"), cloudflare);
  assert.deepEqual(readHeaders(read, "home"), []);
  // Another profile never reads them.
  assert.notEqual(headersKey("home"), headersKey("work"));
  assert.throws(() => headersKey("../work"));
  // Wrong rows are not written.
  assert.throws(() => writeHeaders(write, "work", [{ name: "Cookie", value: "x" }]));
  assert.deepEqual(readHeaders(read, "work"), cloudflare);
  // An empty list removes the entry.
  writeHeaders(write, "work", []);
  assert.equal(keychain.size, 0);
  // What the keychain holds is checked again: bad entries go, good ones stay.
  const raw = JSON.stringify([["X-Good", "1"], ["Host", "evil"], ["X-Bad", "a\nb"], ["x-good", "2"], [1, 2], "nonsense"]);
  assert.deepEqual(parseHeaders(raw), [{ name: "X-Good", value: "1" }]);
  for (const bad of [null, "", "{", "{}", "[1]"]) assert.deepEqual(parseHeaders(bad), [], String(bad));
  assert.equal(serializeHeaders([]), null);
  // Kept across switches and sign-outs, removed with the profile (store.forgetLasting).
  assert.ok((LASTING_KEYS as readonly string[]).includes("headers"));
  assert.equal(lastingKey("work", "headers"), headersKey("work"));
  const store = src("src/store.ts");
  assert.match(store, /setHeaderSource\(\(origin\) => \{\s*const profile = state\(\)\.profiles\.find\(\(p\) => p\.server === origin\);/);
  assert.match(store, /forgetLasting\(id: string\) \{[\s\S]*?headerCache\.delete\(id\);/);
  // In the keychain / Keystore like the device token, never in plain files.
  assert.match(store, /SecureStore\.setItem\(key, value, options\)/);
});

test("only requests to exactly the profile's instance get the headers", () => {
  assert.deepEqual(headersForUrl(`${instance}/api/health`, instance, cloudflare), { "CF-Access-Client-Id": "abc123.access", "CF-Access-Client-Secret": secret });
  assert.deepEqual(headersForUrl(`${instance}:443/api/mobile/summary?x=1`, instance, cloudflare), headersForUrl(`${instance}/`, instance, cloudflare));
  for (const other of [
    "http://flowplan.example.com/api/health",
    "https://flowplan.example.com:8443/api/health",
    "https://evil.flowplan.example.com/",
    "https://flowplan.example.com.evil.example/",
    "https://push.flowplan.org/v1/devices",
    "https://api.github.com/repos/yannicschuller/flowplan-app/releases/latest",
    "https://itunes.apple.com/lookup?bundleId=app.flowplan",
    "flowplan://open?path=/",
    "nonsense",
  ])
    assert.deepEqual(headersForUrl(other, instance, cloudflare), {}, other);
  assert.deepEqual(headersForUrl(`${instance}/`, null, cloudflare), {});

  // Through the app's lookup: the profile with exactly that address.
  const profiles: Record<string, CustomHeader[]> = { [instance]: cloudflare, "https://other.example": [{ name: "X-Other", value: "o" }] };
  setHeaderSource((origin) => profiles[origin] ?? []);
  try {
    assert.deepEqual(Object.keys(instanceHeadersFor(`${instance}/api/mobile/summary`)), ["CF-Access-Client-Id", "CF-Access-Client-Secret"]);
    assert.deepEqual(instanceHeadersFor("https://other.example/x"), { "X-Other": "o" });
    assert.deepEqual(instanceHeadersFor("https://push.flowplan.org/v1/devices"), {});
    // A lookup that fails sends nothing.
    setHeaderSource(() => {
      throw new Error("keychain locked");
    });
    assert.deepEqual(instanceHeadersFor(`${instance}/`), {});
  } finally {
    setHeaderSource(() => []);
  }
});

test("instanceFetch adds them to the instance's requests only, and the app's own headers win", async () => {
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    seen.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    return new Response("{}");
  }) as typeof fetch;
  setHeaderSource((origin) => (origin === instance ? [...cloudflare, { name: "X-Accept", value: "custom" }] : []));
  try {
    await instanceFetch(`${instance}/api/mobile/summary`, { headers: { Authorization: "Bearer fpd_token", Accept: "application/json" } });
    await instanceFetch("https://push.flowplan.org/v1/devices", { method: "POST", headers: { "Content-Type": "application/json" } });
    await instanceFetch(`${instance}/api/health`);
  } finally {
    globalThis.fetch = original;
    setHeaderSource(() => []);
  }
  assert.deepEqual(seen[0].headers, { Authorization: "Bearer fpd_token", Accept: "application/json", "CF-Access-Client-Id": "abc123.access", "CF-Access-Client-Secret": secret, "X-Accept": "custom" });
  assert.deepEqual(seen[1].headers, { "Content-Type": "application/json" });
  assert.equal(seen[2].headers["CF-Access-Client-Secret"], secret);
  assert.deepEqual(withHeaders({ authorization: "Bearer a" }, { Authorization: "Bearer b", "X-A": "1" }), { authorization: "Bearer a", "X-A": "1" });
  assert.deepEqual(withHeaders([["Accept", "x"]], { "X-A": "1" }), { Accept: "x", "X-A": "1" });
  assert.deepEqual(withHeaders(new Headers({ Accept: "x" }), {}), { accept: "x" });
});

// An instance that does not know "pt-BR" goes by Accept-Language, which
// Android does not send by itself: it must find "pt" there, not nothing.
test("a language with a region is also sent as Accept-Language, with its base", async () => {
  assert.deepEqual(languageHeader(`${instance}/api/mobile/summary?tz=UTC&lang=pt-BR`), { "Accept-Language": "pt-BR, pt;q=0.9" });
  assert.deepEqual(languageHeader(`${instance}/api/mobile/summary?lang=zh-Hant&x=1`), { "Accept-Language": "zh-Hant, zh;q=0.9" });
  for (const url of ["?lang=pt", "?lang=", "", "?slang=pt-BR", "?lang=pt-BR%0A"]) assert.deepEqual(languageHeader(`${instance}/api/x${url}`), {}, url);
  const seen: unknown[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    seen.push(init?.headers);
    return new Response("{}");
  }) as typeof fetch;
  try {
    await instanceFetch(`${instance}/api/mobile/summary?lang=pt-BR`, { headers: { Accept: "application/json" } });
    await instanceFetch(`${instance}/api/mobile/summary?lang=pt`, { headers: { Accept: "application/json" } });
  } finally {
    globalThis.fetch = original;
  }
  assert.deepEqual(seen, [{ Accept: "application/json", "Accept-Language": "pt-BR, pt;q=0.9" }, { Accept: "application/json" }]);
  // The native code that asks by itself sends the same.
  for (const file of ["modules/flowplan-native/ios/WidgetShared.swift", "modules/flowplan-native/ios/FlowplanWatchBridge.swift", "modules/flowplan-notify/ios/NotificationActions.swift", "plugins/capture/ShareModel.swift", "plugins/watch/app/WatchAPI.swift"])
    assert.match(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), /\.prefix\(2\)\);q=0\.9", forHTTPHeaderField: "Accept-Language"/, file);
});

test("every request of the app to an instance goes through instanceFetch", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(join(root, dir))) {
      const path = `${dir}/${name}`;
      if (statSync(join(root, path)).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name)) files.push(path);
    }
  };
  walk("src");
  // fetch itself only where nothing goes to an instance (GitHub, the App
  // Store), in scripts that run inside the instance's page (its own cookies),
  // in server.ts's health check (custom headers added there) and in
  // instanceFetch itself. The call layer's page proxy is such a script too
  // (src/calls/page-proxy.ts, flowplan#955). The background mail check
  // refreshes OAuth tokens at the mail provider only (src/native/mail-watch.ts,
  // token endpoints checked by mail-watch.ts tokenEndpointAllowed).
  const allowed = new Set(["src/custom-headers.ts", "src/android-update.ts", "src/ios-update.ts", "src/bridge-script.ts", "src/sign-in.ts", "src/server.ts", "src/calls/page-proxy.ts", "src/native/mail-watch.ts"]);
  for (const file of files) {
    if (allowed.has(file)) continue;
    const text = src(file).replace(/instanceFetch\(/g, "");
    assert.doesNotMatch(text, /(?<![\w.])fetch\(/, `${file} calls fetch directly`);
  }
  const server = src("src/server.ts");
  assert.match(server, /const custom = headers \?\? instanceHeadersFor\(url\);\s*const response = await fetch\(url, \{ headers: withHeaders\(\{ Accept: "application\/json" \}, custom\)/);
  assert.match(server, /request: \(url: string, init: RequestInit\) => Promise<unknown> = instanceFetch/);
  // The update checks never get them.
  for (const file of ["src/android-update.ts", "src/ios-update.ts"]) assert.doesNotMatch(src(file), /instanceFetch|instanceHeadersFor/, file);
  // The window never gets them (a web view could send them with its first
  // request only; the proxies want them on every one): it signs in at the
  // proxy instead (navigation.ts). The Android uploader gets them.
  const shell = src("src/screens/Shell.tsx");
  assert.doesNotMatch(shell, /instanceHeadersFor|customHeaders\(profile\)\.map/);
  assert.match(shell, /const webSource = useMemo\(\(\) => \("uri" in source && Platform\.OS === "android" \? \{ \.\.\.source, headers: FRESH_DOCUMENT \} : source\), \[source\]\);/);
  assert.match(shell, /navigation\.current\.proxy = store\.customHeaders\(profile\)\.length > 0;/);
  assert.match(src("src/native/upload.ts"), /headers: withHeaders\(headers, instanceHeadersFor\(url\)\)/);
});

test("the iOS extensions get them with the session and send them to its instance only", () => {
  const state = { profiles: [{ id: "work", name: "Work", server: instance }, { id: "home", name: "Home", server: "https://home.example" }], active: "work" };
  const headersOf = (id: string) => (id === "work" ? cloudflare : []);
  assert.deepEqual(widgetSessionFor(state, "fpd_work", "de", headersOf), {
    server: instance,
    token: "fpd_work",
    profile: "work",
    lang: "de",
    headers: { "CF-Access-Client-Id": "abc123.access", "CF-Access-Client-Secret": secret },
  });
  const list = widgetProfilesFor(state, () => null, () => ({ light: "#000000", dark: "#ffffff" }), "de", headersOf);
  assert.ok(list[0].headers);
  assert.equal("headers" in list[1], false);

  // Every request the Swift code builds applies them – after the app's own headers.
  const swift = {
    widgets: src("modules/flowplan-native/ios/WidgetShared.swift"),
    module: src("modules/flowplan-native/ios/FlowplanNativeModule.swift"),
    share: src("plugins/capture/ShareModel.swift"),
    notify: src("modules/flowplan-notify/ios/NotificationActions.swift"),
    notifyModule: src("modules/flowplan-notify/ios/FlowplanNotifyModule.swift"),
    details: src("plugins/intents/app/FlowplanDetails.swift"),
  };
  assert.match(swift.widgets, /var headers: \[String: String\]\? = nil/);
  assert.match(swift.widgets, /FPHeaders\.apply\(session\.headers, to: &request\)\n[\s\S]*?URLSession\.shared\.data\(for: request\)/);
  assert.match(swift.widgets, /headers: FPHeaders\.clean\(entry\["headers"\]\)/);
  assert.match(swift.module, /headers: FPHeaders\.clean\(session\["headers"\]\)/);
  assert.match(swift.share, /let headers: \[String: String\]\?/);
  assert.match(swift.share, /for \(name, content\) in session\.headers \?\? \[:\] where request\.value\(forHTTPHeaderField: name\) == nil/);
  assert.match(swift.notify, /for \(name, content\) in session\.headers \?\? \[:\] where request\.value\(forHTTPHeaderField: name\) == nil/);
  assert.match(swift.notifyModule, /session\["headers"\] as\? \[String: Any\]/);
  assert.match(swift.details, /FPHeaders\.apply\(session\?\.headers, to: &request\)/);
  // No URLRequest without them (FlowplanCertificates only reads the TLS certificate).
  for (const [name, text] of Object.entries(swift)) {
    const requests = (text.match(/= URLRequest\(/g) || []).length;
    const applied = (text.match(/FPHeaders\.apply\(|in session\.headers \?\? \[:\]/g) || []).length;
    assert.ok(applied >= requests, `${name}: ${requests} requests, ${applied} with the headers`);
  }
  // Never logged.
  for (const text of Object.values(swift)) assert.doesNotMatch(text, /os_log\([^)]*headers/);
});

test("texts and copies name the headers, never their values", () => {
  assert.equal(headerNames(cloudflare), "CF-Access-Client-Id, CF-Access-Client-Secret");
  assert.ok(!headerNames(cloudflare).includes(secret));
  // "Copy Flowplan details" (iOS): only the names, sorted.
  const details = src("plugins/intents/app/FlowplanDetails.swift");
  assert.match(details, /parts\.append\(headerNote\(FPKeychain\.load\(\)\?\.headers\)\)/);
  assert.match(details, /let names: \[String\] = \(headers \?\? \[:\]\)\.keys\.sorted\(\)/);
  assert.match(details, /"custom headers: " \+ names\.joined\(separator: ", "\)/);
  assert.doesNotMatch(details, /headers[^\n]*\.values/);
  // The messages about a header take its name, never its value.
  for (const lang of Object.keys(strings) as (keyof typeof strings)[])
    for (const key of ["headerNameReserved", "headerNameDuplicate", "headerValueEmpty", "headerValueInvalid"] as const) {
      const text = t(key, { name: "X-Token", value: secret, count: 10 }, lang);
      assert.ok(text.includes("X-Token") && !text.includes(secret), `${lang}.${key}`);
    }
  // The settings show the names.
  assert.match(src("src/screens/SettingsPages.tsx"), /t\("customHeadersSet", \{ names: headerNames\(savedHeaders\) \}\)/);
  // Nothing logs them.
  for (const file of ["src/custom-headers.ts", "src/store.ts", "src/screens/Headers.tsx", "src/screens/Settings.tsx", "src/screens/SettingsPages.tsx", "src/screens/Setup.tsx"]) assert.doesNotMatch(src(file), /console\.(log|warn|error)\([^)]*[Hh]eader/, file);
});

const fake = (answers: Record<string, HttpResponse>) => {
  const seen: { url: string; headers?: Record<string, string> }[] = [];
  return {
    seen,
    request: async (options: { url: string; headers?: Record<string, string> }) => {
      seen.push(options);
      const answer = answers[options.url];
      if (!answer) throw new Error("offline");
      return answer;
    },
  };
};

test("the connection check sends the headers and tells a proxy's sign-in from a moved instance", async () => {
  const headers = { "CF-Access-Client-Id": "abc123.access", "CF-Access-Client-Secret": secret };
  const ok = fake({ [`${instance}/api/health`]: { status: 200, data: { service: "flowplan" } } });
  assert.equal(await checkServer(instance, ok.request, headers), true);
  assert.deepEqual(ok.seen, [{ url: `${instance}/api/health`, headers }]);
  // Cloudflare Access without (valid) headers: its sign-in on another host.
  const access = fake({ [`${instance}/api/health`]: { status: 302, headers: { location: "https://team.cloudflareaccess.com/cdn-cgi/access/login/flowplan.example.com?redirect_url=%2Fapi%2Fhealth" } } });
  await assert.rejects(checkServer(instance, access.request), { code: "proxyLogin", detail: "https://team.cloudflareaccess.com" });
  // Pangolin: to its dashboard's sign-in.
  const pangolin = fake({ [`${instance}/api/health`]: { status: 302, headers: { location: "https://pangolin.example.com/auth/resource/1?redirect=x" } } });
  await assert.rejects(checkServer(instance, pangolin.request), { code: "proxyLogin" });
  // A proxy that refuses (Basic auth, a wrong service token).
  for (const status of [401, 403, 407]) {
    const refused = fake({ [`${instance}/api/health`]: { status, data: "<!doctype html><title>Sign in</title>" } });
    await assert.rejects(checkServer(instance, refused.request), { code: "proxyLogin" }, String(status));
  }
  // A moved instance keeps the path: still "enter that address".
  const moved = fake({ [`${instance}/api/health`]: { status: 301, headers: { location: "https://new.example/api/health" } } });
  await assert.rejects(checkServer(instance, moved.request), { code: "redirect", detail: "https://new.example" });
  // The message.
  assert.equal(t("proxyLogin", {}, "de"), "Die Instanz antwortet mit einer Anmeldeseite eines Proxys – trag unter Erweitert die Header ein, die dein Proxy erwartet.");
  assert.match(t("proxyLogin", {}, "en"), /Advanced/);
});

test("behind a proxy the window signs in at the proxy: its sign-in may load, only as a redirect of the instance", () => {
  const server = instance;
  const login = "https://team.cloudflareaccess.com/cdn-cgi/access/login/flowplan.example.com?redirect_url=%2F";
  const now = 1_000_000;
  const main = (url: string, state: ReturnType<typeof navigationState>, at = now) => decide(url, { server, mainFrame: true, state, now: at });
  // Without custom headers: as before, another site opens in the system.
  const plain = navigationState();
  main(`${server}/`, plain);
  assert.equal(main(login, plain).kind, "external");

  // With them: the redirect of the instance's load to the proxy's sign-in stays,
  const state = { ...navigationState(), proxy: true };
  assert.equal(main(`${server}/`, state).kind, "allow");
  assert.equal(main(login, state).kind, "allow");
  assert.equal(mayStay(login, server, state, now), true);
  pageRendered(state);
  // as do its own pages and the identity provider it hands over to,
  assert.equal(main("https://team.cloudflareaccess.com/cdn-cgi/access/callback", state).kind, "allow");
  loadStarted(state, "https://team.cloudflareaccess.com/cdn-cgi/access/login?idp=google", server, now);
  assert.equal(main("https://accounts.google.com/o/oauth2/auth", state).kind, "allow");
  // until the window is back on the instance: then they are forgotten.
  assert.equal(main(`${server}/cdn-cgi/access/authorized?token=x`, state).kind, "allow");
  pageRendered(state);
  assert.equal(mayStay(login, server, state, now), false);
  assert.equal(main("https://evil.example/", state).kind, "external", "a click on a rendered page is no redirect");
  // Only for a while.
  main(`${server}/`, state);
  main(login, state);
  assert.equal(mayStay(login, server, state, now + 4 * 60_000), false);

  // Android: loads it did not ask about (onLoadStart) count the same.
  const android = { ...navigationState(), proxy: true };
  loadStarted(android, `${server}/`, server, now);
  loadStarted(android, "https://pangolin.example.com/auth/resource/1", server, now);
  assert.equal(mayStay("https://pangolin.example.com/auth/resource/1", server, android, now), true);
  // Frames and new windows are unchanged.
  const frames = { ...navigationState(), proxy: true };
  main(`${server}/`, frames);
  assert.equal(decide("https://evil.example/", { server, mainFrame: true, newWindow: true, state: frames, now }).kind, "external");
});
