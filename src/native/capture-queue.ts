// The capture queue's files and when it is sent (src/capture-queue.ts,
// flowplan#1042): per profile one folder in the app's documents,
//
//   capture-queue/<profile>/queue.json     the captures, in order
//   capture-queue/<profile>/<key>-<name>   a photo's, voice memo's or scan's copy
//   capture-queue/<profile>/targets.json   "Save to" as last loaded
//   capture-queue/<profile>/drafts.json    typed and not saved yet
//
// sent with the profile's own device token when the app starts, comes to
// the foreground or the network comes back (network-changes.ts, the app's
// one expo-network listener). Removing the profile, or signing out of it
// for good, removes the folder.
import { AppState } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import { CaptureQueue, parseTargetCache, queuedRequest, serializeTargetCache, type QueuedFile, type TargetCache } from "../capture-queue";
import { parseKept, serializeKept, withKept, withoutKept, type KeptCapture } from "../capture-kept";
import { networkConnected, onNetworkChange } from "../network-changes";
import { saveImport, saveScan } from "../capture";
import { uploadCapture, widgetAction } from "../widgets/api";
import { store } from "../store";
import { connectionFor, refreshSuite } from "./suite";

const PROFILE = /^[a-z0-9]{1,32}$/;
const folder = (profile: string) => {
  if (!PROFILE.test(profile)) throw new Error("invalid profile");
  return new Directory(Paths.document, "capture-queue", profile);
};
const ensure = (profile: string) => {
  const dir = folder(profile);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
};
function readText(file: File) {
  try {
    return file.exists ? file.textSync() : null;
  } catch {
    return null;
  }
}
function writeText(profile: string, name: string, text: string | null) {
  try {
    const file = new File(folder(profile), name);
    if (text === null) {
      if (file.exists) file.delete();
      return;
    }
    ensure(profile);
    if (!file.exists) file.create();
    file.writeSync(text);
  } catch {}
}
const safeName = (name: string) => name.replace(/[^\w.-]+/g, "_").slice(-80) || "file";

export const captureQueue = new CaptureQueue(
  {
    read: async (profile) => readText(new File(folder(profile), "queue.json")),
    write: async (profile, text) => writeText(profile, "queue.json", text),
    async keep(profile, key, file): Promise<QueuedFile> {
      const copy = new File(ensure(profile), `${key}-${safeName(file.name)}`);
      if (!copy.exists) await new File(file.uri).copy(copy);
      return { ...file, uri: copy.uri };
    },
    async drop(profile, file) {
      // Only the queue's own copies.
      const copy = new File(file.uri);
      if (copy.uri.startsWith(folder(profile).uri) && copy.exists) copy.delete();
    },
  },
  async (profile, item, onProgress) => {
    const target = connectionFor(profile);
    if (!target) return { ok: false, signedOut: true };
    if (item.file) {
      const to = { targetId: item.target.id, rowId: item.target.rowId, file: item.file };
      if (item.mode === "scan") return saveScan(target, { ...to, title: item.title, text: item.text }, undefined, item.key, undefined, onProgress);
      if (item.mode === "import") return saveImport(target, to, undefined, item.key, undefined, onProgress);
      return uploadCapture(target, { ...to, type: item.mode === "voice" ? "voice" : "photo", title: item.title.trim() || undefined }, undefined, item.key, undefined, onProgress);
    }
    const { action, body } = queuedRequest(item);
    return widgetAction<{ url?: string; skipped?: unknown }>(target, action, body, undefined, item.key);
  },
);

// "Save to" as the sheet last loaded it, for opening it offline.
export const cachedTargets = (profile: string): TargetCache => parseTargetCache(readText(new File(folder(profile), "targets.json")));
export const cacheTargets = (profile: string, cache: TargetCache) => writeText(profile, "targets.json", serializeTargetCache(cache));

// What was typed and not saved (src/capture-kept.ts).
const DRAFTS = "drafts.json";
export const keptCaptures = (profile: string): KeptCapture[] => parseKept(readText(new File(folder(profile), DRAFTS)));
function writeKept(profile: string, change: (items: KeptCapture[]) => KeptCapture[]) {
  try {
    const before = keptCaptures(profile);
    const next = serializeKept(change(before));
    if (next !== serializeKept(before)) writeText(profile, DRAFTS, next);
  } catch {}
}
export const keepCapture = (profile: string, item: KeptCapture) => writeKept(profile, (items) => withKept(items, item));
export const dropKept = (profile: string, id: string) => writeKept(profile, (items) => withoutKept(items, id));

// The profile is gone: its captures, its drafts, their files and the targets.
export async function forgetCaptureQueue(profile: string) {
  await captureQueue.forget(profile).catch(() => {});
  try {
    const dir = folder(profile);
    if (dir.exists) dir.delete();
  } catch {}
}

// Whether the device is known to be offline (Save then keeps the capture
// at once instead of waiting for the request to fail).
let online: boolean | null = null;
export const knownOffline = () => online === false;

// Every profile's waiting captures, one profile after another.
let flushing: Promise<void> | null = null;
export function sendWaitingCaptures(): Promise<void> {
  if (flushing) return flushing;
  if (online === false) return Promise.resolve();
  flushing = (async () => {
    let sent = 0;
    for (const profile of store.profiles().profiles) {
      try {
        if (!folder(profile.id).exists) continue;
        const result = await captureQueue.flush(profile.id);
        sent += result.sent.length;
      } catch {}
    }
    if (sent) void refreshSuite({ force: true });
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

// From the app's start: now, back in the foreground, and when the network
// comes back. Returns the cleanup.
export function startCaptureQueue(): () => void {
  void sendWaitingCaptures();
  const foreground = AppState.addEventListener("change", (state) => {
    if (state === "active") void sendWaitingCaptures();
  });
  const network = onNetworkChange((state) => {
    online = state.isConnected == null ? null : networkConnected(state);
    if (online) void sendWaitingCaptures();
  });
  // Where the network stands now (the listener hears only changes).
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Network = require("expo-network") as typeof import("expo-network");
    void Network.getNetworkStateAsync()
      .then((state) => {
        if (online === null && state.isConnected != null) online = networkConnected(state);
      })
      .catch(() => {});
  } catch {}
  return () => {
    foreground.remove();
    network();
  };
}
