// Unlocking Flowplan's locks with Face ID, Touch ID or the fingerprint
// (flowplan: journals with a PIN, protected pages, the mail vault). The web
// view has no WebAuthn, so the page cannot use a passkey here; instead the
// app keeps a random secret per lock kind ("slot") in the keychain /
// Keystore behind the biometrics (native/biometric-unlock.ts:
// expo-secure-store with requireAuthentication – iOS biometryCurrentSet,
// Android BIOMETRIC_STRONG, both invalidated when the enrolled biometrics
// change; this device only, never in a backup).
//
// The page (lib/app-biometric.ts in Flowplan) calls
// window.FlowplanApp.biometricUnlock (bridge-script.ts, only on the
// instance's own pages, with a token only the top frame's bridge knows):
//
//   status()             { available, kind, slots } – no prompt
//   save(slot, secret)   keeps the page's secret (Android asks for the
//                        fingerprint already here, iOS does not)
//   read(slot)           the secret, after the system's prompt
//   remove(slot)         forgets it
//
// and hears the answer as the event "flowplan:biometric" { id, ok, result }
// or { id, ok: false, code }. What the secret opens is the page's business:
// "unlock" is the key of the server-checked locks (the instance keeps only
// its SHA-256, bound to the session), "mail" wraps the mail vault's key (the
// server never sees it). The app answers only the instance's own live page
// (not a foreign page the web view navigated to, not the stored offline
// copy), one request at a time; a cancelled prompt answers "cancelled".
//
// Pure functions; screens/Shell.tsx wires them up, the tests use them as is.
import { profileKey } from "./profiles";
import { safeJson } from "./ink-bridge";

export const BIOMETRIC_SLOTS = ["unlock", "mail"] as const;
export type BiometricSlot = (typeof BIOMETRIC_SLOTS)[number];
export type BiometricOp = "status" | "save" | "read" | "remove";
export type BiometricKind = "face" | "fingerprint" | "iris" | "biometrics";
export type BiometricCode = "cancelled" | "unavailable" | "missing" | "busy" | "refused" | "failed";
export type BiometricCall =
  | { id: string; op: "status" }
  | { id: string; op: "read" | "remove"; slot: BiometricSlot }
  | { id: string; op: "save"; slot: BiometricSlot; secret: string };
export type BiometricStatus = { available: boolean; kind: BiometricKind | null; slots: BiometricSlot[] };
export type BiometricDetail = { id: string; ok: true; result: unknown } | { id: string; ok: false; code: BiometricCode };

// 32 random bytes, base64url without padding.
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const OPS: BiometricOp[] = ["status", "save", "read", "remove"];

export const isBiometricSlot = (value: unknown): value is BiometricSlot => typeof value === "string" && (BIOMETRIC_SLOTS as readonly string[]).includes(value);
export const isBiometricSecret = (value: unknown): value is string => typeof value === "string" && SECRET.test(value);

// The keychain entries of a profile's slot: the secret (behind the
// biometrics) and a readable marker, so status() knows without a prompt.
export function biometricEntries(profileId: string, slot: BiometricSlot) {
  profileKey(profileId, "deviceToken"); // checks the profile id
  return { secret: `flowplan.profile.${profileId}.biometric.${slot}`, marker: `flowplan.profile.${profileId}.biometric.${slot}.set` };
}

// Whether the app answers this message: the top frame's token, a message
// of the instance's own origin while the live page of the instance is
// showing (never the stored copy, never a page of another origin – the web
// view may have navigated to one).
export function biometricAllowed(context: {
  server: string;
  messageUrl: string | null | undefined;
  pageUrl: string | null | undefined;
  showingCopy: boolean;
  token: unknown;
  expected: string;
}) {
  if (!context.expected || context.token !== context.expected || context.showingCopy) return false;
  const origin = (value: string | null | undefined) => {
    if (!value) return null;
    try {
      const url = new URL(value);
      return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
    } catch {
      return null;
    }
  };
  const server = origin(context.server);
  return !!server && origin(context.messageUrl) === server && origin(context.pageUrl) === server;
}

