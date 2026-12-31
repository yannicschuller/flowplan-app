// Calls in the app (flowplan#955), put together: the state machine
// (src/calls/machine.ts), the session (src/calls/session.ts) over the
// network to the instance (src/calls/network.ts: a call token for this
// call and installation – never the web view's session cookie – else the
// window's page for older instances), WebRTC from
// @livekit/react-native-webrtc (the mesh, or LiveKit's transport when the
// instance has a media server, src/calls/livekit.ts), the audio routes of
// @livekit/react-native, and the system's call UI (modules/flowplan-calls: CallKit and PushKit on iOS, the
// self-managed ConnectionService, the call notification, the foreground
// service and picture in picture on Android).
//
// Where calls start: the page hands its call to the app
// (FlowplanApp.calls.join, Flowplan with flowplan#955's server part), a
// ring is answered (CallKit, the call notification, the app's own ring
// screen), or a ring's notification is tapped. The page hands its call token
// with the call; a ring carries a one-time answer ticket, redeemed with this
// installation's device token for a call token (POST /api/calls/answer) –
// so a ring is answered from the lock screen without the web view. A ring
// that is over elsewhere (answered on another device, declined, the caller
// hung up, the call ended) stops at once: the relay's `call_end`
// (modules/flowplan-calls' onRingEnded). Only what the instance allows
// happens: its call switch, the rights of the page or conversation, do not
// disturb and quiet hours are the server's (/api/calls/*, the ring pushes).
import { Alert, AppState, Platform } from "react-native";
import Constants from "expo-constants";
import * as Crypto from "expo-crypto";
import { useSyncExternalStore } from "react";
import * as Notifications from "expo-notifications";
import {
  addCallsListener,
  callsLinked,
  enterPictureInPicture,
  inPictureInPicture,
  platformInfo,
  reportConnected,
  reportEnded,
  reportOutgoing,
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
import { CallHttpError, errorText, isCallToken, nativeNetwork, told, type CallCredentials, type CallNetwork } from "../calls/network";
import type { PageProxy } from "../calls/page-proxy";
import { parseRing, parseRingEnd, ringFresh, RING_SHOW_MS, ringKey, ringLeft, RingMemory, type Ring } from "../calls/ring";
import { joiningView, startCallSession, type CallSession, type ElsewhereCode, type Facing, type JoinDevice, type SessionView } from "../calls/session";
import { liveKitAccess, livekitTransport } from "../calls/livekit";
import { store } from "../store";
import { t } from "../i18n";
import { meshTransport } from "../calls/mesh";
import type { TransportFactory } from "../calls/transport";
import { contextKey, contextOfKey, parseContext, videoAllowed, type CallContext, type CallMode } from "../calls/types";
import { parseOutputs, routeAfterChange, startRoute, type AudioOutput } from "../calls/audio";
import { instanceFetch, instanceHeadersFor } from "../custom-headers";
import { networkConnected, onNetworkChange } from "../network-changes";
import { timeoutSignal } from "../server";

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

// iOS: the small window for the picture this view shows. Never fatal.
export function startPip(view: { current: unknown }) {
  try {
    (rtc() as unknown as { startIOSPIP?: (ref: { current: unknown }) => void } | null)?.startIOSPIP?.(view);
  } catch {}
}

export { inPictureInPicture };

export const callsAvailable = () => callsLinked() && !!rtc();

// ---- media ----

const cameraConstraints = (facing: Facing, mode: CallMode) => {
  const q = mode === "reduced" ? { width: 640, height: 360, frameRate: 15 } : { width: 1280, height: 720, frameRate: 30 };
  return { facingMode: facing === "front" ? "user" : "environment", width: q.width, height: q.height, frameRate: q.frameRate };
};
// Not allowed on this device: a code the call screen has a text for.
const refusedAs = (code: "micDenied" | "cameraDenied") => (error: unknown) => {
  throw (error as { name?: unknown } | null)?.name === "SecurityError" ? new Error(code) : error;
};
const media = {
  async microphone() {
    const stream = await rtc()!.mediaDevices.getUserMedia({ audio: true, video: false }).catch(refusedAs("micDenied"));
    return stream.getAudioTracks()[0] as unknown as MediaStreamTrack;
  },
  async camera(facing: Facing, mode: CallMode) {
    const stream = await rtc()!.mediaDevices.getUserMedia({ audio: false, video: cameraConstraints(facing, mode) }).catch(refusedAs("cameraDenied"));
    return stream.getVideoTracks()[0] as unknown as MediaStreamTrack;
  },
  // Android: MediaProjection (the system asks; @livekit/react-native-webrtc's
  // foreground service keeps it). iOS: the broadcast upload extension
  // (plugins/with-broadcast.js) – the system's broadcast picker is shown
  // (the call screen's ScreenCapturePickerView), the extension sends the
  // screen to the app through the App Group, and react-native-webrtc's
  // getDisplayMedia reads it there.
  async screen() {
    if (Platform.OS === "ios") {
      if (!broadcastAvailable()) throw new Error("screenUnsupported");
      await showBroadcastPicker?.();
    } else if (Platform.OS !== "android") throw new Error("screenUnsupported");
    const stream = await rtc()!.mediaDevices.getDisplayMedia({});
    return stream.getVideoTracks()[0] as unknown as MediaStreamTrack;
  },
  async switchCamera(track: MediaStreamTrack) {
    const t = track as unknown as { _switchCamera?: () => void; applyConstraints?: (c: unknown) => Promise<void> };
    if (t._switchCamera) t._switchCamera();
  },
};
// iOS: the build carries the broadcast extension (app.config.ts extra.broadcast).
export const broadcastAvailable = () => Platform.OS === "ios" && (Constants.expoConfig?.extra as { broadcast?: boolean } | undefined)?.broadcast === true;
export const screenShareSupported = () => Platform.OS === "android" || broadcastAvailable();
// The call screen's broadcast picker (iOS): set while it is shown.
let showBroadcastPicker: (() => Promise<void>) | null = null;
export function setBroadcastPicker(show: (() => Promise<void>) | null) {
  showBroadcastPicker = show;
}

let globalsRegistered = false;
const transport: TransportFactory = async (options) => {
  const w = rtc()!;
  // The instance has a media server: LiveKit's transport (src/calls/livekit.ts).
  const access = liveKitAccess(options.joined);
  const kit = lk();
  if (access && kit) {
    if (!globalsRegistered) {
      kit.registerGlobals();
      globalsRegistered = true;
    }
    const client = require("livekit-client") as typeof import("livekit-client");
    return await livekitTransport(access, {
      room: () => new client.Room({ adaptiveStream: false, dynacast: true }) as never,
      stream: (track) => new w.MediaStream([track as never]) as unknown as MediaStream,
      freshAccess: async () => (options.request ? liveKitAccess(await options.request("token", {})) : null),
    });
  }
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
function streamText(url: string, headers: Record<string, string>, onText: (text: string) => void, onEnd: (ok: boolean, status?: number) => void) {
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
    onEnd(ok, xhr.status);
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

let pageProxy: PageProxy | null = null;
// The window's page, for instances that hand no call token (Shell.tsx).
export function setPageProxy(proxy: PageProxy | null) {
  pageProxy = proxy;
}

// A request without an answer is given up: the call's messages go one after
// another, and the ones behind it wait. (Android has no limit of its own.)
const REQUEST_MS = 15_000;

// The way to the active profile's instance for one call: its call token
// with this installation's device token, else (an older instance) its page.
export async function callNetwork(origin: string, credentials: CallCredentials | null): Promise<CallNetwork> {
  if (credentials)
    return nativeNetwork({
      origin,
      credentials: () => credentials,
      fetch: (url, init) => instanceFetch(url, { ...init, signal: timeoutSignal(REQUEST_MS) } as RequestInit),
      streamText,
    });
  if (pageProxy) return pageProxy.network();
  throw new Error("signedOut");
}

// A ring's ticket: answered (a call token for it) or declined, with this
// installation's device token – no web view, no session cookie.
type Answered = { token: string; call: string; context: CallContext };
async function ticketRequest(origin: string, action: "answer" | "decline", ticket: string): Promise<unknown> {
  const device = store.deviceToken();
  if (!device) throw new Error("signedOut");
  const answer = await instanceFetch(`${origin}/api/calls/${action}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${device}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ ticket }),
    credentials: "omit",
    signal: timeoutSignal(REQUEST_MS),
  });
  const body = await answer.json().catch(() => null);
  if (!answer.ok) throw new CallHttpError(answer.status, errorText(body, answer.status));
  return body;
}
async function redeemTicket(origin: string, ticket: string): Promise<Answered | null> {
  const body = (await ticketRequest(origin, "answer", ticket)) as { token?: unknown; call?: unknown; context?: unknown } | null;
  const context = parseContext(body?.context);
  return body && isCallToken(body.token) && typeof body.call === "string" && context ? { token: body.token, call: body.call, context } : null;
}

// The token refreshes every 4 minutes (it lives 10).
const REFRESH_MS = 4 * 60_000;

// In the call on another device already (409 already_in_call): the
// `device` of the join again. "transfer" brings the call here; "add" joins
// with this device as well (at most 3 devices: 409 too_many_devices, then
// only "transfer" is left).
function askAlreadyInCall(options: JoinDevice[], code: ElsewhereCode): Promise<JoinDevice | null> {
  return new Promise((resolve) => {
    const buttons: { text: string; style?: "cancel"; onPress: () => void }[] = [];
    if (options.includes("transfer")) buttons.push({ text: t("callTransferHere"), onPress: () => resolve("transfer") });
    if (options.includes("add")) buttons.push({ text: t("callAddDevice"), onPress: () => resolve("add") });
    if (!buttons.length) return resolve(null);
    buttons.push({ text: t("callElsewhereCancel"), style: "cancel", onPress: () => resolve(null) });
    const body = code === "too_many_devices" ? t("callTooManyDevices") : t("callElsewhereBody");
    Alert.alert(t("callElsewhereTitle"), body, buttons, { cancelable: true, onDismiss: () => resolve(null) });
  });
}

// ---- the manager ----

// The instance still has to hear that this device left or declined.
const AFTER_MS = 3000;

export type CallSnapshot = { state: CallState; view: SessionView | null; outputs: AudioOutput[]; output: AudioOutput | null; minimized: boolean };
type Listener = () => void;

// Whether the app is still joining what it was: not hung up, no other call
// meanwhile. (A ring that has come to wait changes nothing about it.)
const sameJoin = (a: CallState, b: CallState) => a.phase === "joining" && b.phase === "joining" && a.ring === b.ring && a.context === b.context;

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
      else if (event === "onEnd") this.systemEnded((body as { key: string }).key, (body as { reason?: string }).reason);
      else if (event === "onRingEnded") this.ringEnded(body as { key?: unknown; call?: unknown; reason?: unknown });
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
    // Another network, or one again after none: what was open on the old one
    // is dead. (Android reports every change of the same one, too.)
    let network: string | null = null;
    onNetworkChange((state) => {
      const before = network;
      network = networkConnected(state) ? (state.type ?? "") : null;
      if (network !== null && network !== before) this.session?.wake(true);
    });
  }

  setOrigin(origin: string | null) {
    if (origin === this.origin) return;
    // Another profile: a running call ends (its session belongs to the old instance).
    if (this.origin) void this.leave();
    // So does a ring of the old one: its ticket is not for the new instance.
    if (this.origin && this.state.phase === "ringing") this.dispatch({ type: "ringTimeout", key: this.state.key, now: Date.now() });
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
        case "reportAnswered":
          // Android: answered on the app's own screen, the phone rings no
          // longer. CallKit is where an iPhone answers, it knows.
          if (Platform.OS === "android") reportConnected(effect.key);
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
    // A ring that waited for this call's end gets the whole screen.
    if (nextState.phase === "ringing") this.minimized = false;
    // So does another call, and nothing of the one before shows in it.
    if (nextState.phase === "joining" && !sameJoin(prev, nextState)) {
      this.minimized = false;
      this.view = nextState.context && joiningView(nextState.context);
    }
    if (nextState.phase === "ended") {
      this.minimized = false;
      // Why it failed stays until the person closes it.
      if (nextState.reason !== "failed") setTimeout(() => this.state === nextState && this.dispatch({ type: "reset" }), 1500);
      setTimeout(() => this.runAfter(), AFTER_MS);
    }
    this.emit();
  }

  // Whether something rings or runs here.
  busy = () => this.state.phase !== "idle" && this.state.phase !== "ended";
  // What waits until that is over and the instance has heard of it: the
  // newest only.
  private after: (() => void) | null = null;
  whenOver(then: () => void) {
    this.after = then;
    if (!this.busy()) this.runAfter();
  }
  private runAfter() {
    if (this.busy()) return;
    const then = this.after;
    this.after = null;
    then?.();
  }

  // ---- rings ----

  ring(raw: NativeRing | Record<string, unknown>) {
    const ring = parseRing({ ...raw, type: "call" });
    const key = (raw as NativeRing).key || (ring ? ringKey(ring) : "");
    // Only the active profile's instance rings here. The system shows the
    // ring all the same and does not end it by itself (CallKit).
    if (!ring || !ringFresh(ring) || (ring.origin && this.origin && ring.origin !== this.origin)) return void setTimeout(() => this.endUnknown(key, "unanswered"), RING_SHOW_MS);
    // Seen before: over here already, or its end was faster.
    if (!this.memory.remember(key)) return this.endUnknown(key, "answeredElsewhere");
    this.callsSeen = true;
    this.dispatch({ type: "ring", ring: { ...ring, call: ring.call }, now: Date.now() });
    // The call this phone is in already.
    if (!this.knows(ringKey(ring))) return this.endUnknown(key, "answeredElsewhere");
    if (this.ringTimer) clearTimeout(this.ringTimer);
    this.ringTimer = setTimeout(() => this.dispatch({ type: "ringTimeout", key: ringKey(ring), now: Date.now() }), ringLeft(ring));
  }

  // Whether the system's `key` rings, waits or runs here.
  private knows(key: string) {
    const ring = this.ringing();
    return this.runs(key) || (!!ring && ringKey(ring) === key);
  }
  // A ring the system shows that nothing here can answer.
  private endUnknown(key: string, reason: "unanswered" | "answeredElsewhere") {
    if (key && !this.knows(key)) reportEnded(key, reason);
  }
  // The ring that rings, or waits in a call.
  private ringing(): Ring | null {
    const s = this.state;
    return s.phase === "ringing" ? s.ring : s.phase === "joining" || s.phase === "active" || s.phase === "reconnecting" ? s.waiting : null;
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
    const before = this.state;
    this.dispatch({ type: "accept", key, now: Date.now() });
    const s = this.state;
    if (s === before || s.phase !== "joining") {
      // Nothing rings here any more (over, or another instance's): the system's call ends.
      if (key && !this.runs(key)) reportEnded(key, "failed");
      return;
    }
    if (this.ringTimer) clearTimeout(this.ringTimer);
    // Answered while in another call: that one is left.
    void this.endSession();
    void this.joinRing(s.ring);
  }

  decline(key?: string) {
    const rings = this.ringing();
    const ring = rings && (!key || key === ringKey(rings)) ? rings : null;
    this.dispatch({ type: "decline", key, now: Date.now() });
    // The instance hears it (its ticket): the person's other devices stop
    // ringing, the caller sees the "no".
    if (ring?.ticket && this.origin) void ticketRequest(this.origin, "decline", ring.ticket).catch(() => {});
  }

  // The ring is over elsewhere (relay `call_end`): answered on another
  // device, declined, the caller hung up, the call ended.
  ringEnded(raw: { key?: unknown; call?: unknown; reason?: unknown }) {
    const end = parseRingEnd({ ...raw, type: "call_end", call: raw.call ?? raw.key });
    if (!end) return;
    this.memory.remember(end.call);
    this.dispatch({ type: "ringEnded", key: end.call, reason: end.reason, now: Date.now() });
  }

  // Whether the system's `key` is the call this phone is in (or joining).
  private runs(key: string) {
    const s = this.state;
    return (s.phase === "active" || s.phase === "reconnecting" || s.phase === "joining") && s.systemKey === key;
  }

  private systemEnded(key: string, reason?: string) {
    // Nobody answered in time (Android's own 45 s): missed, which is no "no" –
    // the instance is not told, and the person's other devices ring on.
    if (reason === "missed") this.dispatch({ type: "ringTimeout", key, now: Date.now() });
    else if (this.runs(key)) void this.leave();
    else this.decline(key);
  }

  private async joinRing(ring: Ring | null) {
    if (!ring || !this.origin) return this.dispatch({ type: "ended", reason: "failed", error: "signedOut", now: Date.now() });
    const origin = this.origin;
    // Hung up, or another call meanwhile: this one is not joined any more.
    const joining = this.state;
    const over = () => !sameJoin(this.state, joining);
    let context = ring.context;
    try {
      // The ring's ticket for a call token of this installation (no web view).
      const device = store.deviceToken();
      const answered = ring.ticket && device ? await redeemTicket(origin, ring.ticket) : null;
      // Without an answer: an older instance, through the page.
      const network = await callNetwork(origin, answered && device ? { token: answered.token, device } : null);
      if (over()) return;
      if (answered) return this.startSession(answered.context, "ring", network);
      // An older instance names only the conversation: which call runs there.
      if (!context)
        for (const candidate of ring.candidates) {
          const answer = (await network.get(`/api/calls/state?kind=${candidate.kind}&id=${candidate.id}`).catch(() => null)) as { call?: unknown } | null;
          if (answer?.call) {
            context = candidate;
            break;
          }
        }
      if (over()) return;
      if (!context) return this.dispatch({ type: "ended", reason: "remote", now: Date.now() });
      this.startSession(context, "ring", network);
    } catch (e) {
      if (!over()) this.dispatch({ type: "ended", reason: "failed", error: told(e), now: Date.now() });
    }
  }

  // ---- joining ----

  // The page hands its call over (FlowplanApp.calls.join): true when taken.
  // With the page's call token for this call (instances with flowplan#955's
  // follow-ups); without one the page makes the requests.
  joinFromPage(raw: unknown, from: JoinedFrom = "page"): boolean {
    const context = parseContext(raw);
    const token = (raw as { token?: unknown } | null)?.token;
    const device = store.deviceToken();
    const credentials = isCallToken(token) && device ? { token, device } : null;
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
    const joining = this.state;
    void callNetwork(origin, credentials).then(
      (network) => void (sameJoin(this.state, joining) && this.startSession(context, from, network)),
      (e) => sameJoin(this.state, joining) && this.dispatch({ type: "ended", reason: "failed", error: told(e), now: Date.now() }),
    );
    return true;
  }

  private startSession(context: CallContext, from: JoinedFrom, network: CallNetwork) {
    void this.endSession();
    // The system's key of this call, for as long as the session lives.
    const key = this.state.phase === "joining" ? this.state.systemKey : contextKey(context);
    const session = startCallSession(context, null, {
      network,
      media,
      transport,
      uuid: () => Crypto.randomUUID(),
      micOnJoin: from === "ring" || context.kind === "direct",
      // The call token lives 10 minutes (the page's session needs none).
      ...(network.kind === "native" ? { refreshEveryMs: REFRESH_MS } : {}),
      // In this call on another device already: an answered ring takes the
      // call over (no `device`: the instance transfers); from the page the
      // person chooses.
      ...(from === "ring" ? {} : { askDevice: true, alreadyInCall: askAlreadyInCall }),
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
      if (this.pictured(view) !== this.pictured(last)) setAutoPictureInPicture(this.pictured(view));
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
    startCallService(s.systemKey, view?.call?.people.filter((p) => p.id !== view.self.id).map((p) => p.name).join(", ") ?? "", kinds);
    setAutoPictureInPicture(this.pictured(view));
  }

  // A call with pictures gets a small window when the app is left; a call
  // of voices only does not (flowplan#2010).
  private pictured = (view: SessionView | null) => !!view?.video && videoAllowed(view.mode);

  // The call only: a ring that waited for its end is no longer part of it.
  async leave() {
    const left = this.endSession();
    if (this.state.phase !== "ringing") this.dispatch({ type: "leave", now: Date.now() });
    await left;
  }

  // The session ends on its own: what it still says no longer moves the
  // state, which belongs to the next call by then.
  private async endSession() {
    const session = this.session;
    this.session = null;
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

  closeFailure = () => this.dispatch({ type: "reset" });

  setMinimized(minimized: boolean) {
    this.minimized = minimized;
    this.emit();
  }

  // The button. Android: the whole app shrinks to the call. iOS: the window
  // floats over the app, so the call screen makes room for Flowplan; the
  // small window grows out of the call bar's picture (screens/Call.tsx).
  pictureInPicture() {
    if (Platform.OS === "android") return void enterPictureInPicture(9, 16);
    this.pipAsked = Date.now();
    this.setMinimized(true);
  }
  // Asked for just now: once.
  takePipRequest(): boolean {
    const asked = Date.now() - this.pipAsked < 3000;
    this.pipAsked = 0;
    return asked;
  }
  private pipAsked = 0;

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
