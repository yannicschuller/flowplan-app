// New mail in the background: the page hands over one account's sign-in
// (window.FlowplanApp.mailWatch), the app keeps it on the device
// (src/mail-watch-store.ts) and checks the inbox (src/mail-imap.ts,
// src/mail-watch-run.ts) – here against a scripted IMAP server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkInbox, decodeWords, fromBase64, imapString, parseFetches, parseStatus, ResponseReader, toBase64, utf8Decode, utf8Encode, type MailTransport } from "../src/mail-imap";
import {
  hostAllowed,
  mailPath,
  mailWatchScript,
  parseMailWatchCall,
  parseQuiet,
  parseWatchAccount,
  plannedNotices,
  secretKey,
  silenced,
  statusFor,
  tokenEndpointAllowed,
  type WatchAccount,
} from "../src/mail-watch";
import { secretStore, WatchStore, type SecretStore } from "../src/mail-watch-store";
import { errorCode, refreshAccess, REFUSED_PAUSE, runMailCheck, type RunDeps } from "../src/mail-watch-run";
import { bridgeScript } from "../src/bridge-script";
import { fromBridge } from "../src/bridge-token";

const root = join(__dirname, "..");

// ---- A scripted IMAP server ----

// Answers each command line the client sends with the handler's lines; the
// client's bytes are kept to look at.
function imapServer(handler: (command: string, tag: string) => string[], greeting = "* OK IMAP ready") {
  const sent: string[] = [];
  const queue: Uint8Array[] = [utf8Encode(`${greeting}\r\n`)];
  let closed = false;
  let pendingLiteral = 0;
  let idle = 0;
  let partial = "";
  let buffer = "";
  const transport: MailTransport = {
    async write(data) {
      buffer += utf8Decode(data);
      for (;;) {
        if (pendingLiteral) {
          if (Buffer.byteLength(buffer) < pendingLiteral) return;
          let chars = 0;
          for (let bytes = 0; bytes < pendingLiteral; chars++) bytes += Buffer.byteLength(buffer[chars]);
          buffer = buffer.slice(chars);
          pendingLiteral = 0;
        }
        const end = buffer.indexOf("\r\n");
        if (end < 0) return;
        // A line after a literal continues the command before it.
        const line = partial + buffer.slice(0, end);
        partial = "";
        buffer = buffer.slice(end + 2);
        const literal = /\{(\d+)\}$/.exec(line);
        if (literal) {
          pendingLiteral = Number(literal[1]);
          partial = line + "<literal>";
          queue.push(utf8Encode("+ go ahead\r\n"));
          continue;
        }
        sent.push(line);
        const [tag] = line.split(" ");
        for (const answer of handler(line, tag)) queue.push(utf8Encode(answer.replace(/^TAG/, tag) + "\r\n"));
      }
    },
    async read() {
      if (queue.length) return queue.shift()!;
      if (closed) return null;
      // Nothing to say: the client waits for nothing that will come.
      await new Promise((resolve) => setImmediate(resolve));
      if (++idle > 200) throw new Error(`stuck after: ${sent.at(-1)}`);
      return new Uint8Array(0);
    },
    close() {
      closed = true;
    },
  };
  return { transport, sent, isClosed: () => closed };
}

const standard = (status: string, fetches: string[] = []) => (command: string) => {
  if (/ LOGIN /.test(command) || / AUTHENTICATE /.test(command)) return ["TAG OK signed in"];
  if (/ STATUS /.test(command)) return [`* STATUS INBOX (${status})`, "TAG OK STATUS done"];
  if (/ EXAMINE /.test(command)) return ["* 3 EXISTS", "TAG OK [READ-ONLY] EXAMINE done"];
  if (/ UID FETCH /.test(command)) return [...fetches, "TAG OK FETCH done"];
  if (/ LOGOUT$/.test(command)) return ["* BYE", "TAG OK bye"];
  return ["TAG BAD unknown"];
};

