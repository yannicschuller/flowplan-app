// Calls in the app (flowplan#955), put together: the state machine
// (src/calls/machine.ts), the session (src/calls/session.ts) over the
// network to the instance (src/calls/network.ts: the window's session
// cookie, else the window's page), WebRTC from @livekit/react-native-webrtc
// (the mesh now; LiveKit's own transport once the instance has a media
// server, flowplan#954), the audio routes of @livekit/react-native, and the
// system's call UI (modules/flowplan-calls: CallKit and PushKit on iOS, the
// self-managed ConnectionService, the call notification, the foreground
// service and picture in picture on Android).
//
// Where calls start: the page hands its call to the app
// (FlowplanApp.calls.join, Flowplan with flowplan#955's server part), a
// ring is answered (CallKit, the call notification, the app's own ring
// screen), or a ring's notification is tapped. Only what the instance allows
// happens: its call switch, the rights of the page or conversation, do not
// disturb and quiet hours are the server's (/api/calls/*, the ring pushes).
import { AppState, Platform } from "react-native";
import * as Crypto from "expo-crypto";
import { useSyncExternalStore } from "react";
import * as Notifications from "expo-notifications";
import {
  addCallsListener,
  callsLinked,
  enterPictureInPicture,
  platformInfo,
  reportConnected,
  reportEnded,
  reportOutgoing,
  sessionCookies,
  setAutoPictureInPicture,
  setOverLockScreen,
  setSystemMuted,
  setSystemVideo,
  startCallService,
  stopCallService,
  takePending,
  type NativeRing,
} from "../../modules/flowplan-calls/src";
import { idle, next, systemEffects, type CallEvent, type CallState, type JoinedFrom } from "../calls/machine";
import { nativeNetwork, type CallNetwork, type UploadFile } from "../calls/network";
import type { PageProxy } from "../calls/page-proxy";
import { parseRing, ringFresh, ringKey, ringLeft, RingMemory, type Ring } from "../calls/ring";
import { startCallSession, type CallSession, type Facing, type SessionView } from "../calls/session";
import { meshTransport } from "../calls/mesh";
import type { TransportFactory } from "../calls/transport";
import { contextKey, contextOfKey, parseContext, type CallContext, type CallMode } from "../calls/types";
import { parseOutputs, routeAfterChange, startRoute, type AudioOutput } from "../calls/audio";
import { instanceFetch, instanceHeadersFor } from "../custom-headers";

/* eslint-disable @typescript-eslint/no-require-imports */
type WebRtc = typeof import("@livekit/react-native-webrtc");
type LiveKit = typeof import("@livekit/react-native");
// Loaded on the first call: builds without the native WebRTC module (a
// personal test build) keep working without calls.
let webrtc: WebRtc | null | undefined;
const rtc = (): WebRtc | null => {
  if (webrtc !== undefined) return webrtc;
  try {
    webrtc = require("@livekit/react-native-webrtc") as WebRtc;
  } catch {
    webrtc = null;
  }
  return webrtc;
};
let livekit: LiveKit | null | undefined;
const lk = (): LiveKit | null => {
  if (livekit !== undefined) return livekit;
  try {
    livekit = require("@livekit/react-native") as LiveKit;
  } catch {
    livekit = null;
  }
  return livekit;
};

export const callsAvailable = () => callsLinked() && !!rtc();

// ---- media ----

const cameraConstraints = (facing: Facing, mode: CallMode) => {
  const q = mode === "reduced" ? { width: 640, height: 360, frameRate: 15 } : { width: 1280, height: 720, frameRate: 30 };
  return { facingMode: facing === "front" ? "user" : "environment", width: q.width, height: q.height, frameRate: q.frameRate };
};
const media = {
  async microphone() {
    const stream = await rtc()!.mediaDevices.getUserMedia({ audio: true, video: false });
    return stream.getAudioTracks()[0] as unknown as MediaStreamTrack;
  },
  async camera(facing: Facing, mode: CallMode) {
    const stream = await rtc()!.mediaDevices.getUserMedia({ audio: false, video: cameraConstraints(facing, mode) });
    return stream.getVideoTracks()[0] as unknown as MediaStreamTrack;
  },
  // Android: MediaProjection (the system asks; @livekit/react-native-webrtc's
  // foreground service keeps it). iOS would need a broadcast upload
  // extension – not in this build: the screen button is not offered there.
  async screen() {
    if (Platform.OS !== "android") throw new Error("screenUnsupported");
    const stream = await rtc()!.mediaDevices.getDisplayMedia({});
    return stream.getVideoTracks()[0] as unknown as MediaStreamTrack;
  },
  async switchCamera(track: MediaStreamTrack) {
    const t = track as unknown as { _switchCamera?: () => void; applyConstraints?: (c: unknown) => Promise<void> };
    if (t._switchCamera) t._switchCamera();
  },
};
export const screenShareSupported = () => Platform.OS === "android";

