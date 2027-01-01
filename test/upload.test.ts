// Files with the platform's uploader (src/upload.ts, yannicschuller/flowplan#403):
// fields, headers, the Idempotency-Key and its retry, 401, the error detail
// and the timeout – with a fake native uploader.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanDetail, detailOf, errorDetail, platformUploader, uploadFile, type NativeUploadRequest } from "../src/upload";
import { uploadCapture, widgetAction, widgetOptions } from "../src/widgets/api";
import { captureTargets, saveImport, saveScan } from "../src/capture";
import { saveShare } from "../src/android/share";
import { strings } from "../src/i18n";

const SERVER = "https://notes.example.com";
const FILE = { uri: "file:///data/user/0/app.flowplan.mobile/cache/shared/0-a.pdf", name: "a.pdf", type: "application/pdf" };
const base = { url: `${SERVER}/api/mobile/capture/save?lang=en`, server: SERVER, token: "fpd_secret123", file: FILE, fields: { targetId: "p", place: "append" }, timeoutMs: 5000 };

// Answers in turn: a status and body, or an error to throw.
function fakeUploader(answers: ({ status: number; body: unknown } | Error)[]) {
  const calls: NativeUploadRequest[] = [];
  const uploader = async (request: NativeUploadRequest) => {
    calls.push(request);
    const answer = answers[Math.min(calls.length - 1, answers.length - 1)];
    if (answer instanceof Error) throw answer;
    return { status: answer.status, body: typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body) };
  };
  return { calls, uploader };
}

const coded = (code: string, message: string) => Object.assign(new Error(message), { code });