test("bytes: base64 and UTF-8 both ways", () => {
  const text = "Grüße 🎉 ünd ✓";
  assert.equal(utf8Decode(utf8Encode(text)), text);
  assert.equal(toBase64(utf8Encode("hello")), Buffer.from("hello").toString("base64"));
  assert.equal(toBase64(utf8Encode("hi")), "aGk=");
  assert.equal(utf8Decode(fromBase64(Buffer.from(text).toString("base64"))), text);
  assert.equal(utf8Decode(Uint8Array.from([0xff, 0x41])), "\ufffdA");
});

test("encoded words in subjects and names", () => {
  assert.equal(decodeWords("=?UTF-8?B?R3LDvMOfZQ==?="), "Grüße");
  assert.equal(decodeWords("=?ISO-8859-1?Q?Gr=FC=DFe_aus_K=F6ln?="), "Grüße aus Köln");
  assert.equal(decodeWords("=?utf-8?q?Hallo?= =?utf-8?q?_Welt?="), "Hallo Welt");
  assert.equal(decodeWords("plain text"), "plain text");
  assert.equal(decodeWords("=?windows-1252?Q?=80uro?="), "€uro");
});

test("responses with literals are read whole, however the bytes arrive", async () => {
  const chunks = ["* 1 FETCH (UID 7 ENVELOPE (NIL {5}\r\nHal", "lo NIL NIL NIL NIL NIL NIL NIL NIL))\r\nA1 OK", " done\r\n"].map(utf8Encode);
  const reader = new ResponseReader({ write: async () => {}, read: async () => chunks.shift() ?? null, close() {} });
  const first = await reader.next();
  assert.equal(utf8Decode(first.literals[0]), "Hallo");
  assert.equal(parseFetches([first])[0].mail.subject, "Hallo");
  assert.equal((await reader.next()).line, "A1 OK done");
});

test("STATUS and FETCH answers are parsed", () => {
  assert.deepEqual(parseStatus([{ line: "* STATUS INBOX (UIDNEXT 120 UIDVALIDITY 9 UNSEEN 4)", literals: [] }]), { uidNext: 120, uidValidity: 9, unseen: 4 });
  assert.deepEqual(parseStatus([{ line: '* STATUS "INBOX" (UNSEEN 0 UIDVALIDITY 3 UIDNEXT 5)', literals: [] }]), { uidNext: 5, uidValidity: 3, unseen: 0 });
  assert.equal(parseStatus([{ line: "* STATUS INBOX (UNSEEN 1)", literals: [] }]), null);
  const [mail] = parseFetches([
    {
      line: '* 4 FETCH (UID 118 FLAGS (\\Recent) ENVELOPE ("Mon, 21 Dec 2026 10:00:00 +0100" "=?UTF-8?Q?Rechnung_f=C3=BCr_Dezember?=" (("=?UTF-8?B?SsO8cmdlbg==?=" NIL "juergen" "example.org")) NIL NIL NIL NIL NIL NIL "<a@b>"))',
      literals: [],
    },
  ]);
  assert.deepEqual({ uid: mail.uid, seen: mail.seen }, { uid: 118, seen: false });
  assert.equal(mail.mail.from, "Jürgen");
  assert.equal(mail.mail.fromAddress, "juergen@example.org");
  assert.equal(mail.mail.subject, "Rechnung für Dezember");
});

test("the first check only takes the inbox's state", async () => {
  const server = imapServer(standard("UIDNEXT 120 UIDVALIDITY 9 UNSEEN 4"));
  const result = await checkInbox(server.transport, { user: "me@example.org", auth: { kind: "password", password: "secret" }, state: null });
  assert.deepEqual(result, { state: { uidValidity: 9, uidNext: 120 }, unseen: 4, mails: [], newCount: 0 });
  assert.ok(!server.sent.some((line) => /EXAMINE|FETCH/.test(line)), "no envelopes on the first run");
  assert.ok(server.sent.some((line) => / LOGOUT$/.test(line)));
  assert.ok(server.isClosed());
});

