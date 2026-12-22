// The person's time format on the phone (clock.ts, flowplan#1276): asked
// from every signed-in profile's instance and kept per profile. The active
// profile's goes to the app's own texts (i18n.ts → setPersonClock); widgets
// take their own profile's (personHours24: the iOS extension gets it with
// each session, Android draws with it, native/suite.ts).
import { deviceHours24, locale, resolveHours24, setPersonClock, type PersonClock } from "../i18n";
import { instanceFetch } from "../custom-headers";
import { store } from "../store";
import { syncClocks } from "../clock";

export const personClockOf = (id: string | null | undefined): PersonClock | null => (id ? (store.clockOf(id)?.person ?? null) : null);

// The clock a profile's times of day show with: the person's "12"/"24", on
// "Automatic" the device's (null: unknown).
export const personHours24 = (id: string | null | undefined) => resolveHours24(personClockOf(id), deviceHours24());

// The active profile's person for the app's own texts (also from the
// widget and background tasks: native/device-locale.ts).
export function applyPersonClock() {
  try {
    setPersonClock(personClockOf(store.profiles().active));
  } catch {
    setPersonClock(null);
  }
}

// Asks the instances (force: all of them, at the start and after a switch;
// otherwise those asked more than a few minutes ago) and reports the
// device's clock. Answers whether a profile's clock changed – the widgets
// are then drawn again (App.tsx).
export async function syncPersonClocks(options: { force?: boolean } = {}): Promise<boolean> {
  let changed: string[] = [];
  try {
    changed = await syncClocks(
      {
        profiles: () =>
          store.profiles().profiles.map((profile) => {
            const token = store.deviceTokenOf(profile.id);
            return { id: profile.id, connection: token ? { server: profile.server, token, lang: locale() } : null };
          }),
        record: (id) => store.clockOf(id),
        setRecord: (id, record) => store.setClockOf(id, record),
        device: deviceHours24,
        now: Date.now,
        fetcher: (url, init) => instanceFetch(url, init),
      },
      options,
    );
  } catch {
    // Offline or an instance without an answer: the last one stays.
  }
  applyPersonClock();
  return changed.length > 0;
}
