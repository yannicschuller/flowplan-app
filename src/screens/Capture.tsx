// Capture from the widgets, controls, Siri and the icon's quick actions
// (flowplan://capture?mode=note|task|voice|photo[&target=…]): a note or task
// typed in, a voice memo recorded here (with its Live Activity / ongoing
// notification while it runs), or a photo. Saved with the instance's widget
// actions (capture.note, capture.task, capture.upload) to the chosen target
// or the person's capture default; voice memos are transcribed where the
// instance can.
//
// flowplan#1042: the one capture sheet of the app – also for the page's own
// quick capture (window.FlowplanApp.quickCapture, bridge-script.ts). The
// title's shorthand ("tomorrow 3pm", "every Monday", "!1h") shows as 📅/🔁/🔔
// chips under it, read by the instance as My tasks reads it
// (src/capture-draft.ts), and Save has the instance read it again; offline
// or with an instance from before, the title goes as typed. A date in the
// text turns "Due today" off. "Save to" chooses among the instance's
// capture targets with a search, and the sheet opens at the last one again.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, Switch, Text, TextInput, View } from "react-native";
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from "expo-audio";
import * as ImagePicker from "expo-image-picker";
import { donateShortcut } from "../../modules/flowplan-native/src";
import { locale, t } from "../i18n";
import { localDay } from "../summary";
import { captureRequest, uploadCapture, widgetAction, widgetData } from "../widgets/api";
import { draftKey, type DraftKey } from "../idempotency";
import type { CaptureRequest } from "../navigation";
import { connection, refreshSuite, timeZone } from "../native/suite";
import { onStopRecording, setRecording } from "../native/activities";
import { Button, SheetBody, styles, usePalette } from "../ui";
import { modalAnimation } from "../motion";
import { useMotion } from "../native/motion";
import { detailOf } from "../upload";
import { captureTargets, matchesTarget, targetChoices, type CaptureTarget } from "../capture";
import { captureParse, draftChips, dueSwitch, PARSE_DELAY, shorthandApplies, type CaptureDraft, type DueSwitch } from "../capture-draft";
import { store } from "../store";

type Target = { id: string; name: string; kind?: string };
type Choice = CaptureTarget & { inbox?: boolean };

