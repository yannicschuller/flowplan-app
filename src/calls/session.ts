// One call in the app (flowplan#955): Flowplan's call API (/api/calls/*)
// through a CallNetwork, the phone's microphone, camera and screen, and a
// CallTransport (the WebRTC mesh now, LiveKit later) – the same protocol as
// the web app's session (components/calls/call-session.ts), so the app and
// browsers meet in one call.
//
// The event stream is opened again when it drops (the app went to the
// background, a changed network): the server keeps a participant 70 s
// without it (STALE_MS); `lost` / `back` tell the state machine. It ends the
// call when the instance refuses it or it stays away (RECONNECT_MS).
//
// Pure: network, media, transport and timers are handed in – tests drive it
// with fakes.
import { callMode, isReaction, parseCallView, parseJoined, videoAllowed, type CallContext, type CallMode, type CallRight, type CallView } from "./types";
import { CallHttpError, told, type CallNetwork } from "./network";
import { RECONNECT_MS } from "./machine";
import { showsVideo, SPEAKER_HOLD_MS } from "./stage";
import type { CallTransport, LocalTracks, MeshSignal, RemoteMedia, TransportFactory } from "./transport";

export type Facing = "front" | "back";
export type MediaDeps = {
  microphone: () => Promise<MediaStreamTrack>;
  camera: (facing: Facing, mode: CallMode) => Promise<MediaStreamTrack>;
  // Android: MediaProjection (with its foreground service); iOS: the
  // broadcast extension when the build has one – else it rejects.
  screen: (mode: CallMode) => Promise<MediaStreamTrack>;
  // The front or back camera of a running camera track (no new track).
  switchCamera?: (track: MediaStreamTrack) => Promise<void>;
};

export type ChatLine = { id: string; from: string; name: string; text: string; at: number; mine: boolean };
export type ReactionShown = { id: string; from: string; name: string; emoji: string; at: number };
export type SessionStatus = "joining" | "joined" | "ended";
export type SessionEnd = "left" | "remote" | "replaced" | "revoked" | "failed";
export type SessionView = {
  status: SessionStatus;
  error: string | null;
  context: CallContext;
  self: { id: string; name: string };
  right: CallRight;
  speaker: boolean;
  call: CallView | null;
  mode: CallMode;
  mic: boolean;
  cam: boolean;
  screen: boolean;
  facing: Facing;
  hand: boolean;
  preview: MediaStreamTrack | null;
  remote: RemoteMedia[];
  // Who of the others spoke last (SPEAKER_HOLD_MS in stage.ts), and whether
  // anyone's camera or screen has been on in this call.
  speaking: string | null;
  video: boolean;
  chat: ChatLine[];
  unread: number;
  reactions: ReactionShown[];
  turn: boolean;
  // The event stream is down right now (reconnecting).
  offline: boolean;
};

export type SessionDeps = {
  network: CallNetwork;
  media: MediaDeps;
  transport: TransportFactory;
  uuid: () => string;
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (t: unknown) => void;
  // The state machine: joined, the stream lost and back, and the end.
  onJoined?: (callId: string) => void;
  onLost?: () => void;
  onBack?: () => void;
  onEnd?: (reason: SessionEnd, error: string | null) => void;
  // Starts with the microphone on (an answered ring, a direct call).
  micOnJoin?: boolean;
  // Who is signed in, when neither the caller nor the join's answer says
  // (an instance before flowplan#955's server part: GET /api/bootstrap).
  whoAmI?: () => Promise<{ id: string; name: string } | null>;
  // The call token is refreshed this often while in the call (native
  // network, flowplan#955: it lives 10 minutes); the answer goes to
  // onRefreshed. Unset: never (the page's session needs none).
  refreshEveryMs?: number;
  onRefreshed?: (answer: unknown) => void;
  // Join with `device: "ask"`: the instance answers 409 when the person is
  // in this call on another device already. Unset: no field – the instance
  // moves the call here (its old behaviour; an answered ring).
  askDevice?: boolean;
  // The person is in this call on another device already (409
  // `already_in_call`, or `too_many_devices` after an "add" – with what the
  // instance offers: "add", "transfer"): the `device` to join again with,
  // or null to give up.
  alreadyInCall?: (options: JoinDevice[], code: ElsewhereCode) => Promise<JoinDevice | null>;
};

export type JoinDevice = "add" | "transfer";
export type ElsewhereCode = "already_in_call" | "too_many_devices";

