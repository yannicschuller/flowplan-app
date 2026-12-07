// Where a call's sound goes (flowplan#955): the earpiece, the loudspeaker, a
// wired headset or a Bluetooth headset. Android lists the outputs
// (@livekit/react-native AudioSession: "earpiece", "speaker", "headset",
// "bluetooth") and the app picks one; iOS routes through CallKit and the
// system's route picker (AVRoutePickerView), the app only toggles the
// loudspeaker ("force_speaker" / "default").
//
// Pure: which output a call starts on and what the route button offers.
export type AudioOutput = "earpiece" | "speaker" | "headset" | "bluetooth";
const KNOWN: readonly AudioOutput[] = ["bluetooth", "headset", "earpiece", "speaker"];

export const parseOutputs = (list: unknown): AudioOutput[] =>
  Array.isArray(list) ? KNOWN.filter((o) => list.includes(o)) : [];

// A headset the person connected wins; video calls go to the loudspeaker
// (the phone is held in front of the face), voice calls to the earpiece.
export function startRoute(outputs: readonly AudioOutput[], video: boolean): AudioOutput {
  if (outputs.includes("bluetooth")) return "bluetooth";
  if (outputs.includes("headset")) return "headset";
  if (video || !outputs.includes("earpiece")) return "speaker";
  return "earpiece";
}

// The route after one that went away (a headset unplugged, Bluetooth off).
export function routeAfterChange(current: AudioOutput, outputs: readonly AudioOutput[], video: boolean): AudioOutput {
  if (outputs.includes(current)) return current;
  return startRoute(outputs, video);
}

// The order the route menu lists them in.
export const routeMenu = (outputs: readonly AudioOutput[]) => KNOWN.filter((o) => outputs.includes(o));