test("the file, its fields and the headers go to the uploader", async () => {
  const { calls, uploader } = fakeUploader([{ status: 200, body: { pageId: "p", url: "/#page=p" } }]);
  const result = await uploadFile<{ url: string }>({ ...base, idempotencyKey: "key-1" }, uploader, 0);
  assert.deepEqual(result, { ok: true, value: { pageId: "p", url: "/#page=p" } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, base.url);
  assert.deepEqual(calls[0].file, FILE);
  assert.deepEqual(calls[0].fields, { targetId: "p", place: "append" });
  assert.deepEqual(calls[0].headers, { Authorization: "Bearer fpd_secret123", Accept: "application/json", "Idempotency-Key": "key-1" });
  assert.ok(calls[0].signal && !calls[0].signal.aborted);
});

test("not wanted any more: the upload ends at once and does not go again", async () => {
  const stop = new AbortController();
  const signals: AbortSignal[] = [];
  const upload = uploadFile({ ...base, idempotencyKey: "k", stop: stop.signal }, ({ signal }) => (signals.push(signal!), new Promise(() => {})), 0);
  stop.abort();
  assert.equal((await upload).ok, false);
  assert.deepEqual(signals.map((signal) => signal.aborted), [true]);
  // Through fetch (iOS) as well, and before it began.
  const sent: unknown[] = [];
  const through = await saveImport({ server: base.server, token: base.token, lang: "en" }, { targetId: "p", file: FILE }, async () => (sent.push(1), new Promise<never>(() => {})), "k", null, undefined, stop.signal);
  assert.deepEqual([through.ok, sent.length], [false, 1]);
});

test("with a key: no answer or a gateway error goes once more with the same key; refusals do not", async () => {
  const network = fakeUploader([coded("ERR_UNABLE_TO_UPLOAD", "Unable to upload a file: timeout"), { status: 200, body: { ok: true } }]);
  assert.ok((await uploadFile({ ...base, idempotencyKey: "k" }, network.uploader, 0)).ok);
  assert.equal(network.calls.length, 2);
  assert.equal(network.calls[1].headers["Idempotency-Key"], "k");
  const gateway = fakeUploader([{ status: 503, body: "<html>" }, { status: 200, body: { ok: true } }]);
  assert.ok((await uploadFile({ ...base, idempotencyKey: "k" }, gateway.uploader, 0)).ok);
  assert.equal(gateway.calls.length, 2);
  const busy = fakeUploader([{ status: 409, body: { code: "idempotency_in_progress", error: "still" } }, { status: 200, body: { ok: true } }]);
  assert.ok((await uploadFile({ ...base, idempotencyKey: "k" }, busy.uploader, 0)).ok);
  assert.equal(busy.calls.length, 2);
  // At most twice.
  const down = fakeUploader([{ status: 502, body: "" }]);
  assert.deepEqual(await uploadFile({ ...base, idempotencyKey: "k" }, down.uploader, 0), { ok: false, status: 502, error: "", detail: "HTTP 502" });
  assert.equal(down.calls.length, 2);
  // A refusal with the instance's sentence: once, its text, its status.
  const big = fakeUploader([{ status: 413, body: { error: "At most 10 MB per file." } }]);
  assert.deepEqual(await uploadFile({ ...base, idempotencyKey: "k" }, big.uploader, 0), { ok: false, status: 413, error: "At most 10 MB per file.", detail: "HTTP 413" });
  assert.equal(big.calls.length, 1);
  // Without a key nothing is sent twice.
  const once = fakeUploader([new Error("x")]);
  await uploadFile(base, once.uploader, 0);
  assert.equal(once.calls.length, 1);
});

test("401 is signed out, without a retry", async () => {
  const { calls, uploader } = fakeUploader([{ status: 401, body: { error: "Unauthorized" } }]);
  assert.deepEqual(await uploadFile({ ...base, idempotencyKey: "k" }, uploader, 0), { ok: false, signedOut: true });
  assert.equal(calls.length, 1);
});

test("an error says what happened – without the server's address, queries, tokens or paths", async () => {
  const failing = fakeUploader([
    coded("ERR_UNABLE_TO_UPLOAD", "Unable to upload a file: Failed to connect to notes.example.com/203.0.113.7:443 (https://notes.example.com/api/mobile/capture/save?lang=en&token=fpd_secret123)"),
  ]);
  const result = await uploadFile(base, failing.uploader, 0);
  assert.equal(result.ok, false);
  const detail = detailOf(result);
  assert.equal(detail, "ERR_UNABLE_TO_UPLOAD: Unable to upload a file: Failed to connect to <server>/<ip>:443 (<url>)");
  for (const secret of ["notes.example.com", "203.0.113.7", "fpd_secret123", "lang=en", "?"]) assert.ok(!detail.includes(secret), secret);
  // A file that cannot be read: its path does not show.
  assert.equal(
    errorDetail(coded("ERR_UNABLE_TO_UPLOAD", "Unable to upload a file: /data/user/0/app.flowplan.mobile/cache/shared/0-a.pdf (No such file or directory)"), SERVER),
    "ERR_UNABLE_TO_UPLOAD: Unable to upload a file: <path> (No such file or directory)",
  );
  assert.equal(errorDetail(new Error("open failed: file:///data/x/y.pdf"), SERVER), "open failed: <file>");
  assert.equal(errorDetail(new TypeError("Network request failed")), "TypeError: Network request failed");
  assert.equal(errorDetail(coded("ERR_UPLOAD_CANCELLED", "")), "ERR_UPLOAD_CANCELLED");
  assert.equal(errorDetail(null), "unknown error");
  assert.equal(cleanDetail("Authorization: Bearer abc.def failed for [2001:db8::1]:443"), "Authorization: Bearer <token> failed for <ip>:443");
  assert.equal(cleanDetail("HTTP/1.1 header application/pdf at 12:30"), "HTTP/1.1 header application/pdf at 12:30");
  assert.ok(cleanDetail("x".repeat(500)).length <= 300);
  // An HTTP answer that is not JSON.
  const html = fakeUploader([{ status: 200, body: "<html>proxy login</html>" }]);
  assert.deepEqual(await uploadFile(base, html.uploader, 0), { ok: false, status: 200, error: "", detail: "HTTP 200: no JSON answer" });
});

test("an upload that takes longer than its timeout is aborted and says so", async () => {
  let aborted = false;
  const hanging = async (request: NativeUploadRequest) =>
    new Promise<{ status: number; body: string }>((_, reject) => {
      request.signal?.addEventListener("abort", () => {
        aborted = true;
        const error = new Error("The operation was aborted.");
        error.name = "AbortError";
        reject(error);
      });
    });
  const result = await uploadFile({ ...base, timeoutMs: 30 }, hanging, 0);
  assert.equal(aborted, true);
  assert.deepEqual(result, { ok: false, status: 0, error: "", detail: "timeout (30 ms)" });
  // An uploader that ignores the signal ends at the timeout as well.
  const deaf = () => new Promise<{ status: number; body: string }>(() => {});
  assert.deepEqual(await uploadFile({ ...base, timeoutMs: 30 }, deaf, 0), { ok: false, status: 0, error: "", detail: "timeout (30 ms)" });
  assert.equal(errorDetail(new Error("x"), "", 120_000), "timeout (120 s)");
});

const settled = async () => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
};

