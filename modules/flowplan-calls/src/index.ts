// Calls of the app (flowplan#955) on the native side: iOS CallKit and
// PushKit (the VoIP token, rings while the app is not running), Android's
// self-managed ConnectionService with the call notification (full screen
// where allowed), the foreground service, picture in picture, and the end
// of a ring the instance announced (relay `call_end`, onRingEnded). Every function is a no-op in builds without the
// module (Expo Go, tests); src/native/calls.ts drives it.
import { requireOptionalNativeModule } from "expo";

export type NativeRing = {
  key: string;
  type?: string;
  call?: string | null;
  context?: string | null;
  by?: string;
  title?: string;
  url?: string | null;
  origin?: string | null;
  notificationId?: string | null;
  sentAt?: number;
  // The ring's one-time answer ticket (src/calls/ring.ts).
  ticket?: string | null;
};
export type CallsEvent =
  | { event: "onRing"; body: NativeRing }
  | { event: "onAnswer"; body: NativeRing }
  | { event: "onDecline"; body: { key: string } }
  | { event: "onEnd"; body: { key: string; reason?: string } }
  | { event: "onMute"; body: { key: string; muted: boolean } }
  | { event: "onVoipToken"; body: { token: string | null } }
  | { event: "onAudioSession"; body: { active: boolean } }
  // A ring is over elsewhere (relay PROTOCOL §6.13): its key (the call's id) and why.
  | { event: "onRingEnded"; body: { key: string; reason?: string } };

type Subscription = { remove(): void };
type NativeModule = {
  platformInfo(): { sdk: number; fullScreenAllowed: boolean; callKit: boolean };
  voipToken(): string | null;
  takePending(): { rings?: NativeRing[]; answers?: string[] };
  reportOutgoing(key: string, title: string, video: boolean): void;
  reportConnected(key: string): void;
  reportEnded(key: string, reason: string): void;
  setMuted(key: string, muted: boolean): void;
  setVideo(key: string, video: boolean): void;
  startForeground(key: string, title: string, kinds: string[]): void;
  stopForeground(): void;
  enterPictureInPicture(width: number, height: number): boolean;
  setAutoPictureInPicture(enabled: boolean): void;
  inPictureInPicture(): boolean;
  openFullScreenSettings(): void;
  showRing(ring: NativeRing): void;
  setOverLockScreen(on: boolean): void;
  addListener(event: string, listener: (body: never) => void): Subscription;
};

const native = requireOptionalNativeModule<NativeModule>("FlowplanCalls");

const safe = <T>(fn: () => T, fallback: T): T => {
  try {
    return native ? fn() : fallback;
  } catch {
    return fallback;
  }
};

export const callsLinked = () => !!native;
export const platformInfo = () => safe(() => native!.platformInfo(), { sdk: 0, fullScreenAllowed: false, callKit: false });
export const voipToken = () => safe(() => native!.voipToken(), null);
export const takePending = () => safe(() => native!.takePending(), { rings: [], answers: [] });
export const reportOutgoing = (key: string, title: string, video: boolean) => safe(() => native!.reportOutgoing(key, title, video), undefined);
export const reportConnected = (key: string) => safe(() => native!.reportConnected(key), undefined);
export const reportEnded = (key: string, reason: string) => safe(() => native!.reportEnded(key, reason), undefined);
export const setSystemMuted = (key: string, muted: boolean) => safe(() => native!.setMuted(key, muted), undefined);
export const setSystemVideo = (key: string, video: boolean) => safe(() => native!.setVideo(key, video), undefined);
export const startCallService = (key: string, title: string, kinds: ("microphone" | "camera")[]) => safe(() => native!.startForeground(key, title, kinds), undefined);
export const stopCallService = () => safe(() => native!.stopForeground(), undefined);
export const enterPictureInPicture = (width: number, height: number) => safe(() => native!.enterPictureInPicture(width, height), false);
// Android: the app is the small window now.
export const inPictureInPicture = () => safe(() => native!.inPictureInPicture(), false);
export const setAutoPictureInPicture = (enabled: boolean) => safe(() => native!.setAutoPictureInPicture(enabled), undefined);
export const openFullScreenSettings = () => safe(() => native!.openFullScreenSettings(), undefined);
export const setOverLockScreen = (on: boolean) => safe(() => native!.setOverLockScreen(on), undefined);
export const showRingNotification = (ring: NativeRing) => safe(() => native!.showRing(ring), undefined);

const EVENTS: CallsEvent["event"][] = ["onRing", "onAnswer", "onDecline", "onEnd", "onMute", "onVoipToken", "onAudioSession", "onRingEnded"];
export function addCallsListener(listener: (event: CallsEvent) => void): Subscription {
  if (!native) return { remove() {} };
  const subscriptions = EVENTS.map((event) => {
    try {
      return native.addListener(event, ((body: unknown) => listener({ event, body } as CallsEvent)) as (body: never) => void);
    } catch {
      return { remove() {} };
    }
  });
  return { remove: () => subscriptions.forEach((s) => s.remove()) };
}
