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
// or with an instance from before, the title goes as typed.
//
// flowplan#1120: as the desktop app's capture, a switch "As a task" (on in
// the task sheet, off in the note sheet; switching it changes what is
// saved) instead of "Due today" – the date comes from the title's
// shorthand. An instance without the parser (404, before flowplan#1042)
// keeps "Due today" in the task sheet, which a date in the text turns off. With the target, the instance also reads
// "#tag @person !priority >record" as it takes them (flowplan#1034): 🏷️, 👤,
// ❗ and 🔗 chips, like the desktop app's capture. "Save to" chooses among the instance's
// capture targets with a search, and the sheet opens at the last one again.
//
// "Save to" also finds existing database entries (flowplan#1930): a task or
// note goes to the end of the entry's text, as into a document.
//
// A new record of a database takes a record template and properties
// (flowplan#1936, #1937; src/screens/CaptureProperties.tsx) in the note and
// task sheet; a photo or voice memo does not, so its sheet has neither.
// Another target drops them: they belong to their database.
//
// Without a connection Save keeps the capture on the device (src/capture-
// queue.ts) with its Idempotency-Key, day and time zone; it is sent, in
// order, once the app is online (src/native/capture-queue.ts). The sheet
// shows how many wait, and the refused ones with "Save elsewhere" and
// "Discard". "Save to" opens offline with the targets loaded last.
//
// flowplan#1119: the text field is folded into "+ Text" under the title
// until opened (src/screens/CaptureText.tsx); the device remembers it open.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Modal, Pressable, ScrollView, Switch, Text, TextInput, View } from "react-native";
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
import { captureEntries, captureTargets, entrySearch, NO_ENTRIES, targetChoices, targetMatches, withoutTarget, type CaptureEntry, type CaptureTarget, type FoundEntries } from "../capture";
import { captureKind, captureParse, draftChips, dueSwitch, PARSE_DELAY, parserMissing, sameTarget, settledTarget, shorthandApplies, type CaptureDraft, type DueSwitch } from "../capture-draft";
import { store } from "../store";
import { CaptureText } from "./CaptureText";
import { CaptureProperties } from "./CaptureProperties";
import { captureExtras, movedExtras, numberInvalid, offersProperties, skippedOf, type CaptureProperty, type TemplateChoice } from "../capture-fields";
import { entryRefused, failedOf, queueable, waitingOf, type QueuedCapture } from "../capture-queue";
import { cachedTargets, cacheTargets, captureQueue, knownOffline } from "../native/capture-queue";

// `rowId`: an existing entry (flowplan#1930, kind "entry") of the database `id`.
type Target = { id: string; name: string; kind?: string; rowId?: string };
type Choice = CaptureTarget & { inbox?: boolean };
// As kept for the next time, and in the queue.
const placeOf = ({ id, name, kind, rowId }: Target) => ({ id, name, kind: kind || "", ...(rowId ? { rowId } : {}) });

