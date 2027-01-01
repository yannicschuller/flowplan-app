// The call screen of the app (flowplan#955): the ring (Android – iOS rings
// with CallKit's own screen), the call itself – the others' cameras and
// shared screens, one's own preview, who speaks, raised hands and
// reactions – and its controls: microphone, camera, switching the camera,
// where the sound goes (earpiece, loudspeaker, headset, Bluetooth), raising
// the hand, reactions, sharing the screen (Android), picture in picture and
// leaving. "Back to Flowplan" leaves the call running and shows a bar over
// the window to come back.
import { forwardRef, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { findNodeHandle, Linking, Modal, NativeModules, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Line, Path, Rect } from "react-native-svg";
import { t } from "../i18n";
import { broadcastAvailable, calls, inPictureInPicture, screenShareSupported, setBroadcastPicker, startPip, streamUrl, useCalls, type CallSnapshot } from "../native/calls";
import { stageOf } from "../calls/stage";
import { REACTIONS, videoAllowed, type Participant } from "../calls/types";
import type { AudioOutput } from "../calls/audio";
import type { RemoteMedia } from "../calls/transport";
import type { SessionView } from "../calls/session";
import { showsCallScreen } from "../calls/machine";
import { modalAnimation } from "../motion";
import { useMotion } from "../native/motion";
import { announce, useAnnounced } from "../ui";

/* eslint-disable @typescript-eslint/no-require-imports */
type Views = { RTCView: React.ComponentType<Record<string, unknown>>; RTCPIPView?: React.ComponentType<Record<string, unknown>> };
let views: Views | null | undefined;
const rtcViews = (): Views | null => {
  if (views !== undefined) return views;
  try {
    const w = require("@livekit/react-native-webrtc");
    views = { RTCView: w.RTCView, RTCPIPView: w.RTCPIPView };
  } catch {
    views = null;
  }
  return views;
};

// iOS: the system's broadcast picker for screen sharing (the broadcast
// extension, plugins/with-broadcast.js), shown when the person shares the
// screen (src/native/calls.ts media.screen). Invisible itself.
function BroadcastPicker() {
  const ref = useRef<unknown>(null);
  const Picker = useMemo(() => {
    try {
      return (require("@livekit/react-native-webrtc") as { ScreenCapturePickerView?: React.ComponentType<Record<string, unknown>> }).ScreenCapturePickerView ?? null;
    } catch {
      return null;
    }
  }, []);
  useEffect(() => {
    if (!Picker) return;
    setBroadcastPicker(async () => {
      const tag = findNodeHandle(ref.current as never);
      const manager = NativeModules.ScreenCapturePickerViewManager as { show?: (tag: number | null) => Promise<void> } | undefined;
      await manager?.show?.(tag ?? null);
    });
    return () => setBroadcastPicker(null);
  }, [Picker]);
  return Picker ? <Picker ref={ref} style={{ width: 1, height: 1, opacity: 0, position: "absolute" }} /> : null;
}

const DARK = { bg: "#0f0e13", tile: "#1f1e25", text: "#f2f1f6", muted: "#a19dab", red: "#e5484d", green: "#30a46c", button: "#2b2a33", active: "#ecebf1" };

type IconName = "mic" | "micOff" | "cam" | "camOff" | "flip" | "speaker" | "hand" | "screen" | "phone" | "down" | "pip" | "more";
function Icon({ name, color, size = 24 }: { name: IconName; color: string; size?: number }) {
  const s = { stroke: color, strokeWidth: 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, fill: "none" };
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {name === "mic" || name === "micOff" ? (
        <>
          <Rect x={9} y={3} width={6} height={11} rx={3} {...s} />
          <Path d="M5 11a7 7 0 0 0 14 0M12 18v3" {...s} />
          {name === "micOff" ? <Line x1={4} y1={4} x2={20} y2={20} {...s} /> : null}
        </>
      ) : name === "cam" || name === "camOff" ? (
        <>
          <Rect x={3} y={7} width={13} height={10} rx={2} {...s} />
          <Path d="M16 11l5-3v8l-5-3" {...s} />
          {name === "camOff" ? <Line x1={3} y1={4} x2={21} y2={20} {...s} /> : null}
        </>
      ) : name === "flip" ? (
        <Path d="M4 9a8 8 0 0 1 14-3l2 2M20 15a8 8 0 0 1-14 3l-2-2M20 4v4h-4M4 20v-4h4" {...s} />
      ) : name === "speaker" ? (
        <Path d="M4 10v4h4l5 4V6L8 10H4zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" {...s} />
      ) : name === "hand" ? (
        <Path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V6.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-.5A6.5 6.5 0 0 1 4 16l-1-3a1.5 1.5 0 0 1 2.6-1.3L8 14" {...s} />
      ) : name === "screen" ? (
        <>
          <Rect x={3} y={4} width={18} height={12} rx={2} {...s} />
          <Path d="M8 20h8M12 16v4" {...s} />
        </>
      ) : name === "phone" ? (
        <Path d="M3 14c5-5 13-5 18 0l-2 3-4-1v-3a10 10 0 0 0-6 0v3l-4 1-2-3z" {...s} fill={color} />
      ) : name === "down" ? (
        <Path d="M6 9l6 6 6-6" {...s} />
      ) : name === "pip" ? (
        <>
          <Rect x={3} y={5} width={18} height={14} rx={2} {...s} />
          <Rect x={12} y={12} width={7} height={5} rx={1} {...s} fill={color} />
        </>
      ) : (
        <>
          <Circle cx={6} cy={12} r={1.5} fill={color} />
          <Circle cx={12} cy={12} r={1.5} fill={color} />
          <Circle cx={18} cy={12} r={1.5} fill={color} />
        </>
      )}
    </Svg>
  );
}

