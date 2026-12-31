// Who the call shows large, in the call screen and in picture in picture
// (flowplan#2010): a shared screen first, else whoever speaks, else the one
// shown before, else the first of the others. And whether the call is one
// with pictures: only then does it get a small window. Pure.
import type { RemoteMedia } from "./transport";
import type { CallMode, CallView, Participant } from "./types";

// Someone else takes the picture only after speaking this long: a cough or
// a "yes" does not make it jump.
export const SPEAKER_HOLD_MS = 1000;

export type Stage = { person: Participant; media: MediaStream | null; screen: boolean };

export function stageOf(call: CallView | null, selfId: string, remote: readonly RemoteMedia[], speaking: string | null): Stage | null {
  const others = (call?.people ?? []).filter((p) => p.id !== selfId);
  const of = (id: string) => remote.find((r) => r.userId === id);
  const sharing = others.find((p) => p.media.screen && of(p.id)?.screen);
  if (sharing) return { person: sharing, media: of(sharing.id)?.screen ?? null, screen: true };
  const person = others.find((p) => p.id === speaking) ?? others[0];
  return person ? { person, media: of(person.id)?.camera ?? null, screen: false } : null;
}

// Somebody's camera or screen is on now (one's own counts).
export const showsVideo = (call: CallView | null, self: { cam: boolean; screen: boolean }, mode: CallMode): boolean =>
  mode !== "audio" && (self.cam || self.screen || !!call?.people.some((p) => p.media.cam || p.media.screen));