test("a file on a slow line goes through as long as bytes go out; once nothing moves for two minutes it ends", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const seen: [number, number][] = [];
  const started: { move: (sent: number) => void; done: () => void; signal: AbortSignal }[] = [];
  const uploader = (request: NativeUploadRequest) =>
    new Promise<{ status: number; body: string }>((resolve) =>
      started.push({ move: (sent) => request.onProgress?.(sent, 1000), done: () => resolve({ status: 200, body: JSON.stringify({ ok: true }) }), signal: request.signal! }),
    );
  const connection = { server: SERVER, token: "t", lang: "en" };
  const input = { targetId: "p", type: "voice" as const, file: { uri: "file:///memo.m4a", name: "memo.m4a", type: "audio/m4a" } };
  const through = uploadCapture(connection, input, undefined, "voice-key", uploader, (sent, total) => seen.push([sent, total]));
  // Five times 100 seconds, then the answer: far longer than any fixed limit here.
  for (const sent of [200, 400, 600, 800, 1000]) {
    t.mock.timers.tick(100_000);
    started[0].move(sent);
  }
  started[0].done();
  assert.ok((await through).ok);
  assert.equal(started.length, 1);
  assert.deepEqual(seen, [200, 400, 600, 800, 1000].map((sent) => [sent, 1000]));
  // Gone silent halfway: ended after 120 s, once more, and what is known of it.
  let result: unknown;
  void uploadCapture(connection, input, undefined, "voice-key", uploader).then((value) => (result = value));
  for (const attempt of [1, 2]) {
    started[attempt].move(500);
    // The same count again is no byte.
    t.mock.timers.tick(119_000);
    started[attempt].move(500);
    assert.equal(started[attempt].signal.aborted, false);
    t.mock.timers.tick(1_000);
    assert.equal(started[attempt].signal.aborted, true);
    await settled();
    t.mock.timers.tick(500);
    await settled();
  }
  assert.deepEqual(result, { ok: false, status: 0, error: "", detail: "timeout (120 s)", begun: true });
});

test("requests end by themselves where the network stack does not: 20 s, with files 120 s without a byte", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const connection = { server: SERVER, token: "t", lang: "en" };
  // Neither an answer nor an ear for the signal.
  const deaf = () => new Promise<never>(() => {});
  const file = { uri: "file:///x.jpg", name: "x.jpg", type: "image/jpeg" };
  const draft = { title: "", text: "", url: "", files: [file, file].map((each) => ({ ...each, size: 1 })) };
  for (const [ms, ask] of [
    [20_000, () => widgetOptions(connection, "capture", undefined, deaf)],
    [20_000, () => captureTargets(connection, deaf)],
    [120_000, () => uploadCapture(connection, { targetId: "p", type: "photo", file }, deaf, "k", null)],
    [120_000, () => saveScan(connection, { targetId: "p", title: "S", text: "", file }, deaf, "k", null)],
    [120_000, () => saveShare(connection, "p", draft, deaf, "k", null)],
  ] as const) {
    let result: { ok: boolean } | undefined;
    void ask().then((value: { ok: boolean }) => (result = value));
    const attempts = ms === 20_000 ? 1 : 2;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      await settled();
      t.mock.timers.tick(ms - 1);
      await settled();
      assert.equal(result, undefined);
      t.mock.timers.tick(1);
      await settled();
      t.mock.timers.tick(500);
    }
    await settled();
    assert.deepEqual(result, { ok: false, status: 0, error: "", detail: `timeout (${ms / 1000} s)` });
  }
});