// The label names what a tap does; `expanded`: whether the list it opens is there.
function RoundButton({ icon, label, onPress, on = true, danger = false, disabled = false, expanded }: { icon: IconName; label: string; onPress: () => void; on?: boolean; danger?: boolean; disabled?: boolean; expanded?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, expanded }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [local.round, { backgroundColor: danger ? DARK.red : on ? DARK.button : DARK.active, opacity: disabled ? 0.4 : pressed ? 0.7 : 1 }]}
    >
      <Icon name={icon} color={danger ? "#fff" : on ? DARK.text : DARK.bg} />
    </Pressable>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "?";

// The picture of the call that goes into the small window (flowplan#2010).
// iOS: the window belongs to this one view – it stays when the person or
// the picture changes, and shows name and initials without a picture (its
// child; laid out from the top left, the window's size is the system's).
const PIP = { enabled: true, startAutomatically: true, stopAutomatically: true, preferredSize: { width: 720, height: 1280 } };
const PipPicture = forwardRef<unknown, { person: Participant; url: string | null; fit: "contain" | "cover" }>(function PipPicture({ person, url, fit }, ref) {
  const RTCPIPView = rtcViews()?.RTCPIPView;
  if (!RTCPIPView) return null;
  return (
    <RTCPIPView
      ref={ref}
      streamURL={url ?? undefined}
      style={StyleSheet.absoluteFill}
      objectFit={fit}
      iosPIP={{
        ...PIP,
        fallbackView: (
          <View style={local.pipFallback}>
            <View style={[local.avatar, local.pipAvatar]}>
              <Text style={local.pipInitials}>{initials(person.name)}</Text>
            </View>
            <Text numberOfLines={2} style={local.pipName}>
              {person.name}
            </Text>
          </View>
        ),
      }}
    />
  );
});

