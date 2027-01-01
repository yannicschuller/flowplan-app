// A voice note for the open page (the editor's "Voice note" in the app,
// lib/native-voice.ts in Flowplan): recorded here with expo-audio – it goes on
// with the screen locked – and turned into text on the device with Apple
// Speech (iOS) or Android's on-device recognizer (Android 13+,
// modules/flowplan-speech) where the language allows. The
// audio and the text go back to the page (src/voice-bridge.ts), which uploads
// the audio and inserts the text below it; the instance transcribes instead
// where the phone cannot, and its AI summarises when asked.
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Linking, Modal, Platform, ScrollView, Switch, Text, View } from "react-native";
import { AudioQuality, IOSOutputFormat, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, type RecordingOptions } from "expo-audio";
import { File } from "expo-file-system";
import { getLocales } from "expo-localization";
import { cancelTranscription, onDeviceSpeechLanguage, transcribeOnDevice } from "../../modules/flowplan-speech/src";
import { t } from "../i18n";
import { voiceScripts, voiceStamp, wordsToSegments, type VoiceRequest, type VoiceResult, type VoiceTranscript } from "../voice-bridge";
import { percentOf } from "../time-limit";
import { Button, SheetBody, styles, UploadBar, useAnnounced, useOpened, usePalette } from "../ui";
import { modalAnimation } from "../motion";
import { useMotion } from "../native/motion";

const MAX_MINUTES = 30;
// Speech in mono AAC at 32 kbit/s: half an hour stays below 8 MB.
const VOICE: RecordingOptions = {
  extension: ".m4a",
  sampleRate: 22050,
  numberOfChannels: 1,
  bitRate: 32000,
  android: { outputFormat: "mpeg4", audioEncoder: "aac" },
  ios: { outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.MEDIUM, linearPCMBitDepth: 16, linearPCMIsBigEndian: false, linearPCMIsFloat: false },
  web: { mimeType: "audio/webm", bitsPerSecond: 32000 },
};
const speechLanguage = () => getLocales()[0]?.languageTag || null;

type Phase = "idle" | "recording" | "recorded" | "working";