const transport: TransportFactory = (options) => {
  const w = rtc()!;
  return meshTransport({
    selfId: options.selfId,
    iceServers: options.iceServers,
    send: options.send,
    connection: (config) => new w.RTCPeerConnection(config as never) as unknown as RTCPeerConnection,
    stream: () => new w.MediaStream() as unknown as MediaStream,
  });
};

// A video track or stream as the address RTCView shows (one stream per
// track, so the view does not start over with every render).
const trackStreams = new WeakMap<object, { toURL(): string }>();
export function streamUrl(source: MediaStream | MediaStreamTrack | null): string | null {
  if (!source) return null;
  const w = rtc();
  if (!w) return null;
  try {
    if ("toURL" in (source as object)) return (source as unknown as { toURL(): string }).toURL();
    let stream = trackStreams.get(source);
    if (!stream) {
      stream = new w.MediaStream([source as never]) as unknown as { toURL(): string };
      trackStreams.set(source, stream);
    }
    return stream.toURL();
  } catch {
    return null;
  }
}

// ---- the network ----

// A streamed GET with React Native's XMLHttpRequest: the text as it comes.
function streamText(url: string, headers: Record<string, string>, onText: (text: string) => void, onEnd: (ok: boolean) => void) {
  const xhr = new XMLHttpRequest();
  let seen = 0,
    over = false;
  const flush = () => {
    const text = xhr.responseText || "";
    if (text.length > seen) {
      onText(text.slice(seen));
      seen = text.length;
    }
    // A long call's stream would keep growing in memory: opened anew.
    if (seen > 4_000_000 && !over) {
      over = true;
      xhr.abort();
      onEnd(false);
    }
  };
  const end = (ok: boolean) => {
    if (over) return;
    over = true;
    onEnd(ok);
  };
  xhr.open("GET", url);
  xhr.withCredentials = false;
  for (const [name, value] of Object.entries({ ...instanceHeadersFor(url), ...headers })) xhr.setRequestHeader(name, value);
  xhr.onprogress = flush;
  xhr.onload = () => {
    flush();
    end(xhr.status >= 200 && xhr.status < 300);
  };
  xhr.onerror = () => end(false);
  xhr.ontimeout = () => end(false);
  xhr.send();
  return () => {
    over = true;
    xhr.abort();
  };
}

