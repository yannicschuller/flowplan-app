// Speech to text on the device, for the app's voice notes: Apple Speech on
// iOS (ios/FlowplanSpeechModule.swift), Android's on-device recognizer on
// Android 13+ (android/…/FlowplanSpeechModule.kt). Only languages the phone
// can recognise by itself; elsewhere the instance transcribes (Whisper) or
// the audio stays alone.
import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";
import { pickSpeechLanguage } from "./language";

export type SpeechWord = { text: string; start: number; duration: number };
export type SpeechResult = { text: string; words: SpeechWord[] };

type NativeModule = {
  onDevice(language: string | null): boolean;
  // Android only: the languages with an installed on-device model.
  onDeviceLanguages?(): Promise<string[] | null>;
  transcribe(uri: string, language: string | null): Promise<SpeechResult>;
};

const native = requireOptionalNativeModule<NativeModule>("FlowplanSpeech");

export function canTranscribeOnDevice(language: string | null) {
  try {
    return native?.onDevice(language) ?? false;
  } catch {
    return false;
  }
}

// The language to pass to transcribeOnDevice, or null when the phone cannot
// turn this language into text by itself ("" on iOS: the phone's own).
export async function onDeviceSpeechLanguage(language: string | null): Promise<string | null> {
  if (!canTranscribeOnDevice(language)) return null;
  if (Platform.OS !== "android") return language ?? "";
  try {
    return pickSpeechLanguage(language, (await native?.onDeviceLanguages?.()) ?? null);
  } catch {
    return null;
  }
}

// Rejects with "denied" (no permission), "unavailable" or the system's message.
export async function transcribeOnDevice(uri: string, language: string | null): Promise<SpeechResult> {
  if (!native) throw new Error("unavailable");
  return native.transcribe(uri, language || null);
}