// The new record's properties and template, and the target they are for.
type Extras = { place: string; properties: CaptureProperty[]; template: TemplateChoice };
const NO_EXTRAS: Extras = { place: "", properties: [], template: undefined };
// Under "Saved to …": the properties that were not taken.
const withSkipped = (text: string, names: string[]) => (names.length ? `${text}\n${t("captureSkipped", { names: names.join(", ") })}` : text);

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
  // "As a task" (flowplan#1120), and whether the instance reads the
  // shorthand (else the old "Due today").
  const [asTask, setAsTask] = useState(false);
  const [parses, setParses] = useState(true);
  // The title's shorthand as the instance read it (null: none, or not asked).
  const [draft, setDraft] = useState<CaptureDraft | null>(null);
  const parseRun = useRef(0);
  // "Save to": the instance's targets, the list open, its search.
  const [choices, setChoices] = useState<Choice[] | null>(null);
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState("");
  // The existing entries its search found (flowplan#1930).
  const [found, setFound] = useState<FoundEntries>(NO_ENTRIES);
  // No target known: the list opens by itself (flowplan#1566), and "Save to"
  // stays there until one is chosen.
  const [choosing, setChoosing] = useState(false);
  const chose = useRef(false);
  // Properties and template of the new record (flowplan#1936, #1937): only
  // those of this target count, whichever way it changed.
  const [extras, setExtras] = useState<Extras>(NO_EXTRAS);
  const place = target ? `${target.id}/${target.rowId ?? ""}` : "";
  const { properties, template } = extras.place === place ? extras : NO_EXTRAS;
  const setProperties = (next: CaptureProperty[]) => setExtras({ place, properties: next, template });
  const setTemplate = (next: TemplateChoice) => setExtras({ place, properties, template: next });
  useEffect(() => setExtras(NO_EXTRAS), [place, request]);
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
  // What a typed capture is saved as: the switch, or the sheet's mode.
  const kind = mode === "note" || mode === "task" ? captureKind(mode, asTask, parses) : mode;
  // The captures waiting on this device (this profile's), the one this
  // sheet kept (its key and target), and the refused one getting another
  // target.
  const [queue, setQueue] = useState<QueuedCapture[]>([]);
  const queued = useRef<{ key: string; name: string } | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const profile = request ? store.profiles().active : null;

  // The target: the widget's; else where the sheet saved last (at once, also
  // offline), else the person's capture default. The choices load alongside.
  useEffect(() => {
    if (!request) return;
    setTitle(request.text ?? "");
    setText("");
    setMessage("");
    setDetail("");
    setSaved(null);
    saveKey.current = null;
    setDue({ on: request.mode === "task", auto: false });
    setAsTask(request.mode === "task");
    setParses(true);
    setDraft(null);
    setChoices(null);
    setPicking(false);
    setQuery("");
    setFound(NO_ENTRIES);
    setChoosing(false);
    chose.current = false;
    setMoving(null);
    queued.current = null;
    started.current = false;
    const remembered = request.target ? null : store.captureTarget();
    setTarget(remembered);
    const target = connection();
    if (!target) return setMessage(t("widgetSignIn"));
    const profile = store.profiles().active;
    // "Save to" as loaded last: the list opens offline too.
    const cache = profile ? cachedTargets(profile) : { choices: [], fallback: null };
    if (cache.choices.length) setChoices(cache.choices);
    let current = true;
    // No default: the person chooses, like in the share screen – as soon as
    // both answers, the default and the choices, are there.
    let list: Choice[] | null | undefined = cache.choices.length ? cache.choices : undefined;
    let noDefault = false;
    const askTarget = () => {
      const next = noDefault && !chose.current ? withoutTarget(list) : null;
      if (!next) return;
      setMessage(next === "choose" ? t("shareChooseTarget") : next === "none" ? t("captureNoTarget") : t("widgetOffline"));
      setChoosing(next === "choose");
      setPicking(next === "choose");
    };
    // Whether the instance reads the shorthand (flowplan#1120): asked once.
    if (request.mode === "note" || request.mode === "task")
      void captureParse(target, "-", localDay()).then((result) => {
        if (current && parserMissing(result)) setParses(false);
      });
    if (!remembered)
      void widgetData(target, [{ id: "capture", kind: "capture", config: request.target ? { targetId: request.target } : {} }], { today: localDay(), zone: timeZone() }).then((result) => {
        if (!current) return;
        const answer = result.ok ? result.value.get("capture") : null;
        const data = answer?.ok ? (answer.data.target as { id?: string; name?: string; kind?: string } | null) : null;
        if (data?.id) {
          const found = { id: data.id, name: data.name || "", kind: data.kind || "" };
          setTarget((chosen) => chosen ?? { id: found.id, name: found.name, ...(found.kind ? { kind: found.kind } : {}) });
          if (profile && !request.target) cacheTargets(profile, { ...cachedTargets(profile), fallback: found });
          return;
        }
        // Offline: the widget's target or the capture default as known from before.
        const known = result.ok ? null : request.target ? cache.choices.find((choice) => choice.id === request.target) : (cache.fallback ?? cache.choices[0]);
        if (known) setTarget((chosen) => chosen ?? { id: known.id, name: known.name, ...(known.kind ? { kind: known.kind } : {}) });
        else if (result.ok) {
          noDefault = true;
          askTarget();
        } else setMessage(t("widgetOffline"));
      });
    void captureTargets(target).then((result) => {
      if (!current) return;
      if (!result.ok) {
        // Not loaded: the ones from last time, if any. An instance from
        // before the list (404) has only the default.
        list ??= "status" in result && result.status === 404 ? [] : null;
        return askTarget();
      }
      const loaded = targetChoices(result.value);
      list = loaded;
      setChoices(loaded);
      if (profile) cacheTargets(profile, { ...cachedTargets(profile), choices: loaded });
      if (remembered) setTarget((chosen) => settledTarget(chosen, remembered, loaded));
      else setTarget((chosen) => (chosen && !chosen.kind ? { ...chosen, kind: loaded.find((choice) => choice.id === chosen.id)?.kind } : chosen));
      askTarget();
    });
    return () => {
      current = false;
    };
  }, [request]);

  // The captures waiting on this device; the one kept here arrived: "Saved to".
  useEffect(() => {
    if (!profile) return setQueue([]);
    let current = true;
    void captureQueue.items(profile).then((items) => current && setQueue(items));
    const remove = captureQueue.onChange((changed, items, sent) => {
      if (changed !== profile) return;
      setQueue(items);
      const arrived = queued.current && sent.find((each) => each.key === queued.current?.key);
      if (arrived && queued.current) {
        const name = queued.current.name;
        queued.current = null;
        setDetail("");
        setSaved(arrived.url || null);
        setMessage(withSkipped(t("captureSaved", { target: name }), arrived.skipped ?? []));
      }
      // Refused on the way (e.g. the target is gone): shown below with its choices.
      const refused = queued.current && items.find((each) => each.key === queued.current?.key && each.failed);
      if (refused) {
        queued.current = null;
        setMessage(t("captureNotSent", { target: refused.target.name, error: refused.failed?.error || t("widgetServerError", { status: refused.failed?.status ?? 0 }) }));
      }
    });
    return () => {
      current = false;
      remove();
    };
  }, [profile]);
  const waiting = waitingOf(queue);
  const failed = failedOf(queue);
  const queueNow = useRef(queue);
  queueNow.current = queue;

  // The title's shorthand, a moment after the last keystroke.
  useEffect(() => {
    const run = ++parseRun.current;
    const server = connection();
    if (!request || !title.trim() || !server || (mode !== "note" && mode !== "task")) {
      setDraft(null);
      return;
    }
    const timer = setTimeout(() => {
      // The target too (flowplan#1034): its #tag, @person, !priority, >record.
      void captureParse(server, title, localDay(), undefined, target?.id, target?.rowId).then((result) => {
        if (parserMissing(result)) setParses(false);
        if (run === parseRun.current) setDraft(result.ok && result.value.chips.length ? result.value : null);
      });
    }, PARSE_DELAY);
    return () => clearTimeout(timer);
  }, [request, title, mode, target?.id, target?.rowId]);

  // A date in the text turns "Due today" off; gone again, the switch comes back.
  const named = !!draft?.due;
  useEffect(() => {
    if (request) setDue((state) => dueSwitch(state, named, request.mode === "task"));
  }, [named, request]);

  const applies = (kind === "note" || kind === "task") && shorthandApplies(kind, target?.kind);
  const chips = useMemo(() => (applies ? draftChips(draft, localDay(), locale()) : []), [applies, draft]);
  // Existing entries, a moment after the last keystroke in the open list.
  const entries = useMemo(
    () =>
      entrySearch(async (text) => {
        const server = connection();
        if (!server || knownOffline()) return { ok: false, status: 0, error: "" };
        return captureEntries(server, text);
      }, setFound),
    [request],
  );
  const listOpen = !!request && (picking || !!moving);
  useEffect(() => {
    if (!listOpen) return;
    entries.search(query);
    return entries.stop;
  }, [entries, listOpen, query]);
  const shown = useMemo(() => targetMatches(choices ?? [], found, query), [choices, found, query]);
  const choose = (choice: Choice | CaptureEntry) => {
    const next = placeOf(choice);
    // "Save elsewhere" for a refused capture: it waits again, and goes.
    if (moving) {
      const key = moving;
      setMoving(null);
      setQuery("");
      // The sheet's own entry was refused: the sheet does not stay (or open again) there.
      if (target?.rowId && sameTarget(target, queue.find((item) => item.key === key)?.target)) {
        setTarget(next);
        store.setCaptureTarget(next);
      }
      // Properties and template of the old database do not go along: said here.
      const item = queue.find((each) => each.key === key);
      const dropped = item ? movedExtras(item, next).dropped : [];
      if (dropped.length) setMessage(t("captureSkipped", { names: dropped.join(", ") }));
      if (profile) void captureQueue.retarget(profile, key, next).then(() => sendNow());
      return;
    }
    chose.current = true;
    setTarget(next);
    store.setCaptureTarget(next);
    setPicking(false);
    setQuery("");
    if (choosing) {
      setChoosing(false);
      setMessage("");
    }
  };

  const finish = useCallback((url: string | undefined, name: string, skipped: string[] = []) => {
    setSaved(url || null);
    setMessage(withSkipped(t("captureSaved", { target: name }), skipped));
    void refreshSuite({ force: true });
  }, []);

  // Keeps the capture on this device (flowplan#1042) with the key Save
  // sent and the day, zone and language of now; false when it cannot wait
  // (the queue is full).
  const keep = async (item: Omit<QueuedCapture, "key" | "at" | "target" | "today" | "zone" | "locale">, key: string) => {
    if (!profile || !target) return false;
    const kept = await captureQueue
      .add(profile, { ...item, key, at: Date.now(), target: placeOf(target), today: localDay(), zone: timeZone(), locale: locale() })
      .catch(() => false);
    if (!kept) return false;
    queued.current = { key, name: target.name };
    if (!request?.target) store.setCaptureTarget(placeOf(target));
    setSaved(null);
    setDetail("");
    setMessage(t("captureQueued"));
    // Older captures still wait: this one goes after them, now if it can.
    if (!knownOffline()) void captureQueue.flush(profile);
    return true;
  };
  // Without a connection, or behind captures still waiting: into the queue at once.
  const keepFirst = () => knownOffline() || waitingOf(queueNow.current).length > 0;

  const sendNow = async () => {
    if (!profile) return;
    setSending(true);
    await captureQueue.flush(profile).catch(() => {});
    setSending(false);
  };

  const discard = (item: QueuedCapture) =>
    Alert.alert(t("captureDiscardAsk"), item.title.trim() || undefined, [
      { text: t("cancel"), style: "cancel" },
      { text: t("captureDiscard"), style: "destructive", onPress: () => void (profile && captureQueue.discard(profile, item.key)) },
    ]);

  const save = async () => {
    const target_ = connection();
    if (!target_ || !target || !(title.trim() || text.trim()) || properties.some(numberInvalid)) return;
    setBusy(true);
    setDetail("");
    // "Due today" only where the instance has no parser (flowplan#1120).
    const today = !parses && kind === "task" && dueToday;
    const chosen = offersProperties(target) ? captureExtras(properties, template) : {};
    const capture = captureRequest({
      mode: kind === "task" ? "task" : "note",
      targetId: target.id,
      rowId: target.rowId,
      title,
      text,
      dueToday: today,
      today: localDay(),
      // The instance reads the title's shorthand again (flowplan#1042).
      shorthand: { locale: locale(), zone: timeZone() },
      fields: chosen.fields,
      templateId: chosen.templateId,
    });
    saveKey.current = draftKey(saveKey.current, capture.fingerprint);
    const item = { mode: kind === "task" ? ("task" as const) : ("note" as const), title, text, dueToday: today, ...chosen };
    if (keepFirst() && (await keep(item, saveKey.current.key))) return setBusy(false);
    const result = await widgetAction<{ url?: string; skipped?: unknown }>(target_, capture.action, capture.body, undefined, saveKey.current.key);
    // No answer: kept on the device, sent when online. An entry that is gone:
    // kept as refused, with "Save elsewhere" (flowplan#1930).
    if (!result.ok && (queueable(result) || entryRefused(target, result)) && (await keep(item, saveKey.current.key))) return setBusy(false);
    setBusy(false);
    if (result.ok) {
      saveKey.current = null;
      donateShortcut("note");
      if (!request?.target) store.setCaptureTarget(placeOf(target));
      finish(result.value.url, target.name, skippedOf(result.value));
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
    const input = { targetId: target.id, ...(target.rowId ? { rowId: target.rowId } : {}), type, title: title.trim() || undefined, file };
    saveKey.current = draftKey(saveKey.current, JSON.stringify(["capture.upload", input]));
    const item = { mode: type, title: title.trim(), text: "", dueToday: false, file };
    if (keepFirst() && (await keep(item, saveKey.current.key))) return setBusy(false);
    const result = await uploadCapture(target_, input, undefined, saveKey.current.key);
    if (!result.ok && (queueable(result) || entryRefused(target, result)) && (await keep(item, saveKey.current.key))) return setBusy(false);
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

  // Under a choice: where it is – an existing entry says what it is, and its database.
  const subtitle = (choice: Choice | CaptureEntry) => ("rowId" in choice ? [t("configRecord"), choice.database] : [choice.space, choice.workspace]).filter(Boolean).join(" · ");

  // "Save to": the targets with a search (also for "Save elsewhere").
  const targetList = (current: Target | null) => (
    <View style={{ marginTop: 10 }}>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder={t("scanSearch")}
        placeholderTextColor={p.muted}
        style={[...input, { marginBottom: 10 }]}
        accessibilityLabel={t("scanSearch")}
        autoCorrect={false}
        // Opened by itself: the title keeps the keyboard.
        autoFocus={!choosing || !!moving}
        clearButtonMode="while-editing"
      />
      <View style={{ backgroundColor: p.card, borderRadius: 12, overflow: "hidden" }}>
        {shown.map((choice, index) => (
          <Pressable
            key={"rowId" in choice ? choice.rowId : choice.inbox ? "inbox" : choice.id}
            accessibilityRole="radio"
            accessibilityState={{ checked: sameTarget(current, choice) }}
            onPress={() => choose(choice)}
            style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 12, borderTopWidth: index ? 1 : 0, borderColor: p.line }}
          >
            <View style={{ flex: 1 }}>
              <Text style={[styles.text, { color: p.text }]} numberOfLines={1}>
                {"inbox" in choice && choice.inbox ? `${t("scanInbox")} · ${choice.name}` : choice.name}
              </Text>
              {subtitle(choice) ? (
                <Text style={[styles.small, { color: p.muted }]} numberOfLines={1}>
                  {subtitle(choice)}
                </Text>
              ) : null}
            </View>
            {sameTarget(current, choice) ? <Text style={{ color: p.brand, fontSize: 18 }}>✓</Text> : null}
          </Pressable>
        ))}
      </View>
    </View>
  );

  const heading = { note: t("captureNewNote"), task: t("captureNewTask"), voice: t("captureVoice"), photo: t("capturePhoto") }[kind];
  const input = [styles.input, { color: p.text, borderColor: p.line, backgroundColor: p.card }];
  return (
    <Modal visible={!!request} animationType={modalAnimation(motion)} presentationStyle="pageSheet" onRequestClose={close}>
      <SheetBody style={{ backgroundColor: p.background }}>
        <ScrollView contentContainerStyle={{ padding: 20 }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text style={[styles.title, { color: p.text, textAlign: "left", flex: 1, marginTop: 4 }]} accessibilityRole="header">
              {heading}
            </Text>
            <Button title={t("done")} kind="secondary" onPress={close} />
          </View>
          {target || choosing ? (
            <Pressable
              onPress={() => {
                if (!choices?.length) return;
                setMoving(null);
                setPicking((open) => !open);
              }}
              disabled={!choices?.length}
              accessibilityRole="button"
              accessibilityState={{ expanded: picking, disabled: !choices?.length }}
              accessibilityHint={choices?.length ? t("captureChooseTarget") : undefined}
              hitSlop={8}
            >
              <Text style={[styles.small, { color: choices?.length ? p.brand : p.muted }]}>{`${t("configTarget")}: ${target?.name ?? "–"}${choices?.length ? (picking ? " ▴" : " ▾") : ""}`}</Text>
            </Pressable>
          ) : null}
          {picking && !moving && choices?.length ? targetList(target) : null}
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
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 }} accessible accessibilityLabel={`${t("captureShorthand")}: ${chips.map((chip) => chip.spoken ?? chip.label).join(", ")}`} accessibilityLiveRegion="polite">
                  {chips.map((chip, index) => (
                    <View key={`${chip.kind}-${index}`} style={{ borderRadius: 999, borderWidth: 1, borderColor: p.line, backgroundColor: p.card, paddingHorizontal: 10, paddingVertical: 4 }}>
                      <Text style={[styles.small, { color: p.text }]}>{chip.label}</Text>
                    </View>
                  ))}
                </View>
              ) : null}
              <CaptureText value={text} onChangeText={setText} style={input} minHeight={120} reset={request} />
              {target && offersProperties(target) ? <CaptureProperties targetId={target.id} properties={properties} onChange={setProperties} template={template} onTemplate={setTemplate} /> : null}
              {parses ? (
                <View style={{ flexDirection: "row", alignItems: "center", marginTop: 16 }}>
                  <Text style={[styles.text, { color: p.text, flex: 1 }]}>{t("captureAsTask")}</Text>
                  <Switch value={asTask} onValueChange={setAsTask} trackColor={{ true: p.brand }} accessibilityLabel={t("captureAsTask")} />
                </View>
              ) : mode === "task" ? (
                <View style={{ flexDirection: "row", alignItems: "center", marginTop: 16 }}>
                  <Text style={[styles.text, { color: p.text, flex: 1 }]}>{t("captureDueToday")}</Text>
                  <Switch value={dueToday} onValueChange={(on) => setDue({ on, auto: false })} trackColor={{ true: p.brand }} accessibilityLabel={t("captureDueToday")} />
                </View>
              ) : null}
              <Button title={t("save")} busy={busy} disabled={!target || !(title.trim() || text.trim()) || properties.some(numberInvalid)} onPress={() => void save()} style={{ marginTop: 20 }} />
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
          {waiting.length ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginTop: 24 }}>
              <Text style={[styles.small, { color: p.muted, flex: 1 }]} accessibilityLiveRegion="polite">
                {t("captureWaiting", { n: waiting.length })}
              </Text>
              <Button title={t("captureSendNow")} kind="secondary" busy={sending} onPress={() => void sendNow()} />
            </View>
          ) : null}
          {failed.map((item) => (
            <View key={item.key} style={{ marginTop: 16, padding: 14, borderRadius: 12, backgroundColor: p.card }}>
              <Text style={[styles.text, { color: p.text }]} numberOfLines={2}>
                {item.title.trim() || item.text.trim() || (item.mode === "voice" ? t("captureVoice") : item.mode === "photo" ? t("capturePhoto") : t("captureNewNote"))}
              </Text>
              <Text style={[styles.small, { color: p.muted, marginTop: 4 }]}>
                {t("captureNotSent", { target: item.target.name, error: item.failed?.error || t("widgetServerError", { status: item.failed?.status ?? 0 }) })}
              </Text>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10, marginTop: 12 }}>
                <Button
                  title={t("captureElsewhere")}
                  kind="secondary"
                  disabled={!choices?.length}
                  onPress={() => {
                    setQuery("");
                    setMoving((key) => (key === item.key ? null : item.key));
                  }}
                />
                <Button title={t("captureDiscard")} kind="danger" onPress={() => discard(item)} />
              </View>
              {moving === item.key && choices?.length ? targetList(item.target) : null}
            </View>
          ))}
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
