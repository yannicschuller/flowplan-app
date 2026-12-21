// The keychain / Keystore behind "Mit Face ID entsperren" (src/biometric-unlock.ts):
// per profile and slot a secret readable only with Face ID, Touch ID or the
// fingerprint, and a readable marker that says it is there.
//
// expo-secure-store with requireAuthentication: iOS biometryCurrentSet
// (no device passcode as a fallback; a change of the enrolled faces or
// fingers invalidates the item), Android a Keystore key with user
// authentication, BIOMETRIC_STRONG, invalidated by a new enrolment.
// WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: never in a backup or on another
// device, gone with the device passcode.
import * as SecureStore from "expo-secure-store";
import * as LocalAuthentication from "expo-local-authentication";
import { BIOMETRIC_SLOTS, biometricEntries, biometricStatus, type BiometricSlot, type BiometricStore } from "../biometric-unlock";

const plain: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };
const guarded = (prompt: string): SecureStore.SecureStoreOptions => ({
  requireAuthentication: true,
  keychainAccessible: SecureStore.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY,
  authenticationPrompt: prompt,
});

const canStore = () => {
  try {
    return SecureStore.canUseBiometricAuthentication();
  } catch {
    return false;
  }
};

const marked = (profileId: string, slot: BiometricSlot) => {
  try {
    return SecureStore.getItem(biometricEntries(profileId, slot).marker, plain) === "1";
  } catch {
    return false;
  }
};

// The store of one profile; prompt: the text of the system's prompt.
export function biometricStore(profileId: string, prompt: string): BiometricStore {
  return {
    async status() {
      const [hardware, enrolled, types] = await Promise.all([
        LocalAuthentication.hasHardwareAsync().catch(() => false),
        LocalAuthentication.isEnrolledAsync().catch(() => false),
        LocalAuthentication.supportedAuthenticationTypesAsync().catch(() => [] as number[]),
      ]);
      return biometricStatus({ hardware, enrolled, canStore: canStore(), types: types.map(Number), slots: BIOMETRIC_SLOTS.filter((slot) => marked(profileId, slot)) });
    },
    async save(slot, secret) {
      const e = biometricEntries(profileId, slot);
      // A fresh item: on iOS overwriting one behind the biometrics would ask.
      await SecureStore.deleteItemAsync(e.secret, { keychainAccessible: SecureStore.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY }).catch(() => undefined);
      await SecureStore.setItemAsync(e.secret, secret, guarded(prompt));
      SecureStore.setItem(e.marker, "1", plain);
    },
    async read(slot) {
      const e = biometricEntries(profileId, slot);
      if (!marked(profileId, slot)) return null;
      return await SecureStore.getItemAsync(e.secret, guarded(prompt));
    },
    async remove(slot) {
      const e = biometricEntries(profileId, slot);
      await SecureStore.deleteItemAsync(e.secret, { keychainAccessible: SecureStore.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY }).catch(() => undefined);
      await SecureStore.deleteItemAsync(e.marker, plain).catch(() => undefined);
    },
  };
}

// A profile that is gone takes its secrets along.
export function forgetBiometricKeys(profileId: string) {
  for (const slot of BIOMETRIC_SLOTS) {
    let e: ReturnType<typeof biometricEntries>;
    try {
      e = biometricEntries(profileId, slot);
    } catch {
      return;
    }
    void SecureStore.deleteItemAsync(e.secret, { keychainAccessible: SecureStore.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY }).catch(() => {});
    void SecureStore.deleteItemAsync(e.marker, plain).catch(() => {});
  }
}
