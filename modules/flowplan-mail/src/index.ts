// A TLS socket for the background mail check (Swift in ios/, Kotlin in
// android/): implicit TLS, the system's certificate check, public addresses
// only. Bytes travel as base64. Missing in builds without the module (Expo
// Go, an older native build): mailSocketAvailable() is false then.
import { requireOptionalNativeModule } from "expo";

type Native = {
  open(host: string, port: number, timeoutMs: number): Promise<string>;
  write(id: string, base64: string): Promise<void>;
  read(id: string, timeoutMs: number): Promise<string | null>;
  close(id: string): void;
};

const native = requireOptionalNativeModule<Native>("FlowplanMail");

export const mailSocketAvailable = () => !!native;

export async function openMailSocket(host: string, port: number, timeoutMs: number): Promise<string> {
  if (!native) throw Object.assign(new Error("unavailable"), { code: "ERR_MAIL_UNAVAILABLE" });
  return native.open(host, port, timeoutMs);
}
export async function writeMailSocket(id: string, base64: string): Promise<void> {
  if (!native) throw Object.assign(new Error("unavailable"), { code: "ERR_MAIL_UNAVAILABLE" });
  await native.write(id, base64);
}
// A chunk (base64; "" when nothing came yet), or null once the server closed.
export async function readMailSocket(id: string, timeoutMs: number): Promise<string | null> {
  if (!native) return null;
  return native.read(id, timeoutMs);
}
export function closeMailSocket(id: string) {
  try {
    native?.close(id);
  } catch {}
}