function Tile({ person, media, big, mirror, self, pip }: { person: Participant; media: MediaStream | MediaStreamTrack | null; big?: boolean; mirror?: boolean; self?: boolean; pip?: boolean }) {
  const v = rtcViews();
  const url = streamUrl(media);
  const View_ = v?.RTCView;
  // A call with pictures: iOS keeps the view for the small window.
  const forPip = !!pip && Platform.OS === "ios" && !!v?.RTCPIPView;
  const name = self ? t("callYou") : person.name;
  return (
    <View accessible accessibilityLabel={[name, person.media.mic ? "" : t("callMuted"), person.hand ? t("callHandRaised") : ""].filter(Boolean).join(", ")} style={[local.tile, big ? local.tileBig : null]}>
      {forPip ? <PipPicture person={person} url={url} fit={big ? "contain" : "cover"} /> : null}
      {url && forPip ? null : url && View_ ? (
        <View_
          streamURL={url}
          style={StyleSheet.absoluteFill}
          objectFit={big ? "contain" : "cover"}
          mirror={mirror}
        />
      ) : (
        <View style={local.avatar}>
          <Text style={local.avatarText}>{initials(person.name)}</Text>
        </View>
      )}
      <View style={local.nameRow}>
        {person.hand ? <Text style={local.badge}>✋</Text> : null}
        {!person.media.mic ? <Icon name="micOff" color={DARK.muted} size={14} /> : null}
        <Text numberOfLines={1} style={local.name}>
          {name}
        </Text>
      </View>
    </View>
  );
}

const outputLabel = (o: AudioOutput) => t(o === "speaker" ? "callSpeaker" : o === "earpiece" ? "callEarpiece" : o === "headset" ? "callHeadset" : "callBluetooth");

// What went wrong (calls/network.ts told): a code, else the instance's own
// words. Said to a screen reader when it appears.
function errorText(error: string) {
  if (error === "signedOut") return t("callFailedSignedOut");
  if (error === "callLost") return t("callFailedLost");
  if (error === "screenUnsupported") return t("callScreenUnsupported");
  return error === "micDenied" || error === "cameraDenied" || error === "callError" ? t(error) : error;
}
function TextButton({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={local.textButton}>
      <Text style={local.sheetText}>{title}</Text>
    </Pressable>
  );
}

function Failure({ error }: { error: string | null }) {
  const whole = error === "signedOut" || error === "callLost";
  const title = whole ? errorText(error) : t("callFailed");
  const why = error && !whole && error !== "callError" ? errorText(error) : "";
  useAnnounced([title, why].filter(Boolean).join(" "));
  return (
    <View style={{ flex: 1, backgroundColor: DARK.bg, justifyContent: "center", padding: 32, gap: 16 }}>
      <Text style={[local.title, { textAlign: "center" }]} accessibilityRole="header">
        {title}
      </Text>
      {why ? <Text style={[local.status, { textAlign: "center" }]}>{why}</Text> : null}
      <TextButton title={t("close")} onPress={calls.closeFailure} />
    </View>
  );
}

// Someone raises a hand: said once, not again when one comes back to the call.
function useRaisedHands(people: Participant[]) {
  const raised = people.filter((person) => person.hand);
  const known = useRef(raised.map((person) => person.id));
  useEffect(() => {
    const anew = raised.filter((person) => !known.current.includes(person.id));
    known.current = raised.map((person) => person.id);
    for (const person of anew) announce(`${person.name}, ${t("callHandRaised")}`);
  }, [raised.map((person) => person.id).join()]);
}

