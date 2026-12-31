// How a call's media travels in the app (flowplan#955), as in Flowplan's
// web app (components/calls/transport.ts): the call session talks to a
// CallTransport only. Without a media server it is the WebRTC mesh
// (mesh.ts: every participant to every other); once the instance has
// LiveKit (flowplan#954) a LiveKit transport takes its place – the session,
// the call screen and the native parts (CallKit, Android's call service,
// audio routes, picture in picture) stay as they are.
//
// The DOM's WebRTC types describe react-native-webrtc's classes too
// (@livekit/react-native-webrtc implements the same API); the native glue
// (src/calls/native.ts) hands in its constructors.
import type { CallMode } from "./types";

export type PeerState = "new" | "connecting" | "connected" | "failed" | "closed";
export type RemoteMedia = { userId: string; audio: MediaStream | null; camera: MediaStream | null; screen: MediaStream | null; state: PeerState };
export type LocalTracks = { audio: MediaStreamTrack | null; camera: MediaStreamTrack | null; screen: MediaStreamTrack | null };
export type TransportPeer = { id: string; speaker: boolean; camStream?: string; screenStream?: string };
export type MeshSignal =
  | { kind: "offer" | "answer"; to: string; sdp: string }
  | { kind: "ice"; to: string; candidate: RTCIceCandidateInit | null }
  | { kind: "bye"; to: string };
export type IncomingSignal = { kind: string; sdp?: string; candidate?: RTCIceCandidateInit | null };

export interface CallTransport {
  readonly kind: "mesh" | "livekit";
  readonly streamIds: { camera: string; screen: string };
  setPeers(peers: TransportPeer[], selfSpeaker: boolean): void;
  setLocal(tracks: LocalTracks): Promise<void>;
  setMode(mode: CallMode): void;
  receive(from: string, signal: IncomingSignal): void;
  remote(): RemoteMedia[];
  // Who of the others speaks right now, the loudest first (their ids).
  speaking?(): string[];
  onChange(listener: () => void): () => void;
  // A changed network (Wi-Fi ↔ mobile): new paths for every connection.
  restartIce(): void;
  close(): void;
}

// How the transport for a call is made: the mesh now; a LiveKit one when
// the instance's join answer names a media server (flowplan#954).
export type TransportFactory = (options: {
  selfId: string;
  iceServers: RTCIceServer[];
  send: (signal: MeshSignal) => void;
  // The join's answer as the server sent it (a LiveKit transport reads its
  // server address and token there).
  joined: Record<string, unknown>;
  // A request of this call (the session's: call and client added), e.g. a
  // fresh LiveKit token (/api/calls/token).
  request?: (path: string, body: Record<string, unknown>) => Promise<unknown>;
}) => CallTransport | Promise<CallTransport>;
