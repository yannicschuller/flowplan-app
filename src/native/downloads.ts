// The files of src/downloads.ts: one folder each in the cache, and the share
// sheet ("Save to Files", AirDrop, other apps).
import { useEffect, useState } from "react";
import { AppState, Platform, type AppStateStatus } from "react-native";
import * as Sharing from "expo-sharing";
import { Directory, File, Paths } from "expo-file-system";
import { Downloads, madeAt, type DownloadFiles } from "../downloads";
import { t } from "../i18n";

// Android says that the share sheet is closed, not that the app it chose has
// read the file: files stay for an hour.
const KEEP_MS = 60 * 60 * 1000;
// A sheet of the app leaves before the share sheet comes (iOS presents
// nothing over one on its way out).
const SLIDES_AWAY_MS = 700;

const folder = () => new Directory(Paths.cache, "downloads");
// On their way in one of the windows.
const inUse = new Set<string>();
function tidy() {
  try {
    const all = folder();
    if (!all.exists) return;
    for (const each of all.list()) {
      const made = madeAt(each.name);
      if (!inUse.has(each.name) && (made === null || Date.now() - made > KEEP_MS)) each.delete();
    }
  } catch {}
}
const ownFolder = (uri: string) => new File(uri).parentDirectory;

export const downloadFiles: DownloadFiles = {
  create(id, name) {
    tidy();
    const own = new Directory(folder(), id);
    own.create({ intermediates: true, idempotent: true });
    inUse.add(id);
    const file = new File(own, name);
    file.create();
    return file.uri;
  },
  append: (uri, base64) => new File(uri).write(base64, { encoding: "base64", append: true }),
  free: () => Paths.availableDiskSpace,
  remove(uri) {
    try {
      const own = ownFolder(uri);
      inUse.delete(own.name);
      if (own.exists) own.delete();
    } catch {}
  },
  async share(uri, mime) {
    // iOS appends the type's usual ending where the name has another one
    // ("notes.md.txt"): a name with an ending needs no type.
    const named = Platform.OS === "ios" && /\.[a-z0-9]*[a-z][a-z0-9]*$/i.test(uri);
    await Sharing.shareAsync(uri, { mimeType: (!named && mime) || undefined, dialogTitle: t("saveFile") });
    if (Platform.OS === "ios") downloadFiles.remove(uri);
    else inUse.delete(ownFolder(uri).name);
  },
};

// The downloads of one window. `active`: nothing of the app lies over it;
// `page`: whose page it shows.
export function useDownloads(run: (script: string) => void, script: (url: string, id: string) => string, active: boolean, page: string) {
  const [downloads] = useState(() => new Downloads(run, script, downloadFiles));
  useEffect(tidy, []);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const follow = (state: AppStateStatus) => {
      if (timer) clearTimeout(timer);
      timer = active && state === "active" ? setTimeout(() => downloads.front(true), SLIDES_AWAY_MS) : null;
      if (!timer) downloads.front(false);
    };
    follow((AppState.currentState as AppStateStatus | null) || "active");
    const subscription = AppState.addEventListener("change", follow);
    return () => {
      if (timer) clearTimeout(timer);
      subscription.remove();
    };
  }, [downloads, active]);
  useEffect(() => () => downloads.clear(), [downloads, page]);
  return downloads;
}
