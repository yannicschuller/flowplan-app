// A form with files to an instance through React Native's XMLHttpRequest.
// The app's fetch is Expo's, and that takes no { uri, name, type } in a
// FormData: it throws before anything is sent. React Native's own networking
// reads the file from disk, trusts the pinned certificates
// (CertificatePins.kt) and says how many bytes went out.
//
// Without React Native (the tests) there is no XMLHttpRequest: instanceFetch
// (custom-headers.ts) then keeps to fetch.
import type { SentBytes } from "./time-limit";

type Part = { headers: Record<string, string>; name?: string };
// The part of XMLHttpRequest used here.
export type FormRequest = Pick<XMLHttpRequest, "open" | "setRequestHeader" | "send" | "abort" | "status" | "responseText" | "timeout"> & {
  upload: { onprogress: ((event: { loaded: number; total: number }) => void) | null };
  onload: (() => void) | null;
  onerror: (() => void) | null;
  ontimeout: (() => void) | null;
};

// The caller ends the request by its signal (time-limit.ts). Without a limit
// here iOS would end it by itself after 60 seconds without an answer.
const NO_LIMIT = 6 * 3_600_000;

// React Native percent-encodes a file's name, and the instance would keep
// "Scan%202.pdf": the name goes as it is, without what ends the header.
function named(part: Part): Part {
  if (typeof part.name !== "string") return part;
  const name = part.name.replace(/[\u0000-\u001f\u007f"\\/]/g, "_");
  return { ...part, headers: { ...part.headers, "content-disposition": part.headers["content-disposition"].replace(/filename="[^"]*"/, () => `filename="${name}"`) } };
}

export const isForm = (body: unknown): body is FormData => typeof FormData === "function" && body instanceof FormData;

export function sendForm(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body: FormData; signal?: AbortSignal | null; onProgress?: SentBytes },
  request: FormRequest = new XMLHttpRequest() as unknown as FormRequest,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      request.abort();
      reject(new Error("aborted"));
    };
    const end = (then: () => void) => () => {
      init.signal?.removeEventListener("abort", stop);
      then();
    };
    const failed = end(() => reject(new TypeError(request.responseText || "Network request failed")));
    if (init.signal?.aborted) return reject(new Error("aborted"));
    request.open(init.method || "POST", url);
    request.timeout = NO_LIMIT;
    for (const [name, value] of Object.entries(init.headers ?? {})) request.setRequestHeader(name, value);
    request.upload.onprogress = (event) => init.onProgress?.(event.loaded, event.total);
    request.onload = end(() => {
      const { status, responseText: text } = request;
      resolve({ status, ok: status >= 200 && status < 300, text: async () => text, json: async () => JSON.parse(text) as unknown } as Response);
    });
    request.onerror = failed;
    request.ontimeout = failed;
    init.signal?.addEventListener("abort", stop);
    request.send({ formData: (init.body as unknown as { getParts(): Part[] }).getParts().map(named) } as unknown as FormData);
  });
}