export function Capture({ request, onClose, onOpen }: { request: CaptureRequest | null; onClose: () => void; onOpen: (path: string) => void }) {
  const p = usePalette();
  const motion = useMotion();
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [target, setTarget] = useState<Target | null>(null);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  // "Due today", and whether a date in the text turned it off (capture-draft.ts dueSwitch).
  const [due, setDue] = useState<DueSwitch>({ on: false, auto: false });
  const dueToday = due.on;
  // The title's shorthand as the instance read it (null: none, or not asked).
  const [draft, setDraft] = useState<CaptureDraft | null>(null);
  const parseRun = useRef(0);
  // "Save to": the instance's targets, the list open, its search.
  const [choices, setChoices] = useState<Choice[] | null>(null);
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState("");
  const [recordingSince, setRecordingSince] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  // What actually went wrong, under a failure (src/upload.ts).
  const [detail, setDetail] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const started = useRef(false);
  // The Idempotency-Key of what Save (or an upload) sends: the same again
  // after a failure while the content is unchanged (the first attempt may
  // have arrived although its answer did not), a new one after a success or
  // a change (flowplan#946).
  const saveKey = useRef<DraftKey | null>(null);
  const mode = request?.mode ?? "note";

  // The target: the widget's; else where the sheet saved last (at once, also
  // offline), else the person's capture default. The choices load alongside.
  useEffect(() => {
    if (!request) return;
    setTitle("");
    setText("");
    setMessage("");
    setDetail("");
    setSaved(null);
    saveKey.current = null;
    setDue({ on: request.mode === "task", auto: false });
    setDraft(null);
    setChoices(null);
    setPicking(false);
    setQuery("");
    started.current = false;
    const remembered = request.target ? null : store.captureTarget();
    setTarget(remembered);
    const target = connection();
    if (!target) return setMessage(t("widgetSignIn"));
    let current = true;
    if (!remembered)
      void widgetData(target, [{ id: "capture", kind: "capture", config: request.target ? { targetId: request.target } : {} }], { today: localDay(), zone: timeZone() }).then((result) => {
        if (!current) return;
        const answer = result.ok ? result.value.get("capture") : null;
        const data = answer?.ok ? (answer.data.target as { id?: string; name?: string; kind?: string } | null) : null;
        if (data?.id) setTarget((chosen) => chosen ?? { id: data.id!, name: data.name || "", ...(data.kind ? { kind: data.kind } : {}) });
        else setMessage(result.ok ? t("captureNoTarget") : t("widgetOffline"));
      });
    void captureTargets(target).then((result) => {
      if (!current || !result.ok) return;
      const list = targetChoices(result.value);
      setChoices(list);
      // The remembered target, with its current name and kind – or, gone
      // since, the first choice.
      if (remembered) {
        const found = list.find((choice) => choice.id === remembered.id);
        setTarget((chosen) => (chosen && chosen.id !== remembered.id ? chosen : found ? { id: found.id, name: found.name, kind: found.kind } : list[0] ? { id: list[0].id, name: list[0].name, kind: list[0].kind } : null));
      } else setTarget((chosen) => (chosen && !chosen.kind ? { ...chosen, kind: list.find((choice) => choice.id === chosen.id)?.kind } : chosen));
    });
    return () => {
      current = false;
    };
  }, [request]);

  // The title's shorthand, a moment after the last keystroke.
  useEffect(() => {
    const run = ++parseRun.current;
    const server = connection();
    if (!request || !title.trim() || !server || (mode !== "note" && mode !== "task")) {
      setDraft(null);
      return;
    }
    const timer = setTimeout(() => {
      void captureParse(server, title, localDay()).then((result) => {
        if (run === parseRun.current) setDraft(result.ok && result.value.chips.length ? result.value : null);
      });
    }, PARSE_DELAY);
    return () => clearTimeout(timer);
  }, [request, title, mode]);

  // A date in the text turns "Due today" off; gone again, the switch comes back.
  const named = !!draft?.due;
  useEffect(() => {
    if (request) setDue((state) => dueSwitch(state, named, request.mode === "task"));
  }, [named, request]);

  const applies = (mode === "note" || mode === "task") && shorthandApplies(mode, target?.kind);
  const chips = useMemo(() => (applies ? draftChips(draft, localDay(), locale()) : []), [applies, draft]);
  const shown = useMemo(() => (choices ?? []).filter((choice) => matchesTarget(choice, query)).slice(0, 60), [choices, query]);
  const choose = (choice: Choice) => {
    const next = { id: choice.id, name: choice.name, kind: choice.kind };
    setTarget(next);
    store.setCaptureTarget({ id: next.id, name: next.name, kind: next.kind || "" });
    setPicking(false);
    setQuery("");
  };

  const finish = useCallback((url: string | undefined, name: string) => {
    setSaved(url || null);
    setMessage(t("captureSaved", { target: name }));
    void refreshSuite({ force: true });
  }, []);

  const save = async () => {
    const target_ = connection();
    if (!target_ || !target || !(title.trim() || text.trim())) return;
    setBusy(true);
    setDetail("");
    const capture = captureRequest({
      mode: mode === "task" ? "task" : "note",
      targetId: target.id,
      title,
      text,
      dueToday,
      today: localDay(),
      // The instance reads the title's shorthand again (flowplan#1042).
      shorthand: { locale: locale(), zone: timeZone() },
    });
    saveKey.current = draftKey(saveKey.current, capture.fingerprint);
    const result = await widgetAction<{ url?: string }>(target_, capture.action, capture.body, undefined, saveKey.current.key);
    setBusy(false);
    if (result.ok) {
      saveKey.current = null;
      donateShortcut("note");
      if (!request?.target) store.setCaptureTarget({ id: target.id, name: target.name, kind: target.kind || "" });
      finish(result.value.url, target.name);
    } else {
      setMessage(t("captureFailed", { error: "error" in result ? result.error || t("widgetOffline") : t("widgetSignIn") }));
      setDetail(detailOf(result));
    }
  };

  const upload = async (type: "photo" | "voice", file: { uri: string; name: string; type: string }) => {
    const target_ = connection();
    if (!target_ || !target) return;
    setBusy(true);
    setMessage(t("uploading"));
    setDetail("");
    const input = { targetId: target.id, type, title: title.trim() || undefined, file };
    saveKey.current = draftKey(saveKey.current, JSON.stringify(["capture.upload", input]));
    const result = await uploadCapture(target_, input, undefined, saveKey.current.key);
    setBusy(false);
    if (result.ok) {
      saveKey.current = null;
      finish(result.value.url, target.name);
    } else {
      setMessage(t("captureFailed", { error: "error" in result ? result.error || t("widgetOffline") : t("widgetSignIn") }));
      setDetail(detailOf(result));
    }
  };

  // ---- Voice memo ----
  const stop = useCallback(async () => {
    if (!recordingSince) return;
    setRecordingSince(null);
    setRecording(null);
    try {
      await recorder.stop();
    } catch {}
    const uri = recorder.uri;
    if (uri) await upload("voice", { uri, name: `voice-${Date.now()}.m4a`, type: "audio/m4a" });
  }, [recordingSince, recorder, target]);

  const record = useCallback(async () => {
    const permission = await requestRecordingPermissionsAsync();
    if (!permission.granted) return setMessage(t("micDenied"));
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, allowsBackgroundRecording: true });
    await recorder.prepareToRecordAsync();
    recorder.record();
    const since = Date.now();
    setRecordingSince(since);
    setRecording(since);
    donateShortcut("voice");
  }, [recorder]);

  // "Stop" in the Live Activity or the notification.
  useEffect(() => {
    onStopRecording(recordingSince ? () => void stop() : null);
    return () => onStopRecording(null);
  }, [recordingSince, stop]);

  // Siri / the control "Voice memo": recording starts at once.
  useEffect(() => {
    if (request?.mode === "voice" && request.record && target && !started.current) {
      started.current = true;
      void record();
    }
  }, [request, target, record]);

  // ---- Photo ----
  const photo = async (camera: boolean) => {
    if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) return;
    const result = camera
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.8 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.8 });
    const asset = result.canceled ? null : result.assets[0];
    if (asset) await upload("photo", { uri: asset.uri, name: asset.fileName || `photo-${Date.now()}.jpg`, type: asset.mimeType || "image/jpeg" });
  };

  const close = () => {
    if (recordingSince) void stop();
    onClose();
  };

  const heading = { note: t("captureNewNote"), task: t("captureNewTask"), voice: t("captureVoice"), photo: t("capturePhoto") }[mode];
  const input = [styles.input, { color: p.text, borderColor: p.line, backgroundColor: p.card }];
  return (
    <Modal visible={!!request} animationType={modalAnimation(motion)} presentationStyle="pageSheet" onRequestClose={close}>
      <SheetBody style={{ backgroundColor: p.background }}>
        <ScrollView contentContainerStyle={{ padding: 20 }} keyboardShouldPersistTaps="handled">
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text style={[styles.title, { color: p.text, textAlign: "left", flex: 1, marginTop: 4 }]} accessibilityRole="header">
              {heading}
            </Text>
            <Button title={t("done")} kind="secondary" onPress={close} />
          </View>
          {target ? (
            <Pressable
              onPress={() => choices?.length && setPicking((open) => !open)}
              disabled={!choices?.length}
              accessibilityRole="button"
              accessibilityState={{ expanded: picking, disabled: !choices?.length }}
              accessibilityHint={choices?.length ? t("captureChooseTarget") : undefined}
              hitSlop={8}
            >
              <Text style={[styles.small, { color: choices?.length ? p.brand : p.muted }]}>{`${t("configTarget")}: ${target.name}${choices?.length ? (picking ? " ▴" : " ▾") : ""}`}</Text>
            </Pressable>
          ) : null}
          {picking && choices?.length ? (
            <View style={{ marginTop: 10 }}>
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder={t("scanSearch")}
                placeholderTextColor={p.muted}
                style={[...input, { marginBottom: 10 }]}
                accessibilityLabel={t("scanSearch")}
                autoCorrect={false}
                autoFocus
                clearButtonMode="while-editing"
              />
              <View style={{ backgroundColor: p.card, borderRadius: 12, overflow: "hidden" }}>
                {shown.map((choice, index) => (
                  <Pressable
                    key={choice.inbox ? "inbox" : choice.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: target?.id === choice.id }}
                    onPress={() => choose(choice)}
                    style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 12, borderTopWidth: index ? 1 : 0, borderColor: p.line }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.text, { color: p.text }]} numberOfLines={1}>
                        {choice.inbox ? `${t("scanInbox")} · ${choice.name}` : choice.name}
                      </Text>
                      {choice.space || choice.workspace ? (
                        <Text style={[styles.small, { color: p.muted }]} numberOfLines={1}>
                          {[choice.space, choice.workspace].filter(Boolean).join(" · ")}
                        </Text>
                      ) : null}
                    </View>
                    {target?.id === choice.id ? <Text style={{ color: p.brand, fontSize: 18 }}>✓</Text> : null}
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}
          {mode === "note" || mode === "task" ? (
            <>
              <TextInput
                value={title}
                onChangeText={setTitle}
                placeholder={t("captureTitleField")}
                placeholderTextColor={p.muted}
                autoFocus={!picking}
                style={[...input, { marginTop: 18 }]}
                accessibilityLabel={t("captureTitleField")}
                returnKeyType="next"
              />
              {chips.length ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 }} accessible accessibilityLabel={`${t("captureShorthand")}: ${chips.map((chip) => chip.label).join(", ")}`} accessibilityLiveRegion="polite">
                  {chips.map((chip) => (
                    <View key={chip.kind} style={{ borderRadius: 999, borderWidth: 1, borderColor: p.line, backgroundColor: p.card, paddingHorizontal: 10, paddingVertical: 4 }}>
                      <Text style={[styles.small, { color: p.text }]}>{chip.label}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
              <TextInput
                value={text}
                onChangeText={setText}
                placeholder={t("captureTextField")}
                placeholderTextColor={p.muted}
                multiline
                style={[...input, { marginTop: 12, minHeight: 120, textAlignVertical: "top" }]}
                accessibilityLabel={t("captureTextField")}
              />
              {mode === "task" ? (
                <View style={{ flexDirection: "row", alignItems: "center", marginTop: 16 }}>
                  <Text style={[styles.text, { color: p.text, flex: 1 }]}>{t("captureDueToday")}</Text>
                  <Switch value={dueToday} onValueChange={(on) => setDue({ on, auto: false })} accessibilityLabel={t("captureDueToday")} />
                </View>
              ) : null}
              <Button title={t("save")} busy={busy} disabled={!target || !(title.trim() || text.trim())} onPress={() => void save()} style={{ marginTop: 20 }} />
            </>
          ) : null}
          {mode === "voice" ? (
            <View style={{ alignItems: "center", marginTop: 32 }}>
              <Text style={{ fontSize: 44, fontWeight: "700", color: recordingSince ? "#e5484d" : p.muted, fontVariant: ["tabular-nums"] }} accessibilityLiveRegion="polite">
                {recordingSince ? <Elapsed since={recordingSince} /> : "0:00"}
              </Text>
              <Button
                title={recordingSince ? t("recordStop") : t("recordStart")}
                busy={busy}
                disabled={!target}
                onPress={() => void (recordingSince ? stop() : record())}
                style={{ marginTop: 24, minWidth: 220 }}
              />
            </View>
          ) : null}
          {mode === "photo" ? (
            <View style={{ marginTop: 24, gap: 12 }}>
              <Button title={t("takePhoto")} busy={busy} disabled={!target} onPress={() => void photo(true)} />
              <Button title={t("choosePhoto")} kind="secondary" disabled={!target || busy} onPress={() => void photo(false)} />
            </View>
          ) : null}
          {message ? (
            <Text style={[styles.text, { color: p.muted, marginTop: 20 }]} accessibilityLiveRegion="polite">
              {message}
            </Text>
          ) : null}
          {message && detail && !busy ? (
            <Text style={[styles.small, { color: p.muted, marginTop: 6 }]} selectable>
              {t("errorDetails", { detail })}
            </Text>
          ) : null}
          {saved ? (
            <Button
              title={t("openPage")}
              kind="secondary"
              onPress={() => {
                onOpen(saved);
                onClose();
              }}
              style={{ marginTop: 12 }}
            />
          ) : null}
        </ScrollView>
      </SheetBody>
    </Modal>
  );
}

// The running time of a recording ("1:05"), ticking every second.
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  return <>{`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`}</>;
}