// The page's message { type: "biometric", id, op, slot?, secret? }, checked:
// null when there is no one to answer (no usable id), "refused" for a
// request the app does not take, else the call.
export function biometricCall(message: { id?: unknown; op?: unknown; slot?: unknown; secret?: unknown }): BiometricCall | { id: string; op: "refused" } | null {
  const id = typeof message.id === "string" && ID.test(message.id) ? message.id : null;
  if (!id) return null;
  const op = OPS.includes(message.op as BiometricOp) ? (message.op as BiometricOp) : null;
  if (!op) return { id, op: "refused" };
  if (op === "status") return { id, op };
  if (!isBiometricSlot(message.slot)) return { id, op: "refused" };
  if (op === "save") return isBiometricSecret(message.secret) ? { id, op, slot: message.slot, secret: message.secret } : { id, op: "refused" };
  return { id, op, slot: message.slot };
}

// One request at a time: a second one while the first waits for its
// prompt is refused as "busy".
export class BiometricGate {
  private running: string | null = null;
  start(id: string) {
    if (this.running) return false;
    this.running = id;
    return true;
  }
  finish(id: string) {
    if (this.running !== id) return false;
    this.running = null;
    return true;
  }
  get busy() {
    return this.running !== null;
  }
}

// What a failed keychain call means for the page. expo-secure-store says
// "User canceled the operation." (iOS) / "User canceled the authentication"
// (Android) when the person closes the prompt.
export function biometricErrorCode(error: unknown): BiometricCode {
  const text = error instanceof Error ? `${error.message} ${(error as { code?: unknown }).code ?? ""}` : String(error ?? "");
  if (/cancel/i.test(text)) return "cancelled";
  if (/not ?enrolled|no biometric|unavailable|not available|lockout|locked out|hardware/i.test(text)) return "unavailable";
  return "failed";
}

// The kind of biometrics for the page's wording (expo-local-authentication's
// AuthenticationType: 1 fingerprint, 2 face, 3 iris).
export function biometricKind(types: number[]): BiometricKind | null {
  if (types.includes(2)) return "face";
  if (types.includes(1)) return "fingerprint";
  if (types.includes(3)) return "iris";
  return types.length ? "biometrics" : null;
}

export const biometricFailure = (id: string, code: BiometricCode): BiometricDetail => ({ id, ok: false, code });

const CODES: BiometricCode[] = ["cancelled", "unavailable", "missing", "busy", "refused", "failed"];
// The answer for the page: only the fields it expects, as JSON that cannot
// end the script early.
export function biometricScript(detail: BiometricDetail) {
  let clean: BiometricDetail;
  if (detail.ok) {
    const result = detail.result;
    clean = { id: String(detail.id), ok: true, result: result === undefined ? null : result };
  } else clean = biometricFailure(String(detail.id), CODES.includes(detail.code) ? detail.code : "failed");
  return `window.dispatchEvent(new CustomEvent("flowplan:biometric", { detail: ${safeJson(clean)} })); true;`;
}

// The status for the page: the slots only when the device can use them.
export function biometricStatus(input: { hardware: boolean; enrolled: boolean; canStore: boolean; types: number[]; slots: BiometricSlot[] }): BiometricStatus {
  const available = input.hardware && input.enrolled && input.canStore;
  return { available, kind: available ? biometricKind(input.types) : null, slots: available ? input.slots.filter(isBiometricSlot) : [] };
}

// What the native side does for a call (native/biometric-unlock.ts hands
// in the keychain; the tests a Map).
export type BiometricStore = {
  status(): Promise<BiometricStatus>;
  save(slot: BiometricSlot, secret: string): Promise<void>;
  // null: nothing stored, or the key was invalidated (biometrics changed).
  read(slot: BiometricSlot): Promise<string | null>;
  remove(slot: BiometricSlot): Promise<void>;
};
export async function runBiometricCall(call: BiometricCall, store: BiometricStore): Promise<BiometricDetail> {
  try {
    switch (call.op) {
      case "status":
        return { id: call.id, ok: true, result: await store.status() };
      case "save":
        if (!(await store.status()).available) return biometricFailure(call.id, "unavailable");
        await store.save(call.slot, call.secret);
        return { id: call.id, ok: true, result: null };
      case "read": {
        if (!(await store.status()).available) return biometricFailure(call.id, "unavailable");
        const secret = await store.read(call.slot);
        if (!isBiometricSecret(secret)) {
          await store.remove(call.slot).catch(() => undefined);
          return biometricFailure(call.id, "missing");
        }
        return { id: call.id, ok: true, result: { secret } };
      }
      case "remove":
        await store.remove(call.slot);
        return { id: call.id, ok: true, result: null };
    }
  } catch (error) {
    return biometricFailure(call.id, biometricErrorCode(error));
  }
}
