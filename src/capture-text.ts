// The text field of the capture sheets (flowplan#1119): folded into
// "+ Text" under the title until the person opens it; this device
// remembers whether they want it open (src/store.ts captureTextOpen, no
// setting). An open field with text stays open; an empty one folds again
// with the same control. Text already there (shared text, src/screens/
// ShareCapture.tsx) shows the field at once. Flowplan's quick capture on
// phones does the same (components/quick-capture.tsx there).
export type CaptureTextState = { open: boolean; text: string };

export const captureTextShown = ({ open, text }: CaptureTextState) => open || text !== "";

// What the control under the title does: open the field, fold it (only an
// empty one), or nothing (a field with text: it is the field's heading).
export function captureTextToggle(state: CaptureTextState): "open" | "close" | null {
  if (!captureTextShown(state)) return "open";
  return state.text === "" ? "close" : null;
}
