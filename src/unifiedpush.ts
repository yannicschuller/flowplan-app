// Push without Google (flowplan#955): Android phones without Google
// services (GrapheneOS, /e/OS, LineageOS without GApps …) get no FCM token,
// so Flowplan could not reach them. UnifiedPush lets a distributor app the
// person chose (ntfy, NextPush, Sunup …) deliver instead: the app asks the
// distributor for an endpoint (an https address), registers that endpoint
// with the push relay instead of an FCM token (platform "unifiedpush",
// relay PROTOCOL.md §6.12), and the relay POSTs the same end-to-end
// encrypted messages there. The instance stays unchanged – it only knows
// the relay token. Everything else (decrypting, the notifications and their
// buttons, rings of calls) works as with FCM.
//
// Chosen in the app settings (Notifications → Push service): automatic
// (FCM when Google services are there, else UnifiedPush when a distributor
// is installed), Google (FCM) or UnifiedPush.
//
// Pure – modules/flowplan-push asks the system and talks to the distributor.

export type PushServiceSetting = "auto" | "fcm" | "unifiedpush";
export const PUSH_SERVICE_SETTINGS: readonly PushServiceSetting[] = ["auto", "fcm", "unifiedpush"];
export const parsePushServiceSetting = (value: unknown): PushServiceSetting =>
  typeof value === "string" && (PUSH_SERVICE_SETTINGS as readonly string[]).includes(value) ? (value as PushServiceSetting) : "auto";

// What the app does with that setting on this phone now. `hint`: what the
// settings say when nothing can deliver (install a distributor, or this
// phone has no Google services for "Google").
export type PushServiceChoice =
  | { use: "fcm" }
  | { use: "unifiedpush"; distributor: string }
  | { use: "none"; hint: "installDistributor" | "noGoogle" };

export function choosePushService(input: { setting: PushServiceSetting; googleServices: boolean; distributors: readonly string[]; saved: string | null }): PushServiceChoice {
  const distributors = input.distributors.filter(isPackageName);
  const distributor = input.saved && distributors.includes(input.saved) ? input.saved : (distributors[0] ?? null);
  switch (input.setting) {
    case "fcm":
      return input.googleServices ? { use: "fcm" } : { use: "none", hint: "noGoogle" };
    case "unifiedpush":
      return distributor ? { use: "unifiedpush", distributor } : { use: "none", hint: "installDistributor" };
    default:
      if (input.googleServices) return { use: "fcm" };
      return distributor ? { use: "unifiedpush", distributor } : { use: "none", hint: "installDistributor" };
  }
}

// An Android package name (the distributor's id).
export const isPackageName = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(value) && value.length <= 200;

// The distributor's answer, as the native module reports it: a new
// endpoint, or none any more (unregistered, the distributor removed). The
// endpoint must be one the relay takes (push-relay.ts isUnifiedPushEndpoint).
export type EndpointEvent = { endpoint: string | null; failed?: boolean };
export function parseEndpointEvent(value: unknown, valid: (endpoint: string) => boolean): EndpointEvent | null {
  const v = value as { endpoint?: unknown; failed?: unknown } | null;
  if (!v || typeof v !== "object") return null;
  if (v.endpoint === null || v.endpoint === undefined) return { endpoint: null, failed: v.failed === true };
  return typeof v.endpoint === "string" && valid(v.endpoint) ? { endpoint: v.endpoint } : null;
}

// Well-known distributors, for the settings' hint (they are only named,
// never installed by the app).
export const DISTRIBUTOR_NAMES: Record<string, string> = {
  "io.heckel.ntfy": "ntfy",
  "org.unifiedpush.distributor.nextpush": "NextPush",
  "org.unifiedpush.distributor.sunup": "Sunup",
  "org.unifiedpush.distributor.fcm": "FCM Distributor",
  "org.unifiedpush.distributor.noprovider2push": "NoProvider2Push",
  "com.mozilla.webpush": "Mozilla",
};
export const distributorName = (id: string) => DISTRIBUTOR_NAMES[id] ?? id;
