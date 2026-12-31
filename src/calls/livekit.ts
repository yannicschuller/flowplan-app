// The media server's transport in the app (flowplan#955 with Flowplan's
// #954): when the instance answers a join with LiveKit's address and a
// token (`media: { kind: "livekit", url, token }`), the call's media goes
// through LiveKit instead of the WebRTC mesh – the same CallTransport the
// session, the call screen and the native parts use, as in the web app
// (components/calls/livekit-transport.ts). The microphone, the camera
// (simulcast) and the screen (Android's MediaProjection, iOS's broadcast
// extension) are published as LiveKit's sources; every remote participant's
// identity is their Flowplan id (with the multi-device participation of
// another branch `<id>:<client>` – the part before ":" counts here).
//
// livekit-client is handed in (src/native/calls.ts loads it after
// @livekit/react-native's registerGlobals), so this file stays testable.
import type { CallTransport, LocalTracks, RemoteMedia, TransportPeer } from "./transport";

export type LiveKitAccess = { url: string; token: string };
// The media part of a join's (or /api/calls/token's) answer.
export function liveKitAccess(value: unknown): LiveKitAccess | null {
  const media = (value as { media?: unknown } | null)?.media ?? value;
  const m = media as { kind?: unknown; url?: unknown; token?: unknown } | null;
  if (!m || m.kind !== "livekit" || typeof m.url !== "string" || typeof m.token !== "string") return null;
  if (!/^wss?:\/\/[^\s]{1,300}$/.test(m.url) || m.token.length > 8192) return null;
  return { url: m.url, token: m.token };
}
// A participant's Flowplan id from their LiveKit identity.
export const identityUser = (identity: string) => identity.split(":")[0] ?? identity;

type Source = "microphone" | "camera" | "screen_share";
// What this file uses of livekit-client (structural: the real Room fits).
export type LkPublication = { kind: string; source: string; isSubscribed: boolean; isMuted: boolean; track?: { mediaStreamTrack?: MediaStreamTrack } | null; setSubscribed(on: boolean): void };
export type LkParticipant = { identity: string; trackPublications: Map<string, LkPublication>; getTrackPublication(source: Source): LkPublication | undefined };
export type LkRoom = {
  state: string;
  remoteParticipants: Map<string, LkParticipant>;
  // Everyone who speaks, oneself included, the loudest first.
  activeSpeakers?: { identity: string }[];
  localParticipant: {
    publishTrack(track: MediaStreamTrack, options: { source: Source; simulcast?: boolean }): Promise<unknown>;
    unpublishTrack(track: MediaStreamTrack, stop?: boolean): Promise<unknown>;
  };
  on(event: string, listener: (...args: unknown[]) => void): LkRoom;
  connect(url: string, token: string, options?: { autoSubscribe?: boolean }): Promise<void>;
  disconnect(): Promise<void>;
};
export type LiveKitDeps = {
  room: () => LkRoom;
  // A stream for a remote track (react-native-webrtc's MediaStream).
  stream: (track: MediaStreamTrack) => MediaStream;
  // A fresh token (POST /api/calls/token) when the connection must be made again.
  freshAccess?: () => Promise<LiveKitAccess | null>;
};

const SLOTS: Record<keyof LocalTracks, Source> = { audio: "microphone", camera: "camera", screen: "screen_share" };
// livekit-client's RoomEvent names this file listens to.
const EVENTS = [
  "trackPublished",
  "participantConnected",
  "participantDisconnected",
  "trackSubscribed",
  "trackUnsubscribed",
  "trackMuted",
  "trackUnmuted",
  "connectionStateChanged",
  "activeSpeakersChanged",
] as const;

export async function livekitTransport(access: LiveKitAccess, deps: LiveKitDeps): Promise<CallTransport> {
  const room = deps.room();
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of [...listeners]) listener();
  };
  let speaker = false;
  let closed = false;
  let local: LocalTracks = { audio: null, camera: null, screen: null };
  const published: LocalTracks = { audio: null, camera: null, screen: null };
  const streams = new WeakMap<MediaStreamTrack, MediaStream>();
  const streamOf = (track: MediaStreamTrack | null | undefined) => {
    if (!track) return null;
    let stream = streams.get(track);
    if (!stream) streams.set(track, (stream = deps.stream(track)));
    return stream;
  };
  // On a phone: every speaker's audio, the screen, and the cameras (the
  // call screen shows a grid of at most a few).
  const subscribeAll = () => {
    for (const p of room.remoteParticipants.values()) for (const pub of p.trackPublications.values()) pub.setSubscribed(true);
  };
  for (const event of EVENTS)
    room.on(event, () => {
      if (event === "trackPublished") subscribeAll();
      emit();
    });
  room.on("disconnected", () => {
    if (closed) return;
    emit();
    // Dropped by the network: once more with a fresh token.
    void (async () => {
      const fresh = await deps.freshAccess?.().catch(() => null);
      if (!fresh || closed) return;
      try {
        for (const slot of Object.keys(SLOTS) as (keyof LocalTracks)[]) published[slot] = null;
        await room.connect(fresh.url, fresh.token, { autoSubscribe: false });
        subscribeAll();
        await sync();
      } catch {}
      emit();
    })();
  });

  async function sync() {
    if (closed || room.state !== "connected") return;
    for (const slot of Object.keys(SLOTS) as (keyof LocalTracks)[]) {
      const want = speaker ? local[slot] : null;
      const have = published[slot];
      if (want === have) continue;
      if (have) {
        await room.localParticipant.unpublishTrack(have, false).catch(() => {});
        published[slot] = null;
      }
      if (want) {
        try {
          await room.localParticipant.publishTrack(want, { source: SLOTS[slot], simulcast: slot === "camera" });
          published[slot] = want;
        } catch {
          // Not (yet) allowed: the server's grant follows the call's state.
        }
      }
    }
  }

  await room.connect(access.url, access.token, { autoSubscribe: false });
  subscribeAll();

  return {
    kind: "livekit",
    streamIds: { camera: "lk-camera", screen: "lk-screen" },
    setPeers(_peers: TransportPeer[], selfSpeaker: boolean) {
      if (speaker === selfSpeaker) return;
      speaker = selfSpeaker;
      void sync();
    },
    async setLocal(tracks) {
      local = { ...tracks };
      await sync();
    },
    setMode() {},
    receive() {},
    remote(): RemoteMedia[] {
      const state = room.state === "connected" ? "connected" : room.state === "disconnected" ? "closed" : "connecting";
      return [...room.remoteParticipants.values()].map((p) => {
        const track = (source: Source) => {
          const pub = p.getTrackPublication(source);
          return pub && pub.isSubscribed && !pub.isMuted ? (pub.track?.mediaStreamTrack ?? null) : null;
        };
        return { userId: identityUser(p.identity), audio: streamOf(track("microphone")), camera: streamOf(track("camera")), screen: streamOf(track("screen_share")), state };
      });
    },
    speaking: () => (room.activeSpeakers ?? []).filter((p) => room.remoteParticipants.has(p.identity)).map((p) => identityUser(p.identity)),
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    // LiveKit finds new paths itself.
    restartIce() {},
    close() {
      closed = true;
      void room.disconnect().catch(() => {});
    },
  };
}