function InCall({ snap, view }: { snap: CallSnapshot; view: SessionView }) {
  const insets = useSafeAreaInsets();
  const [more, setMore] = useState(false);
  const [routes, setRoutes] = useState(false);
  const session = calls.currentSession();
  const people = view.call?.people ?? [];
  const others = people.filter((p) => p.id !== view.self.id);
  const me = people.find((p) => p.id === view.self.id);
  const remoteOf = (id: string): RemoteMedia | undefined => view.remote.find((r) => r.userId === id);
  const state = snap.state;
  const status =
    view.status === "joining" || state.phase === "joining"
      ? t("callConnecting")
      : state.phase === "reconnecting" || view.offline
        ? t("callReconnecting")
        : others.length
          ? t("callPeople", { count: String(people.length) })
          : t("callAlone");
  const title = others.map((p) => p.name).join(", ") || t("callTitle");
  const video = videoAllowed(view.mode);
  const main = stageOf(view.call, view.self.id, view.remote, view.speaking);
  const sharing = !!main?.screen;
  const error = view.error ? errorText(view.error) : null;
  useAnnounced(status);
  useAnnounced(error);
  useRaisedHands(others);

  return (
    <View style={{ flex: 1, backgroundColor: DARK.bg, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 12, paddingLeft: insets.left, paddingRight: insets.right }}>
      <View style={local.header}>
        <Pressable accessibilityRole="button" accessibilityLabel={t("callMinimize")} onPress={() => calls.setMinimized(true)} style={local.headerButton}>
          <Icon name="down" color={DARK.text} />
        </Pressable>
        <View style={{ flex: 1, alignItems: "center" }}>
          <Text numberOfLines={1} style={local.title}>
            {title}
          </Text>
          <Text style={local.status}>{status}</Text>
        </View>
        {Platform.OS === "android" || (view.video && video && main) ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t("callPip")} onPress={() => calls.pictureInPicture()} style={local.headerButton}>
            <Icon name="pip" color={DARK.text} />
          </Pressable>
        ) : (
          <View style={local.headerButton} />
        )}
      </View>
      {!view.speaker && view.status === "joined" ? <Text style={local.banner}>{t("callListening")}</Text> : null}
      {view.mode === "audio" ? <Text style={local.banner}>{t("callAudioOnly")}</Text> : null}
      {error ? <Text style={[local.banner, { color: "#ffb3b3" }]}>{error}</Text> : null}
      {view.error === "micDenied" || view.error === "cameraDenied" ? <TextButton title={t("systemSettings")} onPress={() => void Linking.openSettings()} /> : null}
      <View style={{ flex: 1, padding: 8 }}>
        {main ? <Tile person={main.person} media={main.media} big pip={view.video && video} /> : null}
        {others.length > 1 || sharing ? (
          <ScrollView horizontal style={{ flexGrow: 0, marginTop: 8 }} contentContainerStyle={{ gap: 8 }}>
            {others
              .filter((p) => !main || p !== main.person || sharing)
              .map((p) => (
                <View key={p.id} style={local.thumb}>
                  <Tile person={p} media={remoteOf(p.id)?.camera ?? null} />
                </View>
              ))}
          </ScrollView>
        ) : null}
        {view.preview && me ? (
          <View style={[local.self, { bottom: 16 }]}>
            <Tile person={me} media={view.preview} mirror={view.facing === "front"} self />
          </View>
        ) : null}
        <View pointerEvents="none" style={local.reactions}>
          {view.reactions.map((r) => (
            <Text key={r.id} style={local.reaction} accessibilityLabel={`${r.name} ${r.emoji}`}>
              {r.emoji}
            </Text>
          ))}
        </View>
      </View>
      {more ? (
        <View style={local.sheet}>
          <View style={local.reactionRow}>
            {REACTIONS.map((emoji) => (
              <Pressable key={emoji} accessibilityRole="button" accessibilityLabel={emoji} onPress={() => void session?.react(emoji)} style={local.reactionButton}>
                <Text style={{ fontSize: 26 }}>{emoji}</Text>
              </Pressable>
            ))}
          </View>
          <Pressable accessibilityRole="button" onPress={() => void session?.setHand(!view.hand)} style={local.sheetRow}>
            <Icon name="hand" color={DARK.text} />
            <Text style={local.sheetText}>{view.hand ? t("callLowerHand") : t("callRaiseHand")}</Text>
          </Pressable>
          {screenShareSupported() && view.speaker && video ? (
            <Pressable accessibilityRole="button" onPress={() => void session?.setScreen(!view.screen)} style={local.sheetRow}>
              <Icon name="screen" color={DARK.text} />
              <Text style={local.sheetText}>{view.screen ? t("callStopShare") : t("callShareScreen")}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {routes ? (
        <View style={local.sheet}>
          {snap.outputs.map((o) => (
            <Pressable
              key={o}
              accessibilityRole="button"
              accessibilityState={{ selected: snap.output === o }}
              onPress={() => {
                void calls.setOutput(o);
                setRoutes(false);
              }}
              style={local.sheetRow}
            >
              <Text style={[local.sheetText, snap.output === o ? { fontWeight: "700" } : null]}>{outputLabel(o)}</Text>
            </Pressable>
          ))}
          {Platform.OS === "ios" ? (
            <Pressable accessibilityRole="button" onPress={() => calls.showRoutePicker()} style={local.sheetRow}>
              <Text style={local.sheetText}>{t("callBluetooth")} …</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <View style={local.controls}>
        <RoundButton icon={view.mic ? "mic" : "micOff"} label={view.mic ? t("callMute") : t("callUnmute")} on={view.mic} disabled={!view.speaker} onPress={() => void session?.setMic(!view.mic)} />
        <RoundButton icon={view.cam ? "cam" : "camOff"} label={view.cam ? t("callCameraOff") : t("callCameraOn")} on={view.cam} disabled={!view.speaker || !video} onPress={() => void session?.setCam(!view.cam)} />
        {view.cam ? <RoundButton icon="flip" label={t("callFlip")} onPress={() => void session?.switchCamera()} /> : null}
        <RoundButton
          icon="speaker"
          label={`${t("callAudioRoute")}: ${snap.output ? outputLabel(snap.output) : ""}`}
          on={snap.output !== "speaker"}
          expanded={routes}
          onPress={() => {
            setMore(false);
            void calls.refreshOutputs();
            setRoutes(!routes);
          }}
        />
        <RoundButton
          icon="more"
          label={t("callMore")}
          expanded={more}
          onPress={() => {
            setRoutes(false);
            setMore(!more);
          }}
        />
        <RoundButton icon="phone" label={t("callHangUp")} danger onPress={() => void calls.leave()} />
      </View>
    </View>
  );
}

// Android: the ring in the app's own window (iOS: CallKit's screen).
function Ringing({ snap }: { snap: CallSnapshot }) {
  const insets = useSafeAreaInsets();
  if (snap.state.phase !== "ringing") return null;
  const ring = snap.state.ring;
  return (
    <View style={{ flex: 1, backgroundColor: DARK.bg, justifyContent: "space-between", paddingTop: insets.top + 60, paddingBottom: insets.bottom + 48 }}>
      <View style={{ alignItems: "center", gap: 12 }}>
        <View style={[local.avatar, { width: 112, height: 112, borderRadius: 56, position: "relative" }]}>
          <Text style={[local.avatarText, { fontSize: 40 }]}>{initials(ring.by)}</Text>
        </View>
        <Text style={[local.title, { fontSize: 26 }]} accessibilityRole="header">
          {ring.by || "Flowplan"}
        </Text>
        <Text style={local.status} accessibilityLiveRegion="assertive">
          {t("callIncoming")}
        </Text>
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-evenly" }}>
        <View style={{ alignItems: "center", gap: 8 }}>
          <Pressable accessibilityRole="button" accessibilityLabel={t("callDecline")} onPress={() => calls.decline()} style={[local.bigRound, { backgroundColor: DARK.red }]}>
            <Icon name="phone" color="#fff" size={30} />
          </Pressable>
          <Text style={local.status}>{t("callDecline")}</Text>
        </View>
        <View style={{ alignItems: "center", gap: 8 }}>
          <Pressable accessibilityRole="button" accessibilityLabel={t("callAccept")} onPress={() => calls.accept()} style={[local.bigRound, { backgroundColor: DARK.green }]}>
            <Icon name="phone" color="#fff" size={30} />
          </Pressable>
          <Text style={local.status}>{t("callAccept")}</Text>
        </View>
      </View>
    </View>
  );
}

// Android's picture in picture shrinks the whole app: whether it is the
// small window now (its size changes with it).
function useAndroidPip(): boolean {
  const { width, height } = useWindowDimensions();
  return useMemo(() => Platform.OS === "android" && Math.min(width, height) < 320 && inPictureInPicture(), [width, height]);
}

// The call in Android's small window, also when it was minimised before
// (flowplan#2010): only the picture, over everything else of the app.
export function CallPip() {
  const snap = useCalls();
  const pip = useAndroidPip();
  const view = snap.view;
  if (!pip || !view || !showsCallScreen(snap.state) || snap.state.phase === "ended") return null;
  const main = stageOf(view.call, view.self.id, view.remote, view.speaking);
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: DARK.bg, zIndex: 20, elevation: 20 }]}>
      {main ? (
        <Tile person={main.person} media={main.media} big />
      ) : (
        <View style={{ flex: 1, justifyContent: "center", padding: 8 }}>
          <Text style={[local.status, { textAlign: "center" }]}>{t("callAlone")}</Text>
        </View>
      )}
    </View>
  );
}

// The bar over the window while the call runs behind it. With pictures the
// iPhone shows the call's small in it: the small window starts from there
// when the app is left. `hidden`: under the lock or the cover – the picture
// must stay for the small window.
export function CallBar({ hidden = false }: { hidden?: boolean }) {
  const snap = useCalls();
  const picture = useRef<unknown>(null);
  const shown = snap.minimized && !!snap.view;
  // The button in the call screen: the window grows out of the picture once
  // that is there.
  useEffect(() => {
    if (!shown || Platform.OS !== "ios" || !calls.takePipRequest()) return;
    const timer = setTimeout(() => startPip(picture), 700);
    return () => clearTimeout(timer);
  }, [shown]);
  const insets = useSafeAreaInsets();
  const state = snap.state;
  const live = state.phase === "active" || state.phase === "reconnecting" || state.phase === "joining";
  if (!live || !snap.minimized) return null;
  const count = snap.view?.call?.people.length ?? 0;
  const view = snap.view;
  const main = Platform.OS === "ios" && view?.video && videoAllowed(view.mode) ? stageOf(view.call, view.self.id, view.remote, view.speaking) : null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("callReturn")}
      onPress={() => calls.setMinimized(false)}
      accessibilityElementsHidden={hidden}
      style={[local.bar, { top: insets.top + 4 }, hidden ? { zIndex: 0 } : null]}
    >
      {main ? (
        <View style={local.barPicture}>
          <PipPicture ref={picture} person={main.person} url={streamUrl(main.media)} fit="cover" />
        </View>
      ) : null}
      <View style={[local.dot, { backgroundColor: state.phase === "reconnecting" ? "#f5a524" : DARK.green }]} />
      <Text style={local.barText} numberOfLines={1}>
        {t("callBar", { count: String(count || 1) })} · {t("callReturn")}
      </Text>
    </Pressable>
  );
}