test("new unread mail since the last check: envelopes only, read-only, never bodies", async () => {
  const fetches = [
    '* 1 FETCH (UID 117 FLAGS () ENVELOPE (NIL "old" (("Old" NIL "o" "x.org")) NIL NIL NIL NIL NIL NIL NIL))',
    '* 2 FETCH (UID 118 FLAGS (\\Seen) ENVELOPE (NIL "read elsewhere" (("A" NIL "a" "x.org")) NIL NIL NIL NIL NIL NIL NIL))',
    '* 3 FETCH (UID 119 FLAGS () ENVELOPE (NIL "Hello" ((NIL NIL "bob" "x.org")) NIL NIL NIL NIL NIL NIL NIL))',
    '* 4 FETCH (UID 120 FLAGS () ENVELOPE (NIL "Meeting" (("Carol" NIL "carol" "x.org")) NIL NIL NIL NIL NIL NIL NIL))',
  ];
  const server = imapServer(standard("UIDNEXT 121 UIDVALIDITY 9 UNSEEN 3", fetches));
  const result = await checkInbox(server.transport, { user: "me@example.org", auth: { kind: "password", password: "secret" }, state: { uidValidity: 9, uidNext: 118 } });
  assert.equal(result.newCount, 2);
  assert.deepEqual(
    result.mails.map((m) => [m.uid, m.from, m.subject]),
    [
      [120, "Carol", "Meeting"],
      [119, "bob@x.org", "Hello"],
    ],
  );
  assert.ok(server.sent.some((line) => / EXAMINE INBOX$/.test(line)));
  assert.ok(server.sent.some((line) => / UID FETCH 118:\* \(UID FLAGS ENVELOPE\)$/.test(line)));
  assert.ok(!server.sent.some((line) => /BODY|RFC822|SELECT|STORE/.test(line)));
});

test("a rebuilt inbox (new UIDVALIDITY) starts afresh without notifications", async () => {
  const server = imapServer(standard("UIDNEXT 5 UIDVALIDITY 10 UNSEEN 2"));
  const result = await checkInbox(server.transport, { user: "u", auth: { kind: "password", password: "p" }, state: { uidValidity: 9, uidNext: 300 } });
  assert.deepEqual(result.state, { uidValidity: 10, uidNext: 5 });
  assert.equal(result.newCount, 0);
});

test("passwords with quotes go quoted with escapes, non-ASCII as a literal", async () => {
  assert.deepEqual(imapString('pa"ss\\word'), { quoted: '"pa\\"ss\\\\word"' });
  assert.ok("literal" in imapString("pässwort"));
  const server = imapServer(standard("UIDNEXT 2 UIDVALIDITY 1 UNSEEN 0"));
  await checkInbox(server.transport, { user: "me", auth: { kind: "password", password: "pässwort" }, state: null });
  assert.match(server.sent[0], /^F1 LOGIN "me" \{9\}<literal>$/);
});

test("OAuth signs in with XOAUTH2; a refused sign-in is an auth error", async () => {
  const server = imapServer(standard("UIDNEXT 2 UIDVALIDITY 1 UNSEEN 0"));
  await checkInbox(server.transport, { user: "me@outlook.com", auth: { kind: "oauth", accessToken: "AT" }, state: null });
  const [, , sasl] = server.sent[0].split(" ").slice(1);
  assert.equal(Buffer.from(sasl, "base64").toString(), "user=me@outlook.com\u0001auth=Bearer AT\u0001\u0001");

  const refusing = imapServer((command) => (/AUTHENTICATE/.test(command) ? ["+ eyJzdGF0dXMiOiI0MDAifQ=="] : command === "" ? ["F1 NO AUTHENTICATE failed"] : ["TAG BAD"]));
  await assert.rejects(checkInbox(refusing.transport, { user: "me", auth: { kind: "oauth", accessToken: "bad" }, state: null }), (error: unknown) => errorCode(error) === "auth");
  assert.ok(refusing.isClosed());
});

// ---- The handover ----

const account = (patch: Record<string, unknown> = {}) => ({
  accountId: "abc123def456",
  label: "Arbeit",
  host: "imap.example.org",
  port: 993,
  tls: true,
  user: "me@example.org",
  auth: { kind: "password", password: "secret" },
  revision: "rev-0001abcd",
  ...patch,
});

