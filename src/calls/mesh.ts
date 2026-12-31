// The WebRTC mesh in the app (flowplan#955) – the same protocol as
// Flowplan's web app (components/calls/mesh-transport.ts), so the app and
// browsers meet in one call: one RTCPeerConnection to every other
// participant, "perfect negotiation" (both sides may offer, the larger user
// id is polite and gives way on a collision), three send-only slots per
// sender (audio, camera, screen) whose tracks are swapped with replaceTrack,
// listeners without slots. The server only relays the signalling.
//
// Pure: the peer connection and stream constructors come from the native
// glue (react-native-webrtc) or a test's fakes.
import { CAMERA_QUALITY, SCREEN_QUALITY, type CallMode } from "./types";
import type { CallTransport, IncomingSignal, LocalTracks, MeshSignal, PeerState, RemoteMedia, TransportPeer } from "./transport";

type Slot = "audio" | "camera" | "screen";
const SLOTS: readonly Slot[] = ["audio", "camera", "screen"];
type Peer = {
  id: string;
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  // Counts this side's offers: which one a retry was meant for.
  offers: number;
  ignoreOffer: boolean;
  pendingIce: RTCIceCandidateInit[];
  slots: Partial<Record<Slot, RTCRtpTransceiver>>;
  audio: MediaStream | null;
  videos: Map<string, MediaStream>;
  announced: { camStream?: string; screenStream?: string };
  state: PeerState;
  queue: Promise<void>;
};

export type MeshOptions = {
  selfId: string;
  iceServers: RTCIceServer[];
  send: (signal: MeshSignal) => void;
  connection: (config: RTCConfiguration) => RTCPeerConnection;
  stream: () => MediaStream;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (timer: unknown) => void;
};

// An offer can get lost: the server tells the others about someone who joins
// before that device's event stream stands. Without an answer the same offer
// is sent again every OFFER_RESEND_MS; after OFFER_RETRY_MS it is taken back
// and made anew (as in the web app, flowplan#1626).
export const OFFER_RESEND_MS = 2000;
export const OFFER_RETRY_MS = 8000;

// Who speaks: the sound's level from every connection's statistics, asked
// this often while there is more than one other person; a short pause
// between two words still counts as speaking.
export const LEVEL_EVERY_MS = 400;
const SPEAKS_FROM = 0.02;
const PAUSE_MS = 900;

