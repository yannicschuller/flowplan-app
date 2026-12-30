// Whether notifications are allowed, from expo-notifications' answer. Its
// status alone is not enough on Android 13 and later: there it says "denied"
// from the start, before the person was ever asked, and only canAskAgain
// tells that the system would still show its question. Pure, so the tests run
// it in Node.
export type PushState = "granted" | "denied" | "undetermined";

export function pushStateOf(answer: { status: string; granted?: boolean; canAskAgain?: boolean }): PushState {
  if (answer.status === "granted") return "granted";
  if (answer.status === "undetermined") return "undetermined";
  // The permission is there, but notifications are off in the system
  // settings: a question would change nothing.
  return answer.canAskAgain && !answer.granted ? "undetermined" : "denied";
}

// For the page (mail settings), which only knows "off in the system
// settings": asked and refused is off, also where Android would ask again.
export const reportedPushState = (state: PushState, asked: boolean): PushState => (state === "undetermined" && asked ? "denied" : state);