export function VoiceNote({ request, onDismiss, onResult }: { request: VoiceRequest | null; onDismiss: () => void; onResult: (id: string, scripts: string[]) => void }) {
  const p = usePalette();
  const motion = useMotion();
  const recorder = useAudioRecorder(VOICE);
  const [phase, setPhase] = useState<Phase>("idle");
  const since = useRef(0);
  // How long the finished recording is, in seconds.
  const [length, setLength] = useState(0);
  const [uri, setUri] = useState<string | null>(null);
  const [toText, setToText] = useState(true);
  const [summarize, setSummarize] = useState(false);
  const [message, setMessage] = useState("");
  // While the phone turns it into text: goes on without the text. Half an
  // hour of speech takes Android a quarter of an hour.
  const [skip, setSkip] = useState<(() => void) | null>(null);
  const [heard, setHeard] = useState<number | null>(null);
  const limit = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The language the phone turns into text itself (null: it cannot; Android
  // asks its recognizer which models are installed, so this comes a moment
  // after the sheet opens).
  const [speech, setSpeech] = useState<string | null>(null);
  const onDevice = !!request && speech !== null;
  const canText = onDevice || !!request?.serverTranscription;

  useEffect(() => {
    setSpeech(null);
    if (!request) return;
    let live = true;
    void onDeviceSpeechLanguage(speechLanguage()).then((language) => {
      if (live) setSpeech(language);
    });
    return () => {
      live = false;
    };
  }, [request]);

  // A new note starts empty. The same one comes back from behind the app
  // lock or a call as it was: its recording went on meanwhile.
  const shown = useRef<string | null>(null);
  useEffect(() => {
    if (!request || shown.current === request.id) return;
    shown.current = request.id;
    setPhase("idle");
    setUri(null);
    setToText(true);
    setSummarize(false);
    setMessage("");
  }, [request]);

  const stop = useCallback(async () => {
    clearTimeout(limit.current);
    try {
      await recorder.stop();
    } catch {}
    setLength(secondsSince(since.current));
    setUri(recorder.uri);
    setPhase(recorder.uri ? "recorded" : "idle");
    void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
  }, [recorder]);

  const record = async () => {
    setMessage("");
    const permission = await requestRecordingPermissionsAsync();
    if (!permission.granted) return setMessage(t("micDenied"));
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, allowsBackgroundRecording: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
    } catch {
      // Android keeps what is prepared, and refuses every try after it.
      await recorder.stop().catch(() => {});
      return setMessage(t("recordFailed"));
    }
    since.current = Date.now();
    setPhase("recording");
    limit.current = setTimeout(() => void stop(), MAX_MINUTES * 60_000);
  };

  const send = (result: VoiceResult, base64 = "") => {
    if (request) onResult(request.id, voiceScripts(request.id, result, base64));
  };

  // Up to half an hour of speech: gone only after a question.
  const discard = (then?: () => void) =>
    Alert.alert(t("voiceDiscardAsk"), undefined, [
      { text: t("cancel"), style: "cancel" },
      {
        text: t("voiceDiscard"),
        style: "destructive",
        onPress: async () => {
          await stop();
          if (recorder.uri) deleteFile(recorder.uri);
          setUri(null);
          setPhase("idle");
          then?.();
        },
      },
    ]);

  // Cancel, a swipe down, Android's back; not while the note is handed over.
  const close = () => {
    if (phase === "working") return;
    const cancel = () => send({ status: "cancelled" });
    if (phase === "idle") cancel();
    else discard(cancel);
  };

  const insert = async () => {
    if (!uri || !request) return;
    setPhase("working");
    let transcript: VoiceTranscript | null = null;
    let text = toText && canText;
    if (toText && onDevice) {
      setMessage(t("voiceTranscribing"));
      const skipped = new Promise<null>((resolve) => setSkip(() => () => resolve(null)));
      // How far it was may still be on its way once it has ended.
      let listening = true;
      try {
        const result = await Promise.race([transcribeOnDevice(uri, speech, (seconds) => listening && setHeard(length ? percentOf(seconds, length) : null)), skipped]);
        if (!result) {
          text = false;
          setMessage("");
          cancelTranscription();
        }
        const segments = wordsToSegments(result?.words ?? []);
        const end = segments.length ? segments[segments.length - 1].end : undefined;
        transcript = result?.text.trim() ? { text: result.text, segments, ...(end !== undefined ? { duration: end } : {}) } : null;
      } catch (error) {
        setMessage(String((error as Error)?.message || "").includes("denied") ? t("voiceSpeechDenied") : t("voiceSpeechFailed"));
      }
      listening = false;
      setSkip(null);
      setHeard(null);
    }
    try {
      const base64 = await new File(uri).base64();
      deleteFile(uri);
      // Without text from the phone the instance may still transcribe
      // (`text`); it only does so where the person wanted text.
      send({ status: "done", name: t("voiceFile", { stamp: voiceStamp(new Date()) }), mime: "audio/mp4", transcript, text, summarize: summarize && text }, base64);
    } catch {
      send({ status: "failed", error: t("voiceFailed") });
    }
  };

  const recording = phase === "recording";
  // Said once at its start and end, not with every second of the clock.
  const opened = useOpened(request);
  useAnnounced(opened && (recording ? t("recording") : phase === "recorded" ? t("recordStopped") : null));
  useAnnounced(opened && message);
  return (
    <Modal visible={!!request} animationType={modalAnimation(motion)} presentationStyle="pageSheet" onRequestClose={close} onDismiss={onDismiss}>
      <SheetBody style={{ backgroundColor: p.background }}>
        <ScrollView contentContainerStyle={{ padding: 20 }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text style={[styles.title, { color: p.text, textAlign: "left", flex: 1, marginTop: 4 }]} accessibilityRole="header">
              {t("voiceTitle")}
            </Text>
            <Button title={t("cancel")} kind="secondary" disabled={phase === "working"} onPress={close} />
          </View>
          <View style={{ alignItems: "center", marginTop: 32 }}>
            <Text style={{ fontSize: 44, fontWeight: "700", color: recording ? "#e5484d" : p.muted, fontVariant: ["tabular-nums"] }}>
              {recording ? <Elapsed since={since.current} /> : clock(phase === "idle" ? 0 : length)}
            </Text>
            <Text style={[styles.small, { color: p.muted, marginTop: 6 }]}>{t("voiceLimit", { minutes: MAX_MINUTES })}</Text>
            {phase === "idle" || recording ? (
              <Button title={recording ? t("voiceStop") : t("voiceStart")} onPress={() => void (recording ? stop() : record())} style={{ marginTop: 24, minWidth: 220 }} />
            ) : null}
          </View>
          {phase === "recorded" || phase === "working" ? (
            <View style={{ marginTop: 28, gap: 16 }}>
              {canText ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.text, { color: p.text }]}>{t("voiceText")}</Text>
                    <Text style={[styles.small, { color: p.muted }]}>{!onDevice ? t("voiceOnServer") : t(Platform.OS === "android" ? "voiceOnDeviceAndroid" : "voiceOnDevice")}</Text>
                  </View>
                  <Switch value={toText} onValueChange={setToText} disabled={phase === "working"} trackColor={{ true: p.brand }} accessibilityLabel={t("voiceText")} />
                </View>
              ) : null}
              {canText && request?.summarize ? (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <Text style={[styles.text, { color: p.text, flex: 1 }]}>{t("voiceSummarize")}</Text>
                  <Switch value={summarize && toText} onValueChange={setSummarize} disabled={!toText || phase === "working"} trackColor={{ true: p.brand }} accessibilityLabel={t("voiceSummarize")} />
                </View>
              ) : null}
              <Button title={t("voiceInsert")} busy={phase === "working"} onPress={() => void insert()} />
              {skip ? <Button title={t("voiceInsertOnly")} kind="secondary" onPress={skip} /> : null}
              <Button title={t("voiceDiscard")} kind="secondary" disabled={phase === "working"} onPress={() => discard()} />
            </View>
          ) : null}
          {message ? <Text style={[styles.text, { color: p.muted, marginTop: 20 }]}>{message}</Text> : null}
          <UploadBar percent={heard} label={t("voiceTranscribing")} />
          {message === t("micDenied") ? <Button title={t("systemSettings")} kind="secondary" onPress={() => void Linking.openSettings()} style={{ marginTop: 12 }} /> : null}
        </ScrollView>
      </SheetBody>
    </Modal>
  );
}

function deleteFile(uri: string) {
  try {
    new File(uri).delete();
  } catch {}
}

const secondsSince = (since: number) => Math.max(0, Math.floor((Date.now() - since) / 1000));
// "1:05".
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

// The running time of the recording, ticking every second.
function Elapsed({ since }: { since: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return <>{clock(secondsSince(since))}</>;
}