// Whether the call wants its screen (App.tsx: one sheet at a time).
const wantsScreen = ({ state, minimized }: CallSnapshot) => (Platform.OS === "android" && state.phase === "ringing") || (showsCallScreen(state) && !minimized);
export const useCallScreen = () => useSyncExternalStore(calls.subscribe, () => wantsScreen(calls.snapshot()));

export function CallScreen({ open, onDismiss }: { open: boolean; onDismiss: () => void }) {
  const snap = useCalls();
  const motion = useMotion();
  // On its way out it stays what it was: a failure just closed does not
  // become the call, and is not said once more.
  const last = useRef(snap.state);
  if (open) last.current = snap.state;
  const state = last.current;
  const view = snap.view;
  const ringingHere = Platform.OS === "android" && state.phase === "ringing";
  const inCall = showsCallScreen(state) && !snap.minimized && state.phase !== "ended";
  const failed = state.phase === "ended" && state.reason === "failed" ? state : null;
  const pip = useAndroidPip();
  // In Android's small window the call is drawn by CallPip instead.
  const visible = !pip && open;
  useEffect(() => {
    if (snap.state.phase === "active") calls.callsSeen = true;
  }, [snap.state.phase]);
  return (
    <Modal visible={visible} animationType={modalAnimation(motion)} presentationStyle="fullScreen" onRequestClose={() => (inCall ? calls.setMinimized(true) : ringingHere ? calls.decline() : failed ? calls.closeFailure() : undefined)} onDismiss={onDismiss} supportedOrientations={["portrait", "landscape"]}>
      <StatusBar style="light" />
      {ringingHere ? (
        <Ringing snap={snap} />
      ) : failed ? (
        <Failure error={failed.error} />
      ) : view ? (
        <>
          <InCall snap={snap} view={view} />
          {broadcastAvailable() ? <BroadcastPicker /> : null}
        </>
      ) : (
        <View style={{ flex: 1, backgroundColor: DARK.bg, justifyContent: "center" }}>
          <Text style={[local.status, { textAlign: "center" }]}>{t("callConnecting")}</Text>
        </View>
      )}
    </Modal>
  );
}