async function uploadFile(url: string, headers: Record<string, string>, fields: Record<string, string>, file: UploadFile) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  form.append("file", { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
  const answer = await instanceFetch(url, { method: "POST", headers, body: form, credentials: "omit" });
  return { status: answer.status, ok: answer.ok, json: () => answer.json() };
}

let pageProxy: PageProxy | null = null;
// The window's page, for instances or systems where the cookie cannot be read (Shell.tsx).
export function setPageProxy(proxy: PageProxy | null) {
  pageProxy = proxy;
}

// The way to the active profile's instance: its session cookie, else its page.
export async function callNetwork(origin: string): Promise<CallNetwork> {
  if (await sessionCookies(origin))
    return nativeNetwork({
      origin,
      cookies: () => sessionCookies(origin),
      fetch: (url, init) => instanceFetch(url, init as RequestInit),
      streamText,
      upload: uploadFile,
    });
  if (pageProxy) return pageProxy.network();
  throw new Error("signedOut");
}

// ---- the manager ----

export type CallSnapshot = { state: CallState; view: SessionView | null; outputs: AudioOutput[]; output: AudioOutput | null; minimized: boolean };
type Listener = () => void;

class CallManager {
  private state: CallState = idle;
  private session: CallSession | null = null;
  private view: SessionView | null = null;
  private listeners = new Set<Listener>();
  private memory = new RingMemory();
  private ringTimer: ReturnType<typeof setTimeout> | null = null;
  private origin: string | null = null;
  private snapshotCache: CallSnapshot = { state: idle, view: null, outputs: [], output: null, minimized: false };
  private outputs: AudioOutput[] = [];
  private output: AudioOutput | null = null;
  private minimized = false;
  private started = false;
  // Calls were used on this phone (Settings shows the call section only then).
  callsSeen = false;
  onOpenPath: ((path: string) => void) | null = null;

  start() {
    if (this.started || !callsLinked()) return;
    this.started = true;
    addCallsListener(({ event, body }) => {
      if (event === "onRing") this.ring(body as NativeRing);
      else if (event === "onAnswer") this.accept((body as NativeRing).key, body as NativeRing);
      else if (event === "onDecline") this.decline((body as { key: string }).key);
      else if (event === "onEnd") this.systemEnded((body as { key: string; reason?: string }).key);
      else if (event === "onMute") void this.session?.setMic(!(body as { muted: boolean }).muted);
      else if (event === "onAudioSession") {
        const w = rtc();
        if ((body as { active: boolean }).active) w?.RTCAudioSession?.audioSessionDidActivate?.();
        else w?.RTCAudioSession?.audioSessionDidDeactivate?.();
      }
    });
    // What happened before JavaScript ran (the app started by a ring).
    const pending = takePending();
    for (const ring of pending.rings ?? []) this.ring(ring);
    for (const key of pending.answers ?? []) this.accept(key);
    AppState.addEventListener("change", (s) => {
      if (s === "active") this.session?.wake();
    });
  }

  setOrigin(origin: string | null) {
    if (origin === this.origin) return;
    // Another profile: a running call ends (its session belongs to the old instance).
    if (this.origin && this.session) void this.leave();
    this.origin = origin;
  }

  subscribe = (listener: Listener) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  snapshot = () => this.snapshotCache;
  private emit() {
    this.snapshotCache = { state: this.state, view: this.view, outputs: this.outputs, output: this.output, minimized: this.minimized };
    for (const listener of [...this.listeners]) listener();
  }

  private dispatch(event: CallEvent) {
    const prev = this.state;
    const nextState = next(prev, event);
    if (nextState === prev) return;
    this.state = nextState;
    for (const effect of systemEffects(prev, nextState)) {
      switch (effect.kind) {
        case "reportOutgoing":
          reportOutgoing(effect.key, effect.title, false);
          break;
        case "reportConnected":
          reportConnected(effect.key);
          break;
        case "reportEnded":
          reportEnded(effect.key, effect.reason);
          break;
        case "foreground":
          if (!effect.on) {
            stopCallService();
            setAutoPictureInPicture(false);
            void lk()?.AudioSession.stopAudioSession().catch(() => {});
          }
          break;
        case "reportIncoming":
          // Reported by the native side when the ring arrived (PushKit, the
          // push services); a ring JavaScript heard of first only rings in the app.
          break;
      }
    }
    // Android: over the lock screen only while a call rings or runs.
    if (Platform.OS === "android" && (prev.phase === "idle" || prev.phase === "ended") !== (nextState.phase === "idle" || nextState.phase === "ended"))
      setOverLockScreen(nextState.phase !== "idle" && nextState.phase !== "ended");
    if (nextState.phase === "ended") {
      this.minimized = false;
      setTimeout(() => this.dispatch({ type: "reset" }), nextState.reason === "failed" ? 8000 : 1500);
    }
    this.emit();
  }

  // ---- rings ----

  ring(raw: NativeRing | Record<string, unknown>) {
    const ring = parseRing({ ...raw, type: "call" });
    if (!ring || !ringFresh(ring)) return;
    // Only the active profile's instance rings here.
    if (ring.origin && this.origin && ring.origin !== this.origin) return;
    const key = (raw as NativeRing).key || ringKey(ring);
    if (!this.memory.remember(key)) return;
    this.callsSeen = true;
    this.dispatch({ type: "ring", ring: { ...ring, call: ring.call }, now: Date.now() });
    if (this.ringTimer) clearTimeout(this.ringTimer);
    this.ringTimer = setTimeout(() => this.dispatch({ type: "ringTimeout", key: ringKey(ring), now: Date.now() }), ringLeft(ring));
  }

  // A tapped notification of a ring (an older relay's alert): answering it.
  ringTapped(data: unknown) {
    const ring = parseRing(data);
    if (!ring) return false;
    this.memory.forget(ringKey(ring));
    this.ring({ ...(data as Record<string, unknown>), key: ringKey(ring) });
    this.accept(ringKey(ring));
    return true;
  }

  accept(key?: string, extra?: NativeRing) {
    // Answered before the ring reached JavaScript (a cold start from CallKit).
    if (this.state.phase !== "ringing" && extra && parseRing({ ...extra, type: "call" })) this.ring({ ...extra });
    this.dispatch({ type: "accept", key, now: Date.now() });
    const s = this.state;
    if (s.phase !== "joining" || s.from !== "ring") {
      // Nothing rings here any more (over, or another instance's): the system's call ends.
      if (key && s.phase !== "active" && s.phase !== "reconnecting") reportEnded(key, "failed");
      return;
    }
    if (this.ringTimer) clearTimeout(this.ringTimer);
    void this.joinRing(s.ring);
  }

  decline(key?: string) {
    this.dispatch({ type: "decline", key, now: Date.now() });
  }

  private systemEnded(key: string) {
    const s = this.state;
    if (s.phase === "ringing" && s.key === key) return this.decline(key);
    if ((s.phase === "active" || s.phase === "reconnecting" || s.phase === "joining") && s.key === key) void this.leave();
  }

  private async joinRing(ring: Ring | null) {
    if (!ring || !this.origin) return this.dispatch({ type: "ended", reason: "failed", error: "signedOut", now: Date.now() });
    let context = ring.context;
    try {
      const network = await callNetwork(this.origin);
      // An older instance names only the conversation: which call runs there.
      if (!context)
        for (const candidate of ring.candidates) {
          const answer = (await network.get(`/api/calls/state?kind=${candidate.kind}&id=${candidate.id}`).catch(() => null)) as { call?: unknown } | null;
          if (answer?.call) {
            context = candidate;
            break;
          }
        }
      if (!context) return this.dispatch({ type: "ended", reason: "remote", now: Date.now() });
      this.startSession(context, "ring", network);
    } catch (e) {
      this.dispatch({ type: "ended", reason: "failed", error: (e as Error).message, now: Date.now() });
    }
  }

  // ---- joining ----

  // The page hands its call over (FlowplanApp.calls.join): true when taken.
  joinFromPage(raw: unknown, from: JoinedFrom = "page"): boolean {
    const context = parseContext(raw);
    if (!context || !callsAvailable() || !this.origin) return false;
    this.callsSeen = true;
    const s = this.state;
    if ((s.phase === "active" || s.phase === "reconnecting" || s.phase === "joining") && s.key === contextKey(context)) {
      this.setMinimized(false);
      return true;
    }
    if (this.session) void this.leave();
    this.dispatch({ type: "join", context, from, now: Date.now() });
    const origin = this.origin;
    void callNetwork(origin).then(
      (network) => this.startSession(context, from, network),
      (e) => this.dispatch({ type: "ended", reason: "failed", error: (e as Error).message, now: Date.now() }),
    );
    return true;
  }

  private startSession(context: CallContext, from: JoinedFrom, network: CallNetwork) {
    this.session?.leave().catch(() => {});
    const key = contextKey(context);
    const session = startCallSession(context, null, {
      network,
      media,
      transport,
      uuid: () => Crypto.randomUUID(),
      micOnJoin: from === "ring" || context.kind === "direct",
      whoAmI: async () => {
        const boot = (await network.get("/api/bootstrap")) as { user?: { id?: unknown; name?: unknown } } | null;
        return typeof boot?.user?.id === "string" ? { id: boot.user.id, name: typeof boot.user.name === "string" ? boot.user.name : "" } : null;
      },
      onJoined: (callId) => {
        this.dispatch({ type: "joined", context, callId, now: Date.now() });
        void this.startAudio(false);
        this.updateService();
      },
      onLost: () => this.dispatch({ type: "lost", now: Date.now() }),
      onBack: () => this.dispatch({ type: "back", now: Date.now() }),
      onEnd: (reason, error) => {
        if (this.session !== session) return;
        this.session = null;
        this.dispatch({ type: "ended", reason: reason === "left" ? "left" : reason, error, now: Date.now() });
      },
    });
    this.session = session;
    let last = session.snapshot();
    session.subscribe(() => {
      const view = session.snapshot();
      if (this.session !== session) return;
      // The system's call follows the microphone and camera.
      if (view.mic !== last.mic && Platform.OS === "ios") setSystemMuted(key, !view.mic);
      if (view.cam !== last.cam) {
        setSystemVideo(key, view.cam);
        if (view.cam && this.output === "earpiece") void this.setOutput("speaker");
      }
      if (view.mic !== last.mic || view.cam !== last.cam) this.updateService();
      last = view;
      this.view = view;
      this.emit();
    });
    this.view = session.snapshot();
    this.emit();
  }

  private updateService() {
    const s = this.state;
    const view = this.view;
    if (Platform.OS !== "android" || (s.phase !== "active" && s.phase !== "reconnecting")) return;
    const kinds: ("microphone" | "camera")[] = [];
    if (view?.mic) kinds.push("microphone");
    if (view?.cam) kinds.push("camera");
    startCallService(s.key, view?.call?.people.filter((p) => p.id !== view.self.id).map((p) => p.name).join(", ") ?? "", kinds);
    setAutoPictureInPicture(true);
  }

  async leave() {
    const session = this.session;
    this.session = null;
    this.dispatch({ type: "leave", now: Date.now() });
    await session?.leave().catch(() => {});
  }

  // ---- audio ----

  private async startAudio(video: boolean) {
    const kit = lk();
    if (!kit) return;
    try {
      if (Platform.OS === "android") {
        await kit.AudioSession.configureAudio({ android: { audioTypeOptions: kit.AndroidAudioTypePresets.communication } });
        await kit.AudioSession.startAudioSession();
        this.outputs = parseOutputs(await kit.AudioSession.getAudioOutputs());
        await this.setOutput(startRoute(this.outputs, video));
      } else {
        await kit.AudioSession.startAudioSession();
        this.outputs = ["earpiece", "speaker"];
        this.output = video ? "speaker" : "earpiece";
        if (video) await kit.AudioSession.selectAudioOutput("force_speaker");
      }
    } catch {}
    this.emit();
  }

  async refreshOutputs() {
    const kit = lk();
    if (!kit || Platform.OS !== "android") return;
    try {
      this.outputs = parseOutputs(await kit.AudioSession.getAudioOutputs());
      if (this.output) await this.setOutput(routeAfterChange(this.output, this.outputs, !!this.view?.cam));
    } catch {}
    this.emit();
  }

  async setOutput(output: AudioOutput) {
    const kit = lk();
    if (!kit) return;
    try {
      if (Platform.OS === "android") await kit.AudioSession.selectAudioOutput(output);
      else await kit.AudioSession.selectAudioOutput(output === "speaker" ? "force_speaker" : "default");
      this.output = output;
    } catch {}
    this.emit();
  }

  // iOS: the system's route picker (AirPods, car, AirPlay).
  showRoutePicker() {
    void lk()?.AudioSession.showAudioRoutePicker().catch(() => {});
  }

  // ---- the screen ----

  setMinimized(minimized: boolean) {
    this.minimized = minimized;
    this.emit();
  }

  pictureInPicture() {
    if (Platform.OS === "android") enterPictureInPicture(9, 16);
  }

  currentSession() {
    return this.session;
  }

  // The path beside the call (the page, the conversation) – the call bar's tap.
  contextOf(): CallContext | null {
    const s = this.state;
    if (s.phase === "active" || s.phase === "reconnecting") return s.context;
    if (s.phase === "joining") return s.context;
    if (s.phase === "ringing") return s.ring.context ?? null;
    return null;
  }
}

export const calls = new CallManager();
export const useCalls = () => useSyncExternalStore(calls.subscribe, calls.snapshot, calls.snapshot);
export const ringContextOf = (key: string | null) => (key ? contextOfKey(key) : null);
export const callsPlatform = () => platformInfo();

// A tapped notification of a ring (an older relay's alert, or iOS without
// CallKit): answering it – the notification's own link opens the
// conversation beside the call.
export function listenToRingTaps() {
  const take = (response: Notifications.NotificationResponse | null) => {
    const data = response?.notification.request.content.data as Record<string, unknown> | undefined;
    if (data?.type === "call") calls.ringTapped(data);
  };
  take(Notifications.getLastNotificationResponse());
  return Notifications.addNotificationResponseReceivedListener(take);
}