test("photos and voice memos (capture.upload) go with the native uploader, with their key", async () => {
  const { calls, uploader } = fakeUploader([new Error("reset"), { status: 200, body: { ok: true, action: "capture.upload", url: "/#page=p" } }]);
  const file = { uri: "file:///cache/recording-1.m4a", name: "voice-1.m4a", type: "audio/m4a" };
  const result = await uploadCapture({ server: SERVER, token: "t", lang: "fr" }, { targetId: "p", type: "voice", title: "Idée", file }, undefined, "voice-key", uploader);
  assert.ok(result.ok);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, `${SERVER}/api/mobile/widgets/action?lang=fr`);
  assert.deepEqual(calls[0].fields, { action: "capture.upload", targetId: "p", type: "voice", transcribe: "1", title: "Idée" });
  assert.deepEqual(calls[0].file, file);
  assert.ok(calls.every((call) => call.headers["Idempotency-Key"] === "voice-key"));
});

test("the fetch path keeps the error as well (iOS, several files, JSON actions)", async () => {
  const fetcher = async () => {
    throw new TypeError("Network request failed");
  };
  const result = await widgetAction({ server: SERVER, token: "t", lang: "en" }, "timer.stop", {}, fetcher, "k");
  assert.deepEqual(result, { ok: false, status: 0, error: "", detail: "TypeError: Network request failed" });
  const scan = await saveScan({ server: SERVER, token: "t", lang: "en" }, { targetId: "p", title: "S", text: "", file: { uri: "file:///x.pdf", name: "x.pdf" } }, async () => ({
    status: 500,
    ok: false,
    json: async () => ({ error: "Boom", code: "internal" }),
  }), "k", null);
  assert.deepEqual(scan, { ok: false, status: 500, error: "Boom", detail: "HTTP 500 internal" });
});

test("only the app has a native uploader; it is Android's expo-file-system multipart upload", () => {
  // In Node (the tests) – and so wherever navigator.product is not React Native – none.
  assert.equal(platformUploader(SERVER), null);
  const native = readFileSync(join(import.meta.dirname, "..", "src/native/upload.ts"), "utf8");
  assert.match(native, /Platform\.OS !== "android"\) return null/);
  assert.match(native, /uploadType: UploadType\.MULTIPART/);
  assert.match(native, /fieldName: "file"/);
  assert.match(native, /parameters: fields/);
  assert.match(native, /httpMethod: "POST"/);
  assert.match(native, /onProgress: \(\{ bytesSent, totalBytes \}\) => onProgress\?\.\(bytesSent, totalBytes\)/);
  // A pinned certificate (src/certs/pins.ts) keeps React Native's client.
  assert.match(native, /certificatePins\(\)/);
});

test("the screens show the detail under a failure, in every language", () => {
  for (const lang of ["de", "en", "fr", "zh"] as const) assert.match(strings[lang].errorDetails, /\{detail\}/, lang);
  for (const screen of ["Scan", "ShareCapture", "Capture"]) {
    const source = readFileSync(join(import.meta.dirname, "..", `src/screens/${screen}.tsx`), "utf8");
    assert.match(source, /detailOf\(/, screen);
    assert.match(source, /t\("errorDetails", \{ detail/, screen);
  }
});
