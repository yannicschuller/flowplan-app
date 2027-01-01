// Speech to text on the device, for the app's voice notes: Apple Speech on
// iOS (ios/FlowplanSpeechModule.swift), Android's on-device recognizer on
// Android 13+ (android/…/FlowplanSpeechModule.kt). Only languages the phone
// can recognise by itself; elsewhere the instance transcribes (Whisper) or
// the audio stays alone.
import { Platform } from "react-native";
import { requireOptionalNativeModule, type EventSubscription } from "expo";
import { pickSpeechLanguage } from "./language";

export type SpeechWord = { text: string; start: number; duration: number };
export type SpeechResult = { text: string; words: SpeechWord[] };

type NativeModule = {
  onDevice(language: string | null): boolean;
  // Android only: the languages with an installed on-device model.
  onDeviceLanguages?(): Promise<string[] | null>;
  transcribe(uri: string, language: string | null): Promise<SpeechResult>;
  // Ends it: `transcribe` fails with "cancelled".
  transcribeCancel?(): void;
  // Live recognition of the page's sound (src/speech-bridge.ts, flowplan#1481):
  // one id at a time, 16-bit PCM mono 16 kHz in Base64, events "onSpeech"
  // { id, type: "partial" | "final" | "error" | "end", text?, start?, end?, code? }
  // ("end": the last final after liveStop is out). Rejections carry the
  // contract's code as their message.
  liveSupported?(): boolean;
  liveAvailability?(): Promise<unknown>;
  livePermission?(): Promise<string>;
  liveStart?(id: string, language: string, purpose: string): Promise<void>;
  liveAudio?(id: string, base64: string): void;
  liveStop?(id: string): Promise<void>;
  liveCancel?(id: string): void;
  liveDownload?(language: string): Promise<void>;
  addListener?(event: "onSpeech" | "onTranscribed", listener: (event: Record<string, unknown>) => void): EventSubscription;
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

// Rejects with "denied" (no permission), "unavailable" or the system's
// message. `onSeconds`: how far into the recording it is (Android; Apple's
// recognizer says nothing before the end).
export async function transcribeOnDevice(uri: string, language: string | null, onSeconds: (seconds: number) => void = () => {}): Promise<SpeechResult> {
  if (!native) throw new Error("unavailable");
  const heard = Platform.OS === "android" ? native.addListener?.("onTranscribed", ({ seconds }) => onSeconds(Number(seconds) || 0)) : undefined;
  try {
    return await native.transcribe(uri, language || null);
  } finally {
    heard?.remove();
  }
}
export function cancelTranscription() {
  try {
    native?.transcribeCancel?.();
  } catch {}
}

// ---- Live recognition (window.FlowplanApp.speech, src/speech-bridge.ts) ----

// Whether this build and OS version can recognise the page's sound at all
// (iOS 17+; Android 13+); which languages, and the permission, come from
// liveAvailability.
export function liveSpeechSupported(): boolean {
  try {
    return !!native?.liveSupported?.() && typeof native.liveStart === "function";
  } catch {
    return false;
  }
}

const missing = () => Promise.reject(new Error("unavailable"));
export const liveSpeech = {
  availability: (): Promise<unknown> => native?.liveAvailability?.() ?? missing(),
  // iOS: speech recognition (asked here); Android: the microphone, which the
  // recognizer checks also for sound it is handed (asked in JavaScript).
  permission: (): Promise<string> => native?.livePermission?.() ?? Promise.resolve("prompt"),
  start: (id: string, language: string, purpose: string): Promise<void> => native?.liveStart?.(id, language, purpose) ?? missing(),
  audio: (id: string, base64: string) => native?.liveAudio?.(id, base64),
  stop: (id: string): Promise<void> => native?.liveStop?.(id) ?? Promise.resolve(),
  cancel: (id: string) => native?.liveCancel?.(id),
  download: (language: string): Promise<void> => native?.liveDownload?.(language) ?? missing(),
  listen: (listener: (event: Record<string, unknown>) => void): EventSubscription => native?.addListener?.("onSpeech", listener) ?? { remove() {} },
};
