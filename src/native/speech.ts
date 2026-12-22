// The device's side of window.FlowplanApp.speech (src/speech-bridge.ts):
// modules/flowplan-speech recognises, and the permission comes from where
// the platform keeps it – Apple's speech recognition (asked by the module;
// the sound is the page's, so the app needs no microphone of its own),
// Android's microphone, which the recognizer checks also for sound it is
// handed (expo-audio, the voice notes' permission).
import { Platform } from "react-native";
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from "expo-audio";
import { liveSpeech, liveSpeechSupported } from "../../modules/flowplan-speech/src";
import type { SpeechNative } from "../speech-bridge";

// Checked once: the OS version and the module do not change while the app runs.
export const speechLinked = liveSpeechSupported();

const androidPermission = async (): Promise<"granted" | "prompt" | "denied"> => {
  const answer = await getRecordingPermissionsAsync();
  return answer.granted ? "granted" : answer.canAskAgain ? "prompt" : "denied";
};

export const nativeSpeech: SpeechNative = {
  availability: async () => {
    const raw = (await liveSpeech.availability()) as Record<string, unknown>;
    return Platform.OS === "android" ? { ...raw, permission: await androidPermission().catch(() => "prompt") } : raw;
  },
  ask: async () => (Platform.OS === "android" ? (await requestRecordingPermissionsAsync()).granted : (await liveSpeech.permission()) === "granted"),
  start: (id, language, purpose) => liveSpeech.start(id, language, purpose),
  audio: (id, base64) => liveSpeech.audio(id, base64),
  stop: (id) => liveSpeech.stop(id),
  cancel: (id) => liveSpeech.cancel(id),
  download: (language) => liveSpeech.download(language),
  listen: (listener) => liveSpeech.listen(listener),
};
