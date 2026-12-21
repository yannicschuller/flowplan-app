// Health Connect (Android, flowplan#1471): focus sessions as mindful minutes,
// write only. src/native/mindful.ts decides when; this only talks to the
// native module, which is missing on iOS and in builds without it.
import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";

export type HealthAvailability = "available" | "unsupported" | "update" | "unavailable";

type NativeModule = {
  availability(): HealthAvailability;
  permitted(): Promise<boolean>;
  requestPermission(): Promise<boolean>;
  write(id: string, start: number, end: number, title: string): Promise<boolean>;
};

const native = Platform.OS === "android" ? requireOptionalNativeModule<NativeModule>("FlowplanHealth") : null;

export function healthAvailability(): HealthAvailability {
  try {
    return native?.availability() ?? "unavailable";
  } catch {
    return "unavailable";
  }
}

export async function healthPermitted(): Promise<boolean> {
  try {
    return (await native?.permitted()) === true;
  } catch {
    return false;
  }
}

export async function requestHealthPermission(): Promise<boolean> {
  try {
    return (await native?.requestPermission()) === true;
  } catch {
    return false;
  }
}

export async function writeMindfulSession(session: { id: string; start: number; end: number; title: string }): Promise<boolean> {
  try {
    return (await native?.write(session.id, session.start, session.end, session.title)) === true;
  } catch {
    return false;
  }
}