test("the handover is checked: hosts, port, TLS, ids, auth", () => {
  assert.ok(parseWatchAccount(account()));
  assert.equal(parseWatchAccount(account({ host: "IMAP.Example.org." }))?.host, "imap.example.org");
  for (const host of ["localhost", "127.0.0.1", "10.0.0.5", "[::1]", "::1", "mail.local", "nas.lan", "printer.home.arpa", "intranet", "a..b", "x.internal", "1.2.3.4"]) assert.equal(parseWatchAccount(account({ host })), null, host);
  assert.equal(parseWatchAccount(account({ port: 143 })), null);
  assert.equal(parseWatchAccount(account({ tls: false })), null);
  assert.equal(parseWatchAccount(account({ accountId: "../etc" })), null);
  assert.equal(parseWatchAccount(account({ auth: { kind: "password", password: "a\r\nb" } })), null);
  assert.equal(parseWatchAccount(account({ revision: "x" })), null);
  assert.equal(parseWatchAccount(null), null);
  const oauth = { kind: "oauth", refreshToken: "RT", tokenEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/token", clientId: "1234-abcd", scope: "offline_access" };
  assert.ok(parseWatchAccount(account({ auth: oauth })));
  assert.equal(parseWatchAccount(account({ auth: { ...oauth, tokenEndpoint: "https://evil.example/token" } })), null);
  assert.equal(parseWatchAccount(account({ auth: { ...oauth, tokenEndpoint: "http://login.microsoftonline.com/x" } })), null);
  assert.ok(tokenEndpointAllowed("https://oauth2.googleapis.com/token"));
  assert.ok(!tokenEndpointAllowed("https://oauth2.googleapis.com:8443/token"));
  assert.ok(hostAllowed("outlook.office365.com"));
  assert.ok(!hostAllowed("0x7f.1"));
});

test("the page's calls are checked", () => {
  assert.deepEqual(parseMailWatchCall({ id: "m1", op: "status" }), { id: "m1", op: "status" });
  assert.equal(parseMailWatchCall({ id: "m1", op: "watch", account: account({ port: 25 }) }), null);
  assert.equal(parseMailWatchCall({ id: "m1", op: "unwatch", accountId: "A B" }), null);
  assert.equal(parseMailWatchCall({ id: "<script>", op: "status" }), null);
  assert.equal(parseMailWatchCall({ id: "m1", op: "delete" }), null);
  assert.deepEqual(parseMailWatchCall({ id: "m2", op: "quiet", quiet: { dndUntil: 5, quiet: { from: 1320, to: 420, timeZone: "Europe/Berlin" } } }), {
    id: "m2",
    op: "quiet",
    quiet: { dndUntil: 5, quiet: { from: 1320, to: 420, timeZone: "Europe/Berlin" } },
  });
  assert.equal(mailWatchScript({ id: "m1", ok: true, x: "</script>" }).includes("</script>"), false);
});

test("Nicht stören: by hand and in the quiet hours", () => {
  const noon = Date.UTC(2026, 11, 21, 12, 0);
  assert.equal(silenced(null, noon), false);
  assert.equal(silenced(parseQuiet({ dndUntil: noon + 1000 }), noon), true);
  assert.equal(silenced(parseQuiet({ dndUntil: noon - 1000 }), noon), false);
  assert.equal(silenced(parseQuiet({ quiet: { from: 11 * 60, to: 13 * 60, timeZone: "UTC" } }), noon), true);
  assert.equal(silenced(parseQuiet({ quiet: { from: 22 * 60, to: 7 * 60, timeZone: "UTC" } }), noon), false);
  assert.equal(silenced(parseQuiet({ quiet: { from: 22 * 60, to: 7 * 60, timeZone: "UTC" } }), Date.UTC(2026, 11, 21, 23, 0)), true);
});

test("notifications: three at most per account, the rest as one", () => {
  const mails = [5, 4, 3, 2, 1].map((uid) => ({ uid, from: `S${uid}`, subject: uid === 4 ? "" : `Subject ${uid}` }));
  const notices = plannedNotices({ profile: "p1", accountId: "acc1", label: "Work" }, { mails, newCount: 7 }, { noSubject: "(no subject)", more: (n) => `${n} more`, unknownSender: "?" });
  assert.equal(notices.length, 4);
  assert.deepEqual(notices[0], { id: "mail-p1-acc1-5", title: "S5", subtitle: "Work", body: "Subject 5", path: "/#mail/acc1/INBOX/5", profile: "p1" });
  assert.equal(notices[1].body, "(no subject)");
  assert.deepEqual([notices[3].body, notices[3].path], ["4 more", "/#mail/acc1/INBOX"]);
  assert.equal(mailPath("../x", 3), "/#mail");
});

// ---- Storage ----

function memory(): SecretStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, get: (k) => map.get(k) ?? null, set: (k, v) => (map.set(k, v), true), remove: (k) => void map.delete(k) };
}

