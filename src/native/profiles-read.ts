// The app starts with the list of its profiles. The keychain may not give it
// right away (store.ts): the splash screen stays and the app reads again, a
// few times and whenever it comes to the front. Without an answer after some
// seconds (a Keystore key that is gone for good) it starts without the list –
// with the setup, where an instance can be added – and starts over once it
// can be read after all.
import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import type { ProfileState } from "../profiles";
import { store } from "../store";
import { useSharedState } from "../windows";

export const READ_AGAIN_MS = [100, 500, 1500, 3000];

// null while the app waits; another number is another start.
export function useProfilesRead(): number | null {
  const [profiles, setProfiles] = useSharedState<ProfileState>("profiles", () => store.profiles());
  const shown = useRef(profiles);
  shown.current = profiles;
  // Also when the windows still have the empty list of an earlier start: the
  // app was closed meanwhile, its process was not.
  const [read, setRead] = useState(() => store.profilesRead() && profiles === store.profiles());
  const [start, setStart] = useState<number | null>(read ? 0 : null);
  useEffect(() => {
    if (read) return;
    let tries = 0;
    let started = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const begin = () => {
      started = true;
      setStart((value) => (value ?? -1) + 1);
    };
    const again = () => {
      clearTimeout(timer);
      if (store.profilesRead()) {
        setRead(true);
        // An instance added meanwhile: the windows have this list already.
        if (started && shown.current === store.profiles()) return;
        setProfiles(store.profiles());
        begin();
      } else if (tries < READ_AGAIN_MS.length) timer = setTimeout(again, READ_AGAIN_MS[tries++]);
      else if (!started) begin();
    };
    again();
    const subscription = AppState.addEventListener("change", (state) => state === "active" && again());
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [read, setProfiles]);
  return start;
}