// A 409 that says the person is in the call elsewhere (or on too many
// devices already): its code and options.
export function alreadyInCallOptions(error: unknown): { code: ElsewhereCode; options: JoinDevice[] } | null {
  const e = error as { status?: unknown; body?: unknown } | null;
  const body = e?.body as { code?: unknown; options?: unknown } | null;
  if (e?.status !== 409 || !body || (body.code !== "already_in_call" && body.code !== "too_many_devices")) return null;
  const options = Array.isArray(body.options) ? body.options.filter((o): o is JoinDevice => o === "add" || o === "transfer") : [];
  return { code: body.code, options: [...new Set(options)] };
}

// A call that is being joined, before anything is known of it.
export const joiningView = (context: CallContext, self: { id: string; name: string } = { id: "", name: "" }): SessionView => ({
  status: "joining",
  error: null,
  context,
  self,
  right: "listen",
  speaker: false,
  call: null,
  mode: "full",
  mic: false,
  cam: false,
  screen: false,
  facing: "front",
  hand: false,
  preview: null,
  remote: [],
  speaking: null,
  video: false,
  chat: [],
  unread: 0,
  reactions: [],
  turn: false,
  offline: false,
});

const REACTION_MS = 4000;
const CHAT_KEEP = 200;
// The stream again after 1, 2, 4 … s, at most every 15 s.
export const streamRetryMs = (failures: number) => Math.min(15_000, 1000 * 2 ** Math.max(0, failures - 1));

export type CallSession = {
  snapshot: () => SessionView;
  subscribe: (listener: () => void) => () => void;
  leave: () => Promise<void>;
  setMic: (on: boolean) => Promise<void>;
  setCam: (on: boolean) => Promise<void>;
  switchCamera: () => Promise<void>;
  setScreen: (on: boolean) => Promise<void>;
  setHand: (up: boolean) => Promise<void>;
  react: (emoji: string) => Promise<void>;
  say: (text: string) => Promise<void>;
  allow: (userId: string, allow: boolean) => Promise<void>;
  ring: (userIds: string[]) => Promise<number>;
  readChat: () => void;
  // The app came back to the front, or the phone is on another network
  // (`moved`: the open stream is dead): the stream again at once, if it is
  // down, and new paths for the connections.
  wake: (moved?: boolean) => void;
};