test("storage: the sign-in in its own item, the list without secrets, gone with the profile", () => {
  const kv = memory();
  const store = new WatchStore(kv);
  const parsed = parseWatchAccount(account()) as WatchAccount;
  assert.equal(store.watch("p1", parsed), "ok");
  assert.equal(store.watch("p2", { ...parsed, accountId: "zzz" }), "ok");
  assert.ok(!kv.map.get("flowplan.mailWatch")!.includes("secret"), "no password in the list");
  assert.deepEqual(store.account("p1", parsed.accountId), parsed);
  store.record("p1", parsed.accountId, parsed.revision, { state: { uidValidity: 1, uidNext: 9 }, unseen: 2 });
  // The same server with a new password keeps the state; another host does not.
  store.watch("p1", { ...parsed, auth: { kind: "password", password: "new" }, revision: "rev-0002abcd" });
  assert.deepEqual(store.entries().find((e) => e.profile === "p1")?.state, { uidValidity: 1, uidNext: 9 });
  assert.equal(store.record("p1", parsed.accountId, parsed.revision, { unseen: 99 }), false, "an old check does not overwrite");
  store.watch("p1", { ...parsed, host: "imap.other.org", revision: "rev-0003abcd" });
  assert.equal(store.entries().find((e) => e.profile === "p1")?.state, null);
  assert.deepEqual(statusFor(store.entries(), "p1"), [{ accountId: parsed.accountId, revision: "rev-0003abcd", checkedAt: null, error: null }]);
  store.forgetProfile("p1");
  assert.equal(kv.map.has(secretKey("p1", parsed.accountId)), false);
  assert.deepEqual(store.entries().map((e) => e.profile), ["p2"]);
  store.keepProfiles(["p3"]);
  assert.equal(kv.map.size, 0);
});

test("storage: at most ten inboxes", () => {
  const store = new WatchStore(memory());
  const parsed = parseWatchAccount(account()) as WatchAccount;
  for (let i = 0; i < 10; i++) assert.equal(store.watch("p1", { ...parsed, accountId: `a${i}` }), "ok");
  assert.equal(store.watch("p1", { ...parsed, accountId: "a10" }), "limit");
  assert.equal(store.watch("p1", { ...parsed, accountId: "a3", revision: "rev-9999abcd" }), "ok");
});

// ---- A run ----

function deps(store: WatchStore, server: ReturnType<typeof imapServer>, patch: Partial<RunDeps> = {}) {
  const shown: string[] = [];
  let badge = -1;
  const d: RunDeps = {
    store,
    servers: new Map([["p1", "https://flowplan.example.com"]]),
    connect: async () => server.transport,
    fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }),
    now: () => Date.UTC(2026, 11, 21, 12, 0),
    texts: { noSubject: "(no subject)", more: (n) => `${n} more`, unknownSender: "?" },
    mayNotify: true,
    notify: async (notice) => void shown.push(`${notice.title}: ${notice.body}`),
    setBadge: async (n) => void (badge = n),
    ...patch,
  };
  return { d, shown, badge: () => badge };
}

