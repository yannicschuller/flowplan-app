// Handwriting recognition on the device for the page's ink (notebooks, PDF
// annotations, drawings). iOS: the strokes are drawn into an image and read
// by Vision (ios/FlowplanInkModule.swift). Android: ML Kit Digital Ink
// Recognition reads the strokes themselves, line by line
// (android/…/FlowplanInkModule.kt; the model of the phone's language is
// downloaded once, on first use). Without the native module it is not
// available.
import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";
import { getLocales } from "expo-localization";
import { androidInkPayload, inkPayload, inkResult, type InkRequest, type InkResult } from "./ink";

export type { InkLine, InkPoint, InkRequest, InkResult, InkStroke } from "./ink";

type NativeModule = {
  isAvailable(): boolean;
  // iOS: JSON of inkPayload; Android: JSON of androidInkPayload. Both answer
  // { lines: [{ text, box }] }. Rejects with ERR_INK_CANCELLED when a newer
  // request for the same id replaced it.
  recognize(json: string): Promise<unknown>;
};

const native = Platform.OS === "ios" || Platform.OS === "android" ? requireOptionalNativeModule<NativeModule>("FlowplanInk") : null;

export function inkRecognitionAvailable(): boolean {
  try {
    return !!native?.isAvailable();
  } catch {
    return false;
  }
}

const languages = () => {
  try {
    return getLocales().map((locale) => locale.languageTag);
  } catch {
    return [];
  }
};

// Throws "unavailable" without the native module, otherwise what the
// recogniser failed with.
export async function recognizeInk(request: InkRequest): Promise<InkResult> {
  if (!native) throw new Error("unavailable");
  return inkResult(await native.recognize(Platform.OS === "android" ? androidInkPayload(request, languages()) : inkPayload(request)));
}
