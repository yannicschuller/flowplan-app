// The offline copies on this device (iOS; src/offline/store.ts), one per
// profile, in the files of modules/flowplan-native.
import { AppState } from "react-native";
import { sha256Hex } from "../sha256";
import { offlineFileSystem } from "../../modules/flowplan-native/src";
import { OfflineCopy, wipeProfile } from "./store";

const copies = new Map<string, OfflineCopy>();
const sha256 = (key: string) => sha256Hex(key);

// Left: what was stored in the last second goes into its list now, iOS may
// end the app without another word.
let watching = false;
function watchLeaving() {
  if (watching) return;
  watching = true;
  AppState.addEventListener("change", (state) => {
    for (const copy of copies.values()) void copy.leave(state !== "active").catch(() => {});
  });
}

// Whether this app keeps copies itself (iOS builds with the files).
export const offlineCopiesAvailable = () => !!offlineFileSystem();

export function offlineCopy(profile: string): OfflineCopy | null {
  const files = offlineFileSystem();
  if (!files) return null;
  let copy = copies.get(profile);
  if (!copy) {
    try {
      copy = new OfflineCopy(profile, files, sha256);
    } catch {
      return null;
    }
    copies.set(profile, copy);
    watchLeaving();
  }
  return copy;
}

// The profile was removed (or signed out of in the app): its copy goes.
export async function wipeOfflineCopy(profile: string) {
  const files = offlineFileSystem();
  const copy = copies.get(profile);
  copies.delete(profile);
  try {
    if (copy) await copy.wipe();
    else if (files) await wipeProfile(files, profile);
  } catch {}
}

// Copies of profiles that no longer exist (removed while a write ran).
export async function wipeOrphanCopies(profiles: string[]) {
  const files = offlineFileSystem();
  if (!files) return;
  try {
    for (const name of await files.list(""))
      if (!profiles.includes(name)) await wipeOfflineCopy(name);
  } catch {}
}