test("a run notifies new mail, keeps the state and sets the badge", async () => {
  const store = new WatchStore(memory());
  const parsed = parseWatchAccount(account()) as WatchAccount;
  store.watch("p1", parsed);
  store.record("p1", parsed.accountId, parsed.revision, { state: { uidValidity: 9, uidNext: 120 } });
  const server = imapServer(standard("UIDNEXT 121 UIDVALIDITY 9 UNSEEN 6", ['* 9 FETCH (UID 120 FLAGS () ENVELOPE (NIL "Hi" (("Ann" NIL "ann" "x.org")) NIL NIL NIL NIL NIL NIL NIL))']));
  const run = deps(store, server);
  await runMailCheck(run.d, { notify: true });
  assert.deepEqual(run.shown, ["Ann: Hi"]);
  assert.equal(run.badge(), 6);
  const [entry] = store.entries();
  assert.deepEqual([entry.state, entry.unseen, entry.error], [{ uidValidity: 9, uidNext: 121 }, 6, null]);
});

test("a run in Nicht stören or without permission stays silent but keeps the state", async () => {
  const store = new WatchStore(memory());
  const parsed = parseWatchAccount(account()) as WatchAccount;
  store.watch("p1", parsed);
  store.record("p1", parsed.accountId, parsed.revision, { state: { uidValidity: 9, uidNext: 120 } });
  store.setQuiet("p1", { dndUntil: Date.UTC(2026, 11, 21, 13, 0), quiet: null });
  const server = imapServer(standard("UIDNEXT 121 UIDVALIDITY 9 UNSEEN 1", ['* 9 FETCH (UID 120 FLAGS () ENVELOPE (NIL "Hi" NIL NIL NIL NIL NIL NIL NIL NIL))']));
  const run = deps(store, server);
  await runMailCheck(run.d, { notify: true });
  assert.deepEqual(run.shown, []);
  assert.equal(store.entries()[0].state?.uidNext, 121);
});

test("a run drops inboxes of profiles that are gone, and records errors", async () => {
  const store = new WatchStore(memory());
  const parsed = parseWatchAccount(account()) as WatchAccount;
  store.watch("gone", parsed);
  store.watch("p1", parsed);
  const server = imapServer((command) => (/LOGIN/.test(command) ? ["TAG NO [AUTHENTICATIONFAILED] wrong"] : ["TAG BAD"]));
  const run = deps(store, server);
  await runMailCheck(run.d, { notify: true });
  assert.deepEqual(store.entries().map((e) => [e.profile, e.error]), [["p1", "auth"]]);
  assert.equal(run.badge(), 0);
});