const local = StyleSheet.create({
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: 8, gap: 8 },
  headerButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  title: { color: DARK.text, fontSize: 17, fontWeight: "600" },
  status: { color: DARK.muted, fontSize: 14, marginTop: 2 },
  banner: { color: DARK.text, backgroundColor: "#2b2a33", marginHorizontal: 16, marginTop: 8, padding: 10, borderRadius: 10, fontSize: 14, textAlign: "center" },
  textButton: { alignSelf: "center", justifyContent: "center", minHeight: 44, minWidth: 120, alignItems: "center", marginTop: 8, paddingHorizontal: 20, borderRadius: 12, backgroundColor: DARK.button },
  tile: { flex: 1, backgroundColor: DARK.tile, borderRadius: 16, overflow: "hidden", alignItems: "center", justifyContent: "center", minHeight: 110 },
  tileBig: { flex: 1 },
  thumb: { width: 110, height: 150 },
  self: { position: "absolute", right: 16, width: 104, height: 150, borderRadius: 14, overflow: "hidden", borderWidth: 1, borderColor: "#3a3942" },
  avatar: { width: 72, height: 72, borderRadius: 36, backgroundColor: "#3b3fd8", alignItems: "center", justifyContent: "center" },
  avatarText: { color: "#fff", fontSize: 26, fontWeight: "700" },
  nameRow: { position: "absolute", left: 8, bottom: 8, right: 8, flexDirection: "row", alignItems: "center", gap: 4 },
  name: { color: DARK.text, fontSize: 13, fontWeight: "600", flexShrink: 1, textShadowColor: "#000", textShadowRadius: 3 },
  badge: { fontSize: 14 },
  reactions: { position: "absolute", left: 16, bottom: 24, flexDirection: "column-reverse", gap: 4 },
  reaction: { fontSize: 32 },
  controls: { flexDirection: "row", justifyContent: "center", flexWrap: "wrap", gap: 14, paddingHorizontal: 12, paddingTop: 12 },
  round: { width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center" },
  bigRound: { width: 76, height: 76, borderRadius: 38, alignItems: "center", justifyContent: "center" },
  sheet: { backgroundColor: "#1f1e25", marginHorizontal: 12, borderRadius: 16, padding: 8 },
  sheetRow: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, minHeight: 48 },
  sheetText: { color: DARK.text, fontSize: 16 },
  reactionRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-around", paddingVertical: 4 },
  reactionButton: { padding: 6, minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  bar: { position: "absolute", alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: "#1f1e25", paddingHorizontal: 14, paddingVertical: 8, minHeight: 44, borderRadius: 22, maxWidth: "90%", zIndex: 10, elevation: 6 },
  barPicture: { width: 27, height: 40, borderRadius: 6, overflow: "hidden", backgroundColor: DARK.tile },
  pipFallback: { position: "absolute", top: 0, left: 0, width: 1000, height: 1000, padding: 16, gap: 8, backgroundColor: DARK.tile },
  pipAvatar: { width: 56, height: 56, borderRadius: 28 },
  pipInitials: { color: "#fff", fontSize: 20, fontWeight: "700" },
  pipName: { color: DARK.text, fontSize: 15, fontWeight: "600", maxWidth: 120 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  barText: { color: DARK.text, fontSize: 14, fontWeight: "600" },
});
