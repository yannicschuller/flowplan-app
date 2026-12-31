// Files to an instance as a form (src/form-request.ts): through React
// Native's XMLHttpRequest, not through the app's fetch, which refuses them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { instanceFetch, setHeaderSource } from "../src/custom-headers";
import { sendForm, type FormRequest } from "../src/form-request";
import { uploadCapture } from "../src/widgets/api";

// React Native's FormData, as far as it matters here.
type Part = { fieldName: string; headers: Record<string, string>; string?: string; uri?: string; name?: string };
class NativeForm {
  private own: [string, unknown][] = [];
  append(name: string, value: unknown) {
    this.own.push([name, value]);
  }
  getParts(): Part[] {
    return this.own.map(([fieldName, value]): Part => {
      const disposition = `form-data; name="${fieldName}"`;
      if (typeof value === "string") return { fieldName, string: value, headers: { "content-disposition": disposition } };
      const file = value as { uri: string; name: string; type: string };
      return { fieldName, ...file, headers: { "content-disposition": `${disposition}; filename="${encodeURIComponent(file.name)}"`, "content-type": file.type } };
    });
  }
}

class FakeRequest {
  static last: FakeRequest;
  static answer: (request: FakeRequest) => void = () => {};
  opened: string[] = [];
  headers: Record<string, string> = {};
  sent: { formData: Part[] } | null = null;
  aborted = false;
  status = 0;
  responseText = "";
  timeout = 0;
  upload: FormRequest["upload"] = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  constructor() {
    FakeRequest.last = this;
  }
  open(method: string, url: string) {
    this.opened = [method, url];
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send(body: unknown) {
    this.sent = body as { formData: Part[] };
    FakeRequest.answer(this);
  }
  abort() {
    this.aborted = true;
  }
  reply(status: number, text: string) {
    Object.assign(this, { status, responseText: text });
    this.onload?.();
  }
}

const form = (name = "Scan 2 – für Mia.pdf") => {
  const body = new NativeForm();
  body.append("targetId", "p");
  body.append("file", { uri: "file:///cache/scan.pdf", name, type: "application/pdf" });
  return body as unknown as FormData;
};

test("the file goes with its own name, the headers and fields; the answer reads like fetch's", async () => {
  const request = new FakeRequest();
  const progress: number[][] = [];
  const answer = sendForm("https://a.example/save", { headers: { Authorization: "Bearer t" }, body: form(), onProgress: (...bytes) => progress.push(bytes) }, request as unknown as FormRequest);
  assert.deepEqual(request.opened, ["POST", "https://a.example/save"]);
  assert.deepEqual(request.headers, { Authorization: "Bearer t" });
  // iOS would otherwise end it after 60 seconds without an answer.
  assert.ok(request.timeout > 600_000);
  const [field, file] = request.sent!.formData;
  assert.deepEqual([field.fieldName, field.string], ["targetId", "p"]);
  assert.equal(file.uri, "file:///cache/scan.pdf");
  assert.deepEqual(file.headers, { "content-disposition": 'form-data; name="file"; filename="Scan 2 – für Mia.pdf"', "content-type": "application/pdf" });
  request.upload.onprogress?.({ loaded: 10, total: 40 });
  request.reply(413, '{"error":"At most 10 MB per file."}');
  const response = await answer;
  assert.deepEqual([response.status, response.ok, await response.json()], [413, false, { error: "At most 10 MB per file." }]);
  assert.deepEqual(progress, [[10, 40]]);
  // Nothing in a name ends the header.
  const other = new FakeRequest();
  void sendForm("https://a.example/save", { body: form('a"\r\nX: $&/b.pdf') }, other as unknown as FormRequest);
  assert.equal(other.sent!.formData[1].headers["content-disposition"], 'form-data; name="file"; filename="a___X: $&_b.pdf"');
});

test("no answer and the caller's end reject, with what the system said", async () => {
  const failing = new FakeRequest();
  const failed = sendForm("https://a.example/save", { body: form() }, failing as unknown as FormRequest);
  failing.responseText = "The network connection was lost.";
  failing.onerror?.();
  await assert.rejects(failed, /The network connection was lost\./);
  const running = new FakeRequest();
  const controller = new AbortController();
  const stopped = sendForm("https://a.example/save", { body: form(), signal: controller.signal }, running as unknown as FormRequest);
  controller.abort();
  await assert.rejects(stopped, /aborted/);
  assert.equal(running.aborted, true);
  // Ended before it began: nothing is sent.
  const never = new FakeRequest();
  await assert.rejects(sendForm("https://a.example/save", { body: form(), signal: controller.signal }, never as unknown as FormRequest), /aborted/);
  assert.equal(never.sent, null);
});

test("in the app a photo leaves through it, with the profile's own headers; everything else through fetch", async (t) => {
  const globals = globalThis as unknown as Record<string, unknown>;
  const before = { XMLHttpRequest: globals.XMLHttpRequest, FormData: globals.FormData, fetch: globals.fetch };
  t.after(() => {
    Object.assign(globals, before);
    setHeaderSource(() => []);
  });
  const fetched: string[] = [];
  // Expo's fetch: no { uri } in a form.
  globals.fetch = async (url: string, init?: { body?: unknown }) => {
    if (init?.body instanceof NativeForm) throw new Error("Unsupported FormDataPart implementation");
    fetched.push(url);
    return Response.json({ ok: true });
  };
  globals.FormData = NativeForm;
  globals.XMLHttpRequest = FakeRequest;
  setHeaderSource(() => [{ name: "CF-Access-Client-Id", value: "x.access" }]);
  FakeRequest.answer = (request) => {
    request.upload.onprogress?.({ loaded: 5, total: 5 });
    request.reply(200, '{"ok":true,"url":"/#page=p"}');
  };
  const progress: number[][] = [];
  const connection = { server: "https://notes.example.com", token: "fpd_1", lang: "en" };
  const result = await uploadCapture(connection, { targetId: "p", type: "photo", file: { uri: "file:///IMG 1.jpg", name: "IMG 1.jpg", type: "image/jpeg" } }, undefined, "photo-key", null, (...bytes) => progress.push(bytes));
  assert.deepEqual(result, { ok: true, value: { ok: true, url: "/#page=p" } });
  assert.deepEqual(progress, [[5, 5]]);
  assert.deepEqual(FakeRequest.last.headers, { Authorization: "Bearer fpd_1", Accept: "application/json", "Idempotency-Key": "photo-key", "CF-Access-Client-Id": "x.access" });
  await instanceFetch("https://notes.example.com/api/x", { method: "POST", body: "{}" });
  assert.deepEqual(fetched, ["https://notes.example.com/api/x"]);
});