test("OAuth: the refresh goes to the provider with the instance's origin; a rotated token is kept", async () => {
  const store = new WatchStore(memory());
  const auth = { kind: "oauth", refreshToken: "RT1", tokenEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/token", clientId: "client-1", scope: "offline_access" };
  const parsed = parseWatchAccount(account({ auth })) as WatchAccount;
  store.watch("p1", parsed);
  const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
  const server = imapServer(standard("UIDNEXT 2 UIDVALIDITY 1 UNSEEN 0"));
  const run = deps(store, server, {
    fetch: async (url, init) => {
      calls.push({ url, headers: init.headers, body: init.body });
      return { ok: true, status: 200, json: async () => ({ access_token: "AT", refresh_token: "RT2" }) };
    },
  });
  await runMailCheck(run.d, { notify: true });
  assert.equal(calls[0].url, auth.tokenEndpoint);
  assert.equal(calls[0].headers.Origin, "https://flowplan.example.com");
  assert.match(calls[0].body, /grant_type=refresh_token/);
  assert.match(calls[0].body, /refresh_token=RT1/);
  const stored = store.account("p1", parsed.accountId)!;
  assert.equal(stored.auth.kind === "oauth" && stored.auth.refreshToken, "RT2");
  await assert.rejects(
    refreshAccess(auth as never, null, async () => ({ ok: false, status: 400, json: async () => ({ error: "invalid_grant" }) })),
    (error: unknown) => errorCode(error) === "auth",
  );
});

test("a refused sign-in is not tried again for hours, a new one at once; a busy server is no refusal", async () => {
  const store = new WatchStore(memory());
  const parsed = parseWatchAccount(account()) as WatchAccount;
  store.watch("p1", parsed);
  let time = Date.UTC(2026, 11, 21, 12, 0);
  let connected = 0;
  let line = "TAG NO [UNAVAILABLE] try later";
  const server = () => imapServer((command) => (/LOGIN/.test(command) ? [line] : ["TAG BAD"]));
  const run = deps(store, server(), { now: () => time, connect: async () => (connected++, server().transport) });
  await runMailCheck(run.d, { notify: true });
  assert.equal(store.entries()[0].error, "network");
  line = "TAG NO [AUTHENTICATIONFAILED] wrong";
  await runMailCheck(run.d, { notify: true });
  assert.deepEqual([connected, store.entries()[0].error], [2, "auth"]);
  time += 15 * 60_000;
  await runMailCheck(run.d, { notify: true });
  assert.equal(connected, 2, "the provider is left alone");
  store.watch("p1", { ...parsed, auth: { kind: "password", password: "new" }, revision: "rev-0002abcd" });
  await runMailCheck(run.d, { notify: true });
  assert.equal(connected, 3, "a new sign-in is tried at once");
  time += REFUSED_PAUSE;
  await runMailCheck(run.d, { notify: true });
  assert.equal(connected, 4);
});

test("a check whose time is up closes its connection, also one that opens afterwards", async () => {
  const store = new WatchStore(memory());
  store.watch("p1", parseWatchAccount(account()) as WatchAccount);
  let closed = 0;
  const silent = { write: async () => {}, read: () => new Promise<never>(() => {}), close: () => void closed++ };
  await runMailCheck(deps(store, imapServer(() => []), { connect: async () => silent, timeoutMs: 20 }).d, { notify: true });
  assert.ok(closed > 0);
  assert.equal(store.entries()[0].error, "network");
  closed = 0;
  let open = (_: typeof silent) => {};
  await runMailCheck(deps(store, imapServer(() => []), { connect: () => new Promise((resolve) => (open = resolve)), timeoutMs: 20 }).d, { notify: true });
  open(silent);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(closed, 1);
});

test("the background task joins a quiet run under way: its new mail is announced, once", async () => {
  const store = new WatchStore(memory());
  const parsed = parseWatchAccount(account()) as WatchAccount;
  store.watch("p1", parsed);
  store.record("p1", parsed.accountId, parsed.revision, { state: { uidValidity: 9, uidNext: 120 } });
  const server = imapServer(standard("UIDNEXT 121 UIDVALIDITY 9 UNSEEN 1", ['* 9 FETCH (UID 120 FLAGS () ENVELOPE (NIL "Hi" (("Ann" NIL "ann" "x.org")) NIL NIL NIL NIL NIL NIL NIL))']));
  const run = deps(store, server);
  await Promise.all([runMailCheck(run.d, { notify: false }), runMailCheck(run.d, { notify: true })]);
  assert.deepEqual(run.shown, ["Ann: Hi"]);
});

test("storage that cannot be read now loses nothing; no known profile forgets nothing", async () => {
  const kv = memory();
  const store = new WatchStore(kv);
  const parsed = parseWatchAccount(account()) as WatchAccount;
  store.watch("p1", parsed);
  const before = new Map(kv.map);
  const locked = new WatchStore({ ...kv, get: () => { throw new Error("locked"); } });
  assert.equal(locked.watch("p1", { ...parsed, accountId: "other" }), "failed");
  await assert.rejects(runMailCheck(deps(locked, imapServer(() => [])).d, { notify: true }));
  // Only the sign-in's own item fails.
  const half = new WatchStore({ ...kv, get: (key) => { if (key !== "flowplan.mailWatch") throw new Error("locked"); return kv.get(key); } });
  await runMailCheck(deps(half, imapServer(() => [])).d, { notify: true });
  await runMailCheck(deps(store, imapServer(() => []), { servers: new Map() }).d, { notify: true });
  assert.deepEqual(kv.map, before);
});

test("a deleted item reads as gone at once, and one written meanwhile survives the deletion", async () => {
  const map = new Map<string, string>();
  const waiting: (() => void)[] = [];
  const kv = secretStore({ get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v), remove: (k) => new Promise((resolve) => waiting.push(() => (map.delete(k), resolve()))) });
  kv.set("a", "secret");
  kv.remove("a");
  assert.equal(kv.get("a"), null);
  assert.notEqual(map.get("a"), "secret", "overwritten before the deletion");
  kv.set("a", "new");
  assert.equal(kv.get("a"), "new");
  waiting.forEach((go) => go());
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(kv.get("a"), "new");
  kv.remove("a");
  waiting.pop()!();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(map.has("a"), false);
});