export function startCallSession(context: CallContext, given: { id: string; name: string } | null, deps: SessionDeps): CallSession {
  const now = deps.now ?? Date.now;
  const later = deps.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cancel = deps.clearTimeout ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>));
  const client = deps.uuid();
  const listeners = new Set<() => void>();
  let self = given ?? { id: "", name: "" };
  let view = joiningView(context, self);
  let transport: CallTransport | null = null;
  let callId: string | null = null;
  let tracks: LocalTracks = { audio: null, camera: null, screen: null };
  let ended = false;
  let closeStream: (() => void) | null = null;
  // The join waits for the first stream that listens.
  let onListening: (() => void) | null = null;
  let streamOpened = false;
  let streamFailures = 0;
  let lostAt = 0;
  // A state came over the stream (newer than the join's answer).
  let stateSeen = false;
  let retryTimer: unknown = null;
  const timers = new Set<unknown>();
  const setTimer = (fn: () => void, ms: number) => {
    const t = later(() => {
      timers.delete(t);
      fn();
    }, ms);
    timers.add(t);
    return t;
  };

  const set = (change: Partial<SessionView>) => {
    view = { ...view, ...change };
    if (!view.video && showsVideo(view.call, view, view.mode)) view.video = true;
    for (const listener of [...listeners]) listener();
  };

  // Outgoing messages one after another: an offer before its candidates.
  let queue: Promise<unknown> = Promise.resolve();
  const post = <T>(path: string, body: Record<string, unknown>) => {
    const nextCall = queue.then(() => deps.network.post(`/api/calls/${path}`, { call: callId, client, ...body }) as Promise<T>);
    queue = nextCall.catch(() => {});
    return nextCall;
  };
  const send = (signal: MeshSignal) => {
    if (ended || !callId) return;
    void post("signal", signal as unknown as Record<string, unknown>).catch(() => {});
  };

  const mediaState = () => ({
    mic: !!tracks.audio,
    cam: !!tracks.camera,
    screen: !!tracks.screen,
    ...(transport ? { camStream: transport.streamIds.camera, screenStream: transport.streamIds.screen } : {}),
  });
  const publish = async () => {
    set({ mic: !!tracks.audio, cam: !!tracks.camera, screen: !!tracks.screen, preview: tracks.camera });
    await transport?.setLocal(tracks);
    if (callId && !ended) await post("media", { media: mediaState() });
  };
  const stopAll = () => {
    for (const track of [tracks.audio, tracks.camera, tracks.screen]) {
      try {
        track?.stop();
      } catch {}
    }
    tracks = { audio: null, camera: null, screen: null };
  };
  // The system's question may outlast the call, or the right to speak: what
  // it opens then goes off again.
  const opened = async (asked: Promise<MediaStreamTrack>, picture = false) => {
    const track = await asked;
    if (!ended && view.speaker && (!picture || videoAllowed(view.mode))) return track;
    track.stop();
    return null;
  };

  // The picture follows whoever speaks, once they did for a moment.
  let louder: string | null = null;
  let speakerTimer: unknown = null;
  function followSpeaker(id: string | null) {
    if (id === louder) return;
    louder = id;
    if (speakerTimer) {
      cancel(speakerTimer);
      timers.delete(speakerTimer);
    }
    speakerTimer = id && id !== view.speaking ? setTimer(() => set({ speaking: id }), SPEAKER_HOLD_MS) : null;
  }

  // The others no longer see this device in the call (else for up to 70 s).
  const sayLeft = (id: string) => deps.network.post("/api/calls/leave", { call: id, client }).catch(() => {});

  function finish(reason: SessionEnd, error: string | null = null) {
    if (ended) return;
    ended = true;
    closeStream?.();
    closeStream = null;
    if (retryTimer) cancel(retryTimer);
    transport?.close();
    stopAll();
    for (const t of timers) cancel(t);
    timers.clear();
    set({ status: "ended", error, remote: [], preview: null, mic: false, cam: false, screen: false });
    deps.onEnd?.(reason, error);
  }

  async function applyState(raw: unknown) {
    const call = parseCallView(raw);
    if (!call) return;
    const me = call.people.find((p) => p.id === self.id);
    const speaker = !!me?.speaker;
    const mode = callMode(call.people.length);
    const lost = view.speaker && !speaker;
    const modeChanged = mode !== view.mode;
    set({ call, speaker, mode, hand: !!me?.hand });
    transport?.setPeers(
      call.people.map((p) => ({ id: p.id, speaker: p.speaker, camStream: p.media.camStream, screenStream: p.media.screenStream })),
      speaker,
    );
    if (modeChanged) transport?.setMode(mode);
    if (lost) {
      stopAll();
      await publish().catch(() => {});
    } else if (!videoAllowed(mode) && (tracks.camera || tracks.screen)) {
      tracks.camera?.stop();
      tracks.screen?.stop();
      tracks = { ...tracks, camera: null, screen: null };
      await publish().catch(() => {});
    }
  }

  function onEvent(data: Record<string, unknown>) {
    switch (data.type) {
      case "state":
        stateSeen = true;
        void applyState(data.call);
        return;
      case "signal": {
        const from = String(data.from);
        const kind = String(data.kind);
        if (kind === "offer" || kind === "answer" || kind === "ice" || kind === "bye") {
          transport?.receive(from, data as { kind: string; sdp?: string; candidate?: RTCIceCandidateInit | null });
          return;
        }
        const name = String(data.name || "").slice(0, 200);
        if (kind === "chat") {
          const line: ChatLine = { id: deps.uuid(), from, name, text: String(data.text || "").slice(0, 2000), at: Number(data.at) || now(), mine: false };
          set({ chat: [...view.chat, line].slice(-CHAT_KEEP), unread: view.unread + 1 });
        } else if (kind === "reaction" && isReaction(data.emoji)) {
          const shown: ReactionShown = { id: deps.uuid(), from, name, emoji: data.emoji, at: now() };
          set({ reactions: [...view.reactions, shown].slice(-20) });
          setTimer(() => set({ reactions: view.reactions.filter((r) => r.id !== shown.id) }), REACTION_MS);
        }
        return;
      }
      case "replaced":
        finish("replaced");
        return;
      case "ended":
        finish("remote");
        return;
      case "revoked":
        finish("revoked");
        return;
    }
  }

  // The call's event stream; opened again when it drops while in the call.
  function openStream() {
    if (ended || !callId) return;
    closeStream?.();
    const again = streamOpened;
    streamOpened = true;
    const path = `/api/calls/stream?call=${encodeURIComponent(callId)}&client=${encodeURIComponent(client)}`;
    closeStream = deps.network.stream(path, {
      message: (data) => {
        if (data.type === "ready") {
          streamFailures = 0;
          if (view.offline) {
            set({ offline: false });
            deps.onBack?.();
          }
          if (again) {
            // Missed signalling meanwhile: new paths, a fresh negotiation. And
            // who came, left or muted: told one's own state, the instance
            // sends everybody the call's.
            transport?.restartIce();
            void post("media", { media: mediaState() }).catch(() => {});
          }
          onListening?.();
          onListening = null;
          return;
        }
        onEvent(data);
      },
      closed: (_reason, status) => {
        closeStream = null;
        if (ended) return;
        // Refused: this device is no longer in the call – away too long (409),
        // or the call is over and its token with it. Not joined again: with
        // the others gone, that would start a call of its own.
        if (status === 409) return finish("failed", "callLost");
        if (status === 401 || status === 403 || status === 410) return finish("remote");
        streamFailures++;
        if (!view.offline) {
          lostAt = now();
          set({ offline: true });
          deps.onLost?.();
        } else if (now() - lostAt >= RECONNECT_MS) {
          if (callId) void sayLeft(callId);
          return finish("failed", "callLost");
        }
        retryTimer = setTimer(() => {
          retryTimer = null;
          openStream();
        }, streamRetryMs(streamFailures));
      },
    });
  }

  // The token's next refresh, while in the call.
  function scheduleRefresh() {
    const every = deps.refreshEveryMs;
    if (!every || ended) return;
    setTimer(() => {
      if (ended || !callId) return;
      void post("refresh", {}).then(
        (answer) => deps.onRefreshed?.(answer),
        () => {},
      );
      scheduleRefresh();
    }, every);
  }

  async function joinAnswer() {
    const body = { kind: context.kind, id: context.id, client };
    let device: string | undefined = deps.askDevice ? "ask" : undefined;
    let unanswered = 0;
    // At most: ask, then "add" (too many devices), then "transfer".
    for (let attempt = 0; ; attempt++) {
      try {
        return await deps.network.post("/api/calls/join", device ? { ...body, device } : body);
      } catch (e) {
        // No answer at all (the network changed under it): once more. The
        // instance knows the client, should the first have reached it.
        if (!(e instanceof CallHttpError && e.status > 0) && !unanswered++ && !ended) {
          attempt--;
          continue;
        }
        const elsewhere = alreadyInCallOptions(e);
        if (!elsewhere || !deps.alreadyInCall || attempt >= 2) throw e;
        const choice = await deps.alreadyInCall(elsewhere.options, elsewhere.code);
        // Given up: nothing failed.
        if (!choice || !elsewhere.options.includes(choice)) return finish("left");
        device = choice;
      }
    }
  }

  async function join() {
    try {
      const rawJoined = await joinAnswer();
      const joined = parseJoined(rawJoined);
      // Hung up while the instance answered: for it, this device joined.
      if (ended) return void (joined && (await sayLeft(joined.call.id)));
      if (!joined) throw new Error("answer");
      callId = joined.call.id;
      // Who this is: the join's answer, else what the caller knew, else asked.
      if (joined.me.id) self = { id: joined.me.id, name: joined.me.name ?? self.name };
      else if (!self.id) self = (await deps.whoAmI?.().catch(() => null)) ?? self;
      if (!self.id) throw new Error("whoAmI");
      set({ self });
      const made = await deps.transport({
        selfId: self.id,
        iceServers: joined.ice.iceServers as RTCIceServer[],
        send,
        joined: rawJoined as Record<string, unknown>,
        request: (path, body) => post(path, body),
      });
      if (ended) {
        made.close();
        return;
      }
      transport = made;
      const reported = new Set<string>();
      transport.onChange(() => {
        const remote = transport?.remote() ?? [];
        for (const r of remote)
          if (r.state === "failed" && !reported.has(r.userId)) {
            reported.add(r.userId);
            void post("failed", { peer: r.userId }).catch(() => {});
          }
        set({ remote });
        followSpeaker(transport?.speaking?.()[0] ?? null);
      });
      set({ status: "joined", right: joined.right, speaker: joined.me.speaker, turn: joined.ice.turn });
      deps.onJoined?.(joined.call.id);
      scheduleRefresh();
      // The stream first, then the connections (an offer must find it listening).
      await new Promise<void>((resolve) => {
        const timer = setTimer(resolve, 10_000);
        onListening = () => {
          cancel(timer);
          timers.delete(timer);
          resolve();
        };
        openStream();
      });
      if (ended) return;
      if (!stateSeen) await applyState(joined.call);
      if (deps.micOnJoin && view.speaker && !tracks.audio) {
        // Refused, or in use elsewhere: in the call all the same, muted.
        const track = await opened(deps.media.microphone()).catch((e) => {
          set({ error: told(e) });
          return null;
        });
        if (!track) return;
        tracks.audio = track;
        await publish().catch((e) => set({ error: told(e) }));
      }
    } catch (e) {
      if (callId && !ended) void sayLeft(callId);
      finish("failed", told(e));
    }
  }
  void join();

  const guarded =
    <A extends unknown[]>(fn: (...args: A) => Promise<void>) =>
    async (...args: A) => {
      if (ended) return;
      if (view.error) set({ error: null });
      try {
        await fn(...args);
      } catch (e) {
        set({ error: told(e) });
      }
    };

  return {
    snapshot: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async leave() {
      const id = callId;
      finish("left");
      if (id) await sayLeft(id);
    },
    setMic: guarded(async (on: boolean) => {
      if (on === !!tracks.audio || (on && !view.speaker)) return;
      if (on) {
        const track = await opened(deps.media.microphone());
        if (!track) return;
        tracks.audio = track;
      } else {
        tracks.audio?.stop();
        tracks.audio = null;
      }
      await publish();
    }),
    setCam: guarded(async (on: boolean) => {
      if (on === !!tracks.camera || (on && (!view.speaker || !videoAllowed(view.mode)))) return;
      if (on) {
        const track = await opened(deps.media.camera(view.facing, view.mode), true);
        if (!track) return;
        tracks.camera = track;
      } else {
        tracks.camera?.stop();
        tracks.camera = null;
      }
      await publish();
    }),
    switchCamera: guarded(async () => {
      const facing: Facing = view.facing === "front" ? "back" : "front";
      set({ facing });
      if (!tracks.camera) return;
      if (deps.media.switchCamera) await deps.media.switchCamera(tracks.camera);
      else {
        const next = await opened(deps.media.camera(facing, view.mode), true);
        if (!next) return;
        tracks.camera?.stop();
        tracks.camera = next;
        await publish();
      }
    }),
    setScreen: guarded(async (on: boolean) => {
      if (on === !!tracks.screen || (on && (!view.speaker || !videoAllowed(view.mode)))) return;
      if (on) {
        const track = await opened(deps.media.screen(view.mode), true);
        if (!track) return;
        // Ended from the system (the notification's stop, the broadcast's).
        track.addEventListener?.("ended", () => {
          if (tracks.screen !== track) return;
          tracks.screen = null;
          void publish().catch(() => {});
        });
        tracks.screen = track;
      } else {
        tracks.screen?.stop();
        tracks.screen = null;
      }
      await publish();
    }),
    setHand: guarded(async (up: boolean) => {
      await post("hand", { up });
    }),
    async react(emoji) {
      if (ended || !isReaction(emoji)) return;
      const shown: ReactionShown = { id: deps.uuid(), from: self.id, name: self.name, emoji, at: now() };
      set({ reactions: [...view.reactions, shown].slice(-20) });
      setTimer(() => set({ reactions: view.reactions.filter((r) => r.id !== shown.id) }), REACTION_MS);
      await post("signal", { kind: "reaction", emoji }).catch(() => {});
    },
    async say(text) {
      const line = text.trim().slice(0, 2000);
      if (ended || !line) return;
      await post("signal", { kind: "chat", text: line });
      set({ chat: [...view.chat, { id: deps.uuid(), from: self.id, name: self.name, text: line, at: now(), mine: true }].slice(-CHAT_KEEP) });
    },
    allow: guarded(async (userId: string, allow: boolean) => {
      await post("speak", { user: userId, allow });
    }),
    async ring(userIds) {
      try {
        return Number(((await post<{ rung?: unknown }>("ring", { users: userIds.slice(0, 20) })) ?? {}).rung) || 0;
      } catch {
        return 0;
      }
    },
    readChat: () => set({ unread: 0 }),
    wake(moved = false) {
      // Before the first stream there is nothing to open anew: the join does.
      if (ended || !streamOpened) return;
      if (closeStream && !moved) return transport?.restartIce();
      if (retryTimer) {
        cancel(retryTimer);
        timers.delete(retryTimer);
        retryTimer = null;
      }
      // New paths once it listens: their answers come over it.
      openStream();
    },
  };
}
