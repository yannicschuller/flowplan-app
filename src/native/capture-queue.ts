// The capture queue's files and when it is sent (src/capture-queue.ts,
// flowplan#1042): per profile one folder in the app's documents,
//
//   capture-queue/<profile>/queue.json     the captures, in order (written as queue.next.json)
//   capture-queue/<profile>/<key>-<name>   a photo's, voice memo's or scan's copy
//   capture-queue/<profile>/targets.json   "Save to" as last loaded
//   capture-queue/<profile>/drafts.json    typed and not saved yet
//
// sent with the profile's own device token when the app starts, comes to
// the foreground, has registered (a new device token) or the network comes
// back (network-changes.ts, the app's one expo-network listener); what is
// left after that again every now and then (capture-retry.ts). Removing the
// profile, or signing out of it for good, removes the folder.
import { AppState } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import { CaptureQueue, parseTargetCache, sendCapture, serializeTargetCache, withCurrentToken, type QueuedFile, type TargetCache } from "../capture-queue";
import { CaptureRetry } from "../capture-retry";
import { parseKept, serializeKept, withKept, withoutKept, type KeptCapture } from "../capture-kept";
import { networkConnected, onNetworkChange } from "../network-changes";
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
// Whether it is on the device now.
function writeText(profile: string, name: string, text: string | null) {
  try {
    const file = new File(folder(profile), name);
    if (text !== null) {
      ensure(profile);
      if (!file.exists) file.create();
      file.writeSync(text);
    } else if (file.exists) file.delete();
    return true;
  } catch {
    return false;
  }
}
const safeName = (name: string) => name.replace(/[^\w.-]+/g, "_").slice(-80) || "file";
// The queue's copy where the folder is now: iOS moves the app's documents
// with an update, and the address written down leads nowhere then.
const copyOf = (profile: string, file: QueuedFile) => new File(folder(profile), file.uri.slice(file.uri.lastIndexOf("/") + 1));
const LIST = "queue.json";
const NEXT = "queue.next.json";
const whole = (text: string | null) => {
  try {
    return Array.isArray(JSON.parse(text ?? "")) ? text : null;
  } catch {
    return null;
  }
};

export const captureQueue = new CaptureQueue(
  {
    // The new list takes the old one's place once it is whole: the app may
    // end, or the space, in the middle of writing it.
    async read(profile) {
      const [list, next] = [LIST, NEXT].map((name) => new File(folder(profile), name));
      return whole(list.exists ? list.textSync() : null) ?? whole(next.exists ? next.textSync() : null);
    },
    async write(profile, text) {
      if (!writeText(profile, NEXT, text) || (text === null && !writeText(profile, LIST, null))) throw new Error("not written");
      if (text !== null) new File(folder(profile), NEXT).moveSync(new File(folder(profile), LIST), { overwrite: true });
    },
    async keep(profile, key, file): Promise<QueuedFile> {
      const copy = new File(ensure(profile), `${key}-${safeName(file.name)}`);
      if (!copy.exists)
        await new File(file.uri).copy(copy).catch((error: unknown) => {
          // Half a file (no space left) is not taken for the whole one later.
          if (copy.exists) copy.delete();
          throw error;
        });
      return { ...file, uri: copy.uri };
    },
    async drop(profile, file) {
      // Only the queue's own copies.
      const copy = copyOf(profile, file);
      if (copy.exists) copy.delete();
    },
  },
  (profile, item, onProgress) =>
    withCurrentToken(
      () => connectionFor(profile),
      async (target) => {
        if (!item.file) return sendCapture(target, item, onProgress);
        const copy = copyOf(profile, item.file);
        // Its copy is gone (the app ended at the wrong moment once): the others
        // do not wait for it.
        if (!copy.exists) return { ok: false, status: 0, error: "", begun: true };
        return sendCapture(target, { ...item, file: { ...item.file, uri: copy.uri } }, onProgress);
      },
    ),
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

// Every profile's waiting captures, one profile after another. Whether
// something is left that another try may send.
async function sendWaiting(): Promise<boolean> {
  // The network coming back tries again.
  if (online === false) return false;
  let sent = 0;
  let left = false;
  for (const profile of store.profiles().profiles) {
    try {
      if (!folder(profile.id).exists) continue;
      const result = await captureQueue.flush(profile.id);
      sent += result.sent.length;
      left = (await captureQueue.left(profile.id)) || left;
    } catch {}
  }
  if (sent) void refreshSuite({ force: true });
  return left;
}
const retry = new CaptureRetry(sendWaiting);
captureQueue.onOutcome((_profile, outcome) => {
  if (outcome === "sent") retry.arrived();
  else if (outcome === "wait") retry.left();
});

// A new chance for what waits, e.g. after a registration (App.tsx).
export const sendWaitingCaptures = (): Promise<void> => retry.now();

// Before a registration replaces the profile's device token (App.tsx).
export const capturesSettled = (profile: string): Promise<void> => (knownOffline() ? Promise.resolve() : captureQueue.settled(profile));

// From the app's start: now, back in the foreground, and when the network
// comes back. Returns the cleanup.
export function startCaptureQueue(): () => void {
  void retry.resume();
  const foreground = AppState.addEventListener("change", (state) => {
    if (state === "active") void retry.resume();
    else if (state === "background") retry.pause();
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
    retry.pause();
    foreground.remove();
    network();
  };
}