test("a rotated token does not replace a sign-in handed over meanwhile", () => {
  const store = new WatchStore(memory());
  const parsed = parseWatchAccount(account()) as WatchAccount;
  store.watch("p1", { ...parsed, revision: "rev-0002abcd" });
  store.updateAuth("p1", parsed.accountId, parsed.revision, { kind: "password", password: "old" });
  assert.deepEqual(store.account("p1", parsed.accountId)?.auth, parsed.auth);
});

// ---- The bridge ----

test("the bridge offers mailWatch only where the module is, and posts checked calls", async () => {
  const server = "https://flowplan.example.com";
  const posted: Record<string, unknown>[] = [];
  const listeners = new Map<string, ((event: { detail: unknown }) => void)[]>();
  const addEventListener = (type: string, listener: (event: { detail: unknown }) => void) => listeners.set(type, [...(listeners.get(type) || []), listener]);
  const window: Record<string, unknown> = { ReactNativeWebView: { postMessage: (data: string) => posted.push(JSON.parse(data)) }, addEventListener };
  window.top = window;
  window.origin = server;
  const token = "window-token-0123456789";
  const load = (mailWatch: boolean) => {
    delete window.FlowplanApp;
    new Function("window", "location", "navigator", "document", "addEventListener", "matchMedia", "requestAnimationFrame", "MutationObserver", "getComputedStyle", "setTimeout", bridgeScript({ server, platform: "android", version: "1", switcherToken: token, mailWatch }))(
      window,
      { origin: server },
      {},
      { documentElement: { append() {} }, head: { append() {} }, body: null, createElement: () => ({}) },
      addEventListener,
      () => ({ addEventListener() {} }),
      () => 1,
      class {},
      () => ({}),
      () => 0,
    );
    return window.FlowplanApp as { mailWatch?: { version: number; status(): Promise<unknown>; watch(a: unknown): Promise<unknown> } };
  };
  assert.equal(load(false).mailWatch, undefined);
  const app = load(true);
  assert.equal(app.mailWatch?.version, 1);
  const answer = app.mailWatch!.watch(account());
  const message = posted.find((m) => m.type === "mailWatch")!;
  assert.equal(message.op, "watch");
  // The app takes it only with the top frame's token (bridge-token.ts).
  assert.ok(fromBridge(message as never, token));
  assert.ok(!fromBridge({ ...message, token: "guess" } as never, token));
  assert.ok(parseMailWatchCall(message as never));
  for (const listener of listeners.get("flowplan:mail-watch") || []) listener({ detail: { id: message.id, ok: true } });
  assert.deepEqual(await answer, { id: message.id, ok: true });

  const shell = readFileSync(join(root, "src/screens/Shell.tsx"), "utf8");
  assert.match(shell, /message\.type === "mailWatch"\) \{\s*if \(showingCopyRef\.current \|\| !onServer\(\)\) return;/);
});

test("signed out or the profile removed: its inboxes are no longer watched", () => {
  const app = readFileSync(join(root, "src/App.tsx"), "utf8");
  assert.match(app, /leaveWidgetPush\(id\);\s*\/\/[^\n]*\n\s*forgetMailWatches\(id\);/);
  assert.match(app, /store\.forgetAppDevice\(id\);\s*forgetMailWatches\(id\);/);
  const native = readFileSync(join(root, "src/native/mail-watch.ts"), "utf8");
  assert.match(native, /AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, requireAuthentication: false/);
});