export function meshTransport(options: MeshOptions): CallTransport {
  const later = options.setTimeout ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cancel = options.clearTimeout ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  const timers = new Set<unknown>();
  const setTimer = (fn: () => void, ms: number) => {
    const timer = later(() => {
      timers.delete(timer);
      fn();
    }, ms);
    timers.add(timer);
  };
  const peers = new Map<string, Peer>();
  const listeners = new Set<() => void>();
  const camStream = options.stream(),
    screenStream = options.stream();
  let local: LocalTracks = { audio: null, camera: null, screen: null };
  let speaker = false;
  let mode: CallMode = "full";
  let closed = false;
  const changed = () => {
    for (const listener of [...listeners]) listener();
  };

  const levels = new Map<string, { level: number; at: number }>();
  let loudest: string[] = [];
  let measuring = false;
  function measure() {
    if (measuring || closed || peers.size < 2) return;
    measuring = true;
    setTimer(() => {
      void (async () => {
        await Promise.all(
          [...peers.values()].map(async (peer) => {
            if (typeof peer.pc.getStats !== "function") return;
            const stats = await peer.pc.getStats().catch(() => null);
            let level = 0;
            stats?.forEach((report: { type?: string; kind?: string; audioLevel?: number }) => {
              if (report.type === "inbound-rtp" && report.kind === "audio" && typeof report.audioLevel === "number") level = Math.max(level, report.audioLevel);
            });
            if (level >= SPEAKS_FROM) levels.set(peer.id, { level, at: Date.now() });
          }),
        );
        measuring = false;
        if (closed) return;
        const next = [...levels]
          .filter(([id, l]) => peers.has(id) && Date.now() - l.at < PAUSE_MS)
          .sort((a, b) => b[1].level - a[1].level)
          .map(([id]) => id);
        const first = next[0] !== loudest[0];
        loudest = next;
        if (first) changed();
        measure();
      })();
    }, LEVEL_EVERY_MS);
  }

  function applyQuality(peer: Peer) {
    for (const [slot, table] of [
      ["camera", CAMERA_QUALITY],
      ["screen", SCREEN_QUALITY],
    ] as const) {
      const sender = peer.slots[slot]?.sender;
      const q = table[mode];
      if (!sender || !q || typeof sender.getParameters !== "function") continue;
      try {
        const params = sender.getParameters();
        if (!params.encodings?.length) continue;
        params.encodings[0].maxBitrate = q.maxBitrate;
        params.encodings[0].maxFramerate = q.frameRate;
        void sender.setParameters(params).catch(() => {});
      } catch {}
    }
  }
  function addSlots(peer: Peer) {
    for (const slot of SLOTS) {
      const existing = peer.slots[slot];
      if (existing) {
        if (existing.direction !== "sendonly") existing.direction = "sendonly";
        void existing.sender.replaceTrack(local[slot]).catch(() => {});
        continue;
      }
      const transceiver = peer.pc.addTransceiver(slot === "audio" ? "audio" : "video", {
        direction: "sendonly",
        streams: [slot === "screen" ? screenStream : camStream],
      });
      peer.slots[slot] = transceiver;
      void transceiver.sender.replaceTrack(local[slot]).catch(() => {});
    }
    applyQuality(peer);
  }
  function dropSlots(peer: Peer) {
    for (const slot of SLOTS) {
      const t = peer.slots[slot];
      if (!t) continue;
      void t.sender.replaceTrack(null).catch(() => {});
      if (t.direction !== "inactive") t.direction = "inactive";
    }
  }

  // Offer number `offer` until it is answered or replaced. Told apart by its
  // number: the text of `localDescription` grows with every candidate.
  function awaitAnswer(peer: Peer, offer: number, waited = 0) {
    setTimer(() => {
      const { pc } = peer;
      if (closed || peers.get(peer.id) !== peer || peer.offers !== offer || pc.signalingState !== "have-local-offer") return;
      const total = waited + OFFER_RESEND_MS;
      if (total >= OFFER_RETRY_MS) {
        void pc
          .setLocalDescription({ type: "rollback" })
          .then(() => pc.restartIce?.())
          .catch(() => {});
        return;
      }
      if (pc.localDescription) options.send({ kind: "offer", to: peer.id, sdp: pc.localDescription.sdp });
      awaitAnswer(peer, offer, total);
    }, OFFER_RESEND_MS);
  }

  function create(id: string): Peer {
    const pc = options.connection({ iceServers: options.iceServers, bundlePolicy: "max-bundle" });
    const peer: Peer = {
      id,
      pc,
      polite: options.selfId > id,
      makingOffer: false,
      offers: 0,
      ignoreOffer: false,
      pendingIce: [],
      slots: {},
      audio: null,
      videos: new Map(),
      announced: {},
      state: "new",
      queue: Promise.resolve(),
    };
    peers.set(id, peer);
    measure();
    pc.onnegotiationneeded = async () => {
      if (closed) return;
      try {
        peer.makingOffer = true;
        await pc.setLocalDescription();
        const description = pc.localDescription;
        if (description) options.send({ kind: description.type === "answer" ? "answer" : "offer", to: id, sdp: description.sdp });
        if (description?.type === "offer") awaitAnswer(peer, ++peer.offers);
      } catch {
        // A newer negotiation took over; it sends its own.
      } finally {
        peer.makingOffer = false;
      }
    };
    pc.onicecandidate = (event) => {
      const candidate = event.candidate;
      if (!closed) options.send({ kind: "ice", to: id, candidate: candidate ? candidate.toJSON() : null });
    };
    pc.ontrack = (event) => {
      const stream = event.streams[0] ?? options.stream();
      if (!event.streams[0]) stream.addTrack(event.track);
      if (event.track.kind === "audio") peer.audio = stream;
      else peer.videos.set(stream.id, stream);
      changed();
    };
    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      peer.state = state === "connected" ? "connected" : state === "failed" ? "failed" : state === "closed" ? "closed" : "connecting";
      if (state === "failed") pc.restartIce?.();
      if (state === "connected") applyQuality(peer);
      changed();
    };
    if (speaker) addSlots(peer);
    return peer;
  }
  function drop(id: string) {
    const peer = peers.get(id);
    if (!peer) return;
    peers.delete(id);
    try {
      peer.pc.close();
    } catch {}
    changed();
  }

  async function handle(peer: Peer, signal: IncomingSignal) {
    const { pc } = peer;
    if ((signal.kind === "offer" || signal.kind === "answer") && signal.sdp) {
      // A second answer (the offer was sent again, both arrived).
      if (signal.kind === "answer" && pc.signalingState !== "have-local-offer") return;
      const collision = signal.kind === "offer" && (peer.makingOffer || pc.signalingState !== "stable");
      peer.ignoreOffer = !peer.polite && collision;
      if (peer.ignoreOffer) return;
      // The polite side rolls its own offer back first (react-native-webrtc
      // does not roll back implicitly).
      if (collision && pc.signalingState === "have-local-offer") await pc.setLocalDescription({ type: "rollback" }).catch(() => {});
      await pc.setRemoteDescription({ type: signal.kind, sdp: signal.sdp });
      for (const candidate of peer.pendingIce.splice(0)) await pc.addIceCandidate(candidate).catch(() => {});
      if (signal.kind === "offer") {
        await pc.setLocalDescription();
        const description = pc.localDescription;
        if (description) options.send({ kind: "answer", to: peer.id, sdp: description.sdp });
      }
      return;
    }
    if (signal.kind === "ice") {
      if (!signal.candidate) return;
      if (!pc.remoteDescription) {
        peer.pendingIce.push(signal.candidate);
        return;
      }
      await pc.addIceCandidate(signal.candidate).catch(() => {});
      return;
    }
    if (signal.kind === "bye") drop(peer.id);
  }

  return {
    kind: "mesh",
    streamIds: { camera: camStream.id, screen: screenStream.id },
    setPeers(list: TransportPeer[], selfSpeaker: boolean) {
      if (closed) return;
      const wanted = new Map(list.filter((p) => p.id !== options.selfId).map((p) => [p.id, p]));
      for (const id of [...peers.keys()]) if (!wanted.has(id)) drop(id);
      const speakerChanged = selfSpeaker !== speaker;
      speaker = selfSpeaker;
      for (const [id, info] of wanted) {
        const known = peers.has(id);
        const peer = peers.get(id) ?? create(id);
        peer.announced = { camStream: info.camStream, screenStream: info.screenStream };
        if (speakerChanged && known) {
          if (speaker) addSlots(peer);
          else dropSlots(peer);
        }
      }
      changed();
    },
    async setLocal(tracks: LocalTracks) {
      local = tracks;
      if (!speaker) return;
      const swaps: Promise<void>[] = [];
      for (const peer of peers.values())
        for (const slot of SLOTS) {
          const sender = peer.slots[slot]?.sender;
          if (sender && sender.track !== tracks[slot]) swaps.push(sender.replaceTrack(tracks[slot]).catch(() => {}));
        }
      await Promise.all(swaps);
      for (const peer of peers.values()) applyQuality(peer);
    },
    setMode(next: CallMode) {
      mode = next;
      for (const peer of peers.values()) applyQuality(peer);
    },
    receive(from, signal) {
      if (closed || from === options.selfId) return;
      const peer = peers.get(from) ?? create(from);
      peer.queue = peer.queue.then(() => handle(peer, signal)).catch(() => {});
    },
    remote(): RemoteMedia[] {
      return [...peers.values()].map((peer) => {
        const videos = [...peer.videos.values()];
        const screen = (peer.announced.screenStream && peer.videos.get(peer.announced.screenStream)) || null;
        const camera =
          (peer.announced.camStream && peer.videos.get(peer.announced.camStream)) || videos.find((v) => v !== screen && v.id !== peer.announced.screenStream) || null;
        return { userId: peer.id, audio: peer.audio, camera, screen, state: peer.state };
      });
    },
    speaking: () => (peers.size < 2 ? [] : loudest),
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    restartIce() {
      for (const peer of peers.values()) {
        try {
          peer.pc.restartIce?.();
        } catch {}
      }
    },
    close() {
      closed = true;
      for (const timer of timers) cancel(timer);
      timers.clear();
      for (const id of [...peers.keys()]) {
        options.send({ kind: "bye", to: id });
        drop(id);
      }
      listeners.clear();
    },
  };
}
