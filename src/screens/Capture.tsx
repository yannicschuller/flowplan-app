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
// order, once the app is online (src/native/capture-queue.ts). A photo or
// voice memo is kept there while it is on its way, too. The sheet
// shows how many wait, and the refused ones with "Save elsewhere" and
// "Discard". "Save to" opens offline with the targets loaded last.
//
// What is typed and not saved is kept as a draft per profile (src/capture-
// kept.ts) and there again when the sheet opens next – not in a capture that
// brings its own text or target. After Save the form is empty again, the
// confirmation stands at the top, above the keyboard.
//
// flowplan#1119: the text field is folded into "+ Text" under the title
// until opened (src/screens/CaptureText.tsx); the device remembers it open.
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { Alert, AppState, Linking, Modal, Platform, Pressable, ScrollView, Switch, Text, TextInput, useWindowDimensions, View } from "react-native";
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from "expo-audio";
import * as ImagePicker from "expo-image-picker";
import { donateShortcut } from "../../modules/flowplan-native/src";
import { locale, t } from "../i18n";
import { localDay } from "../summary";
import { captureRequest, uploadCapture, widgetAction, widgetData } from "../widgets/api";
import { draftKey, newIdempotencyKey, type DraftKey } from "../idempotency";
import type { CaptureRequest } from "../navigation";
import { connection, refreshSuite, timeZone } from "../native/suite";
import { onStopRecording, setRecording } from "../native/activities";
import { systemScreen } from "../native/sheets";
import { Button, ListNote, SheetBody, styles, UploadBar, useAnnounced, useOpened, usePalette } from "../ui";
import { modalAnimation } from "../motion";
import { useMotion } from "../native/motion";
import { detailOf } from "../upload";
import { formatWhen } from "../admin";
import { captureEntries, captureTargets, entrySearch, matchingTargets, MAX_TARGETS, NO_ENTRIES, searchSettled, targetChoices, targetMatches, withoutTarget, type CaptureEntry, type CaptureTarget, type FoundEntries } from "../capture";
import { captureKind, captureParse, draftChips, dueSwitch, PARSE_DELAY, parserMissing, sameTarget, settledTarget, shorthandApplies, type CaptureDraft, type DueSwitch } from "../capture-draft";
import { LOW_WINDOW } from "../safe-areas";
import { store } from "../store";
import { CaptureText } from "./CaptureText";
import { Heading, SheetHeader } from "./SheetHeader";
import { CaptureProperties, Reveal, SearchField } from "./CaptureProperties";
import { captureExtras, movedExtras, numberInvalid, offersProperties, skippedOf, type CaptureProperty, type TemplateChoice } from "../capture-fields";
import { entryRefused, failedOf, outcomeOf, queueable, waitingOf, type QueuedCapture, type QueuedFile, type SentCapture } from "../capture-queue";
import { keptEmpty, type KeptCapture } from "../capture-kept";
import { cachedTargets, cacheTargets, captureQueue, dropKept, keepCapture, keptCaptures, knownOffline } from "../native/capture-queue";

// `rowId`: an existing entry (flowplan#1930, kind "entry") of the database `id`.
type Target = { id: string; name: string; kind?: string; rowId?: string };
type Choice = CaptureTarget & { inbox?: boolean };
// As kept for the next time, and in the queue.
const placeOf = ({ id, name, kind, rowId }: Target) => ({ id, name, kind: kind || "", ...(rowId ? { rowId } : {}) });

// The new record's properties and template, and the target they are for.
type Extras = { place: string; properties: CaptureProperty[]; template: TemplateChoice };
const placeKey = (target: { id: string; rowId?: string } | null) => (target ? `${target.id}/${target.rowId ?? ""}` : "");
// Typed, not a photo or voice memo.
const typedMode = (request: CaptureRequest | null) => request?.mode === "note" || request?.mode === "task";
// One filling of the form: its draft's id, and whether it was emptied (saved
// or discarded) since the sheet opened.
type Session = { request: CaptureRequest; profile: string | null; id: string; emptied: boolean };
const NO_EXTRAS: Extras = { place: "", properties: [], template: undefined };
// A scan from a page does not know the page's name.
const notSent = ({ target, failed }: QueuedCapture) => {
  const error = failed?.error || t("widgetServerError", { status: failed?.status ?? 0 });
  return target.name ? t("captureNotSent", { target: target.name, error }) : t("captureFailed", { error });
};
// What a capture on this device is called in the list.
const nameOf = (item: QueuedCapture) =>
  item.title.trim() || item.text.trim() || (item.mode === "voice" ? t("captureVoice") : item.mode === "photo" ? t("capturePhoto") : (item.mode === "import" && item.file?.name) || t("captureNewNote"));
const saidIn = (item: QueuedCapture) => [nameOf(item), item.title.trim() && item.text.trim()].filter(Boolean).join("\n").slice(0, 200);
// Under "Saved to …": the properties that were not taken.
const withSkipped = (text: string, names: string[]) => (names.length ? `${text}\n${t("captureSkipped", { names: names.join(", ") })}` : text);

export function Capture({ request, registrations, onClose, onDismiss, onOpen }: { request: CaptureRequest | null; registrations: number; onClose: () => void; onDismiss: () => void; onOpen: (path: string) => void }) {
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
  const place = placeKey(target);
  const { properties, template } = extras.place === place ? extras : NO_EXTRAS;
  const setProperties = (next: CaptureProperty[]) => setExtras({ place, properties: next, template });
  const setTemplate = (next: TemplateChoice) => setExtras({ place, properties, template: next });
  useEffect(() => setExtras((now) => (now.place === place ? now : NO_EXTRAS)), [place]);
  const [recordingSince, setRecordingSince] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  // What actually went wrong, under a failure (src/upload.ts).
  const [detail, setDetail] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  // The message says that it worked.
  const [good, setGood] = useState(false);
  // One save at a time, released once the emptied form is on the screen: a
  // second tap would make a second record.
  const saving = useRef(false);
  const [attempts, setAttempts] = useState(0);
  useEffect(() => {
    saving.current = false;
  }, [attempts]);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const content = useRef<ComponentRef<typeof View>>(null);
  const titleField = useRef<ComponentRef<typeof TextInput>>(null);
  const focusTitle = () => setTimeout(() => titleField.current?.focus(), 50);
  const reveal = useCallback((view: ComponentRef<typeof View>) => {
    if (content.current) view.measureLayout(content.current, (_x, y) => scroll.current?.scrollTo({ y: Math.max(0, y - 8) }));
  }, []);
  // "Save to" stands near the top: its search moves there only where little
  // is left above the keyboard (landscape).
  const { height } = useWindowDimensions();
  const low = Platform.OS === "android" && height < LOW_WINDOW;
  const [searching, setSearching] = useState(false);
  const inSheet = useMemo(() => ({ reveal, searching: setSearching }), [reveal]);
  const inTargets = useMemo(() => ({ reveal: low ? reveal : () => {}, searching: setSearching }), [low, reveal]);
  // The title has the keyboard at once only when the target is known: else
  // the sheet would jump past the list of targets that opens by itself.
  const knowsTarget = useMemo(() => !!request && (!!request.target || !!store.captureTarget()), [request]);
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
  // Whether the captures waiting are listed, each with "Discard".
  const [listed, setListed] = useState(false);
  // The file on its way and how far it is, and the one this sheet sends
  // itself: as long as its message is about it. With the next capture, or
  // opened anew, it stands with those waiting.
  const [uploading, setUploading] = useState<{ key: string; percent: number } | null>(null);
  const [direct, setDirect] = useState<string | null>(null);
  const about = useRef<string | null>(null);
  const showUpload = useCallback((key: string | null) => setDirect((about.current = key)), []);
  const sendingFile = useRef(false);
  const profile = request ? store.profiles().active : null;

  // The draft of what is typed now.
  const session = useRef<Session | null>(null);
  const form = useRef<Omit<KeptCapture, "id">>({ title: "", text: "", asTask: false, target: null, properties: [], template: undefined });
  form.current = { title, text, asTask, target: target ? placeOf(target) : null, properties, template };
  const keepDraft = useCallback(() => {
    const now = session.current;
    if (now?.profile && typedMode(now.request)) keepCapture(now.profile, { ...form.current, id: now.id });
  }, []);
  // A moment after the last change (the app may be killed), and on leaving it.
  useEffect(() => {
    if (!request) return;
    const timer = setTimeout(keepDraft, 500);
    return () => clearTimeout(timer);
  }, [request, title, text, asTask, target, extras, keepDraft]);
  useEffect(() => {
    const leaving = AppState.addEventListener("change", (state) => state !== "active" && keepDraft());
    return () => leaving.remove();
  }, [keepDraft]);

  // Refused with the device token of before, or none there yet: the page is
  // just registering this device (every start of the app, a profile switch).
  // Asked again with the new token, unless something is under way (P-07).
  const refused = useRef(false);
  const [retry, setRetry] = useState(0);
  const underWay = useRef(false);
  underWay.current = busy || !!direct || !!recordingSince;
  const askAgain = useCallback(() => {
    if (refused.current && !chose.current && !underWay.current && connection()) setRetry((value) => value + 1);
  }, []);
  useEffect(askAgain, [registrations, askAgain]);

  // The target: the widget's; else where the sheet saved last (at once, also
  // offline), else the person's capture default. The choices load alongside.
  useEffect(() => {
    if (!request) return;
    const active = store.profiles().active;
    // Back from the app lock: the same form. Else the last draft, unless the
    // capture brings a text or target of its own.
    const before = session.current?.request === request && session.current.profile === active ? session.current : null;
    const drafts = active && typedMode(request) ? keptCaptures(active) : [];
    const kept = (before ? drafts.find((each) => each.id === before.id) : request.text || request.target ? null : drafts[0]) ?? null;
    session.current = before ?? { request, profile: active, id: kept?.id ?? newIdempotencyKey(), emptied: false };
    setTitle(kept ? kept.title : before?.emptied ? "" : (request.text ?? ""));
    setText(kept?.text ?? "");
    setExtras(kept ? { place: placeKey(kept.target), properties: kept.properties, template: kept.template } : NO_EXTRAS);
    // Behind the lock a memo went on, or was stopped from the Live Activity
    // and saved or refused: its target, key and message stay.
    const going = !!before && (underWay.current || good || (!!saveKey.current && !refused.current));
    if (!going) {
      setGood(false);
      setMessage("");
      setDetail("");
      setSaved(null);
    }
    if (!before) {
      showUpload(null);
      saveKey.current = null;
      queued.current = null;
      started.current = false;
    }
    setDue({ on: request.mode === "task", auto: false });
    setAsTask(kept ? kept.asTask : request.mode === "task");
    setParses(true);
    setDraft(null);
    setChoices(null);
    setPicking(false);
    setQuery("");
    setFound(NO_ENTRIES);
    setChoosing(false);
    chose.current = false;
    setMoving(null);
    setListed(false);
    const same = going ? form.current.target : null;
    const remembered = kept?.target ?? same ?? (request.target ? null : store.captureTarget());
    setTarget(remembered);
    if (kept && !before) setMessage(t("captureDraft"));
    const target = connection();
    refused.current = !target;
    if (!target) {
      setGood(false);
      setMessage(t("widgetSignIn"));
      return keepDraft;
    }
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
    // The session ended, or only this token: is there a newer one already?
    const signedOut = () => {
      refused.current = true;
      if (connection()?.token !== target.token) askAgain();
    };
    // Whether the instance reads the shorthand (flowplan#1120): asked once.
    if (request.mode === "note" || request.mode === "task")
      void captureParse(target, "-", localDay()).then((result) => {
        if (current && parserMissing(result)) setParses(false);
      });
    if (!remembered)
      void widgetData(target, [{ id: "capture", kind: "capture", config: request.target ? { targetId: request.target } : {} }], { today: localDay(), zone: timeZone() }).then((result) => {
        if (!current) return;
        if (!result.ok && "signedOut" in result) signedOut();
        const answer = result.ok ? result.value.get("capture") : null;
        const data = answer?.ok ? (answer.data.target as { id?: string; name?: string; kind?: string } | null) : null;
        if (data?.id) {
          const found = { id: data.id, name: data.name || "", kind: data.kind || "" };
          setTarget((chosen) => chosen ?? { id: found.id, name: found.name, ...(found.kind ? { kind: found.kind } : {}) });
          if (!knowsTarget && !chose.current) focusTitle();
          if (profile && !request.target) cacheTargets(profile, { ...cachedTargets(profile), fallback: found });
          return;
        }
        // Offline: the widget's target or the capture default as known from before.
        const known = result.ok ? null : request.target ? cache.choices.find((choice) => choice.id === request.target) : (cache.fallback ?? cache.choices[0]);
        if (known) setTarget((chosen) => chosen ?? { id: known.id, name: known.name, ...(known.kind ? { kind: known.kind } : {}) });
        else if (result.ok) {
          noDefault = true;
          askTarget();
        } else setMessage(t("signedOut" in result ? "widgetSignIn" : "widgetOffline"));
      });
    void captureTargets(target).then((result) => {
      if (!current) return;
      if (!result.ok) {
        if ("signedOut" in result) signedOut();
        // Not loaded: the ones from last time, if any. An instance from
        // before the list (404) has only the default.
        list ??= "status" in result && result.status === 404 ? [] : null;
        return askTarget();
      }
      const loaded = targetChoices(result.value);
      list = loaded;
      setChoices(loaded);
      if (profile) cacheTargets(profile, { ...cachedTargets(profile), choices: loaded });
      if (remembered && !same) setTarget((chosen) => settledTarget(chosen, remembered, loaded));
      else setTarget((chosen) => (chosen && !chosen.kind ? { ...chosen, kind: loaded.find((choice) => choice.id === chosen.id)?.kind } : chosen));
      askTarget();
    });
    return () => {
      current = false;
      // Closed (Close, Android's back, the app lock): what was typed stays.
      keepDraft();
    };
  }, [request, retry]);

  // The captures waiting on this device; the one kept here arrived: "Saved to".
  useEffect(() => {
    if (!profile) return setQueue([]);
    let current = true;
    const became = (items: QueuedCapture[], sent: SentCapture[]) => {
      setQueue(items);
      const arrived = queued.current && sent.find((each) => each.key === queued.current?.key);
      if (arrived && queued.current) {
        const name = queued.current.name;
        queued.current = null;
        setDetail("");
        setSaved(arrived.url || null);
        setGood(true);
        setMessage(withSkipped(t("captureSaved", { target: name }), arrived.skipped ?? []));
      }
      // Refused on the way (e.g. the target is gone): shown below with its choices.
      const refused = queued.current && items.find((each) => each.key === queued.current?.key && each.failed);
      if (refused) {
        queued.current = null;
        setGood(false);
        setMessage(notSent(refused));
      }
    };
    // Kept here, and gone from the queue behind the app lock: it was sent.
    const key = queued.current?.key;
    void captureQueue.items(profile).then((items) => current && became(items, key && !items.some((each) => each.key === key) ? [{ key }] : []));
    const remove = captureQueue.onChange((changed, items, sent) => {
      if (changed === profile) became(items, sent);
    });
    const still = captureQueue.onProgress((changed, key, percent) => {
      if (changed === profile) setUploading((now) => (percent !== null ? { key, percent } : now?.key === key ? null : now));
    });
    return () => {
      current = false;
      remove();
      still();
      setUploading(null);
    };
  }, [profile]);
  const waiting = waitingOf(queue).filter((item) => item.key !== direct);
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
  const shorthand = chips.length ? `${t("captureShorthand")}: ${chips.map((chip) => chip.spoken ?? chip.label).join(", ")}` : "";
  // Said when they appear: what the instance read from the title, the message,
  // the captures waiting and the start of a recording (its end is the message
  // "Uploading").
  const opened = useOpened(request);
  useAnnounced(opened && shorthand);
  useAnnounced(opened && message);
  useAnnounced(opened && !!waiting.length && t("captureWaiting", { n: waiting.length }));
  useAnnounced(opened && !!recordingSince && t("recording"));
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
  const left = useMemo(() => matchingTargets(choices ?? [], query).length - MAX_TARGETS, [choices, query]);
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
      if (dropped.length) setGood(false);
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
      focusTitle();
    }
  };

  // Typed again: the confirmation is about the one before.
  const edit = (change: () => void) => {
    change();
    if (!good) return;
    setGood(false);
    setMessage("");
    setSaved(null);
  };
  // An empty form for the next one; the target stays.
  const emptyForm = () => {
    if (session.current) session.current = { ...session.current, id: newIdempotencyKey(), emptied: true };
    setTitle("");
    setText("");
    setExtras(NO_EXTRAS);
    setDraft(null);
    setDue({ on: mode === "task", auto: false });
    setAsTask(mode === "task");
    scroll.current?.scrollTo({ y: 0 });
  };
  // Saved, or waiting in the queue: its draft goes. What was typed meanwhile
  // stays in the form, as the next one.
  const settled = (sent: Session | null, was: Omit<KeptCapture, "id">) => {
    saveKey.current = null;
    if (sent?.profile) dropKept(sent.profile, sent.id);
    if (!sent || session.current?.id !== sent.id) return;
    if (form.current.title === was.title && form.current.text === was.text) emptyForm();
    else session.current = { ...session.current, id: newIdempotencyKey(), emptied: true };
  };
  const discardDraft = () =>
    Alert.alert(t("captureDraftDiscardAsk"), undefined, [
      { text: t("cancel"), style: "cancel" },
      {
        text: t("captureDiscard"),
        style: "destructive",
        onPress: () => {
          const now = session.current;
          if (now?.profile) dropKept(now.profile, now.id);
          saveKey.current = null;
          showUpload(null);
          setMessage("");
          setDetail("");
          setSaved(null);
          emptyForm();
        },
      },
    ]);

  const finish = useCallback((url: string | undefined, name: string, skipped: string[] = []) => {
    setSaved(url || null);
    setGood(true);
    setMessage(withSkipped(t("captureSaved", { target: name }), skipped));
    void refreshSuite({ force: true });
  }, []);

  // Keeps the capture on this device (flowplan#1042) with the key Save
  // sent and the day, zone and language of now; false when it cannot wait
  // (the queue is full).
  const queuedOf = (item: Omit<QueuedCapture, "key" | "at" | "target" | "today" | "zone" | "locale">, target: Target, key: string): QueuedCapture => ({
    ...item,
    key,
    at: Date.now(),
    target: placeOf(target),
    today: localDay(),
    zone: timeZone(),
    locale: locale(),
  });
  // `tried`: it was sent just now, and its turn comes again later.
  const keep = async (item: Parameters<typeof queuedOf>[0], key: string, tried = false) => {
    if (!profile || !target) return false;
    const kept = await captureQueue.add(profile, queuedOf(item, target, key)).catch(() => false);
    if (!kept) return false;
    showUpload(null);
    queued.current = { key, name: target.name };
    if (!request?.target) store.setCaptureTarget(placeOf(target));
    setSaved(null);
    setDetail("");
    setGood(true);
    setMessage(t("captureQueued"));
    // Older captures still wait: this one goes after them, now if it can.
    if (!knownOffline() && !tried) void captureQueue.flush(profile);
    return true;
  };
  // Without a connection, or behind captures still waiting: into the queue at once.
  const keepFirst = () => knownOffline() || captureQueue.behind(queueNow.current);

  const sendNow = async () => {
    if (!profile) return;
    setSending(true);
    await captureQueue.flush(profile).catch(() => {});
    setSending(false);
  };

  const discard = (item: QueuedCapture) =>
    // With its text: two of the same name are told apart by it. One on its way
    // may have arrived already, whatever the bar says.
    Alert.alert(t(item.failed ? "captureDiscardAsk" : uploading?.key === item.key ? "captureSendingDiscardAsk" : "captureWaitingDiscardAsk"), saidIn(item), [
      { text: t("cancel"), style: "cancel" },
      {
        text: t("captureDiscard"),
        style: "destructive",
        onPress: () => {
          if (!profile) return;
          // The message says that this one will be sent.
          if (queued.current?.key === item.key) {
            queued.current = null;
            setGood(false);
            setMessage("");
          }
          void captureQueue.discard(profile, item.key);
        },
      },
    ]);

  const save = async () => {
    const target_ = connection();
    if (saving.current || !target_ || !target || !(title.trim() || text.trim()) || properties.some(numberInvalid)) return;
    saving.current = true;
    try {
      await saveTo(target_, target);
    } finally {
      setBusy(false);
      setAttempts((value) => value + 1);
    }
  };
  const saveTo = async (target_: NonNullable<ReturnType<typeof connection>>, target: Target) => {
    const sent = session.current;
    const was = form.current;
    showUpload(null);
    setBusy(true);
    setGood(false);
    setMessage("");
    setDetail("");
    setSaved(null);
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
    if (keepFirst() && (await keep(item, saveKey.current.key))) return settled(sent, was);
    const result = await widgetAction<{ url?: string; skipped?: unknown }>(target_, capture.action, capture.body, undefined, saveKey.current.key);
    // No answer: kept on the device, sent when online. An entry that is gone:
    // kept as refused, with "Save elsewhere" (flowplan#1930).
    if (!result.ok && (queueable(result) || entryRefused(target, result)) && (await keep(item, saveKey.current.key))) return settled(sent, was);
    if (result.ok) {
      settled(sent, was);
      donateShortcut("note");
      if (!request?.target) store.setCaptureTarget(placeOf(target));
      finish(result.value.url, target.name, skippedOf(result.value));
    } else {
      setMessage(t("captureFailed", { error: "error" in result ? result.error || t("widgetOffline") : t("widgetSignIn") }));
      setDetail(detailOf(result));
    }
  };

  const fileItem = (type: "photo" | "voice", file: QueuedFile) => ({ mode: type, title: title.trim(), text: "", dueToday: false, file });
  const upload = async (type: "photo" | "voice", file: { uri: string; name: string; type: string }) => {
    const target_ = connection();
    if (!target) return;
    // Signed out meanwhile, or the one before is still on its way: this one
    // waits on the device.
    if (saving.current || sendingFile.current || !target_) {
      if (!(await keep(fileItem(type, file), newIdempotencyKey()))) refuse(t("captureFailed", { error: t(target_ ? "widgetOffline" : "widgetSignIn") }));
      return;
    }
    saving.current = sendingFile.current = true;
    // Once: what is saved after that has the sheet to itself.
    let held = true;
    const release = () => {
      if (!held) return;
      held = false;
      setBusy(false);
      setAttempts((value) => value + 1);
    };
    try {
      await uploadTo(target_, target, type, file, release);
    } finally {
      sendingFile.current = false;
      release();
    }
  };
  const uploadTo = async (target_: NonNullable<ReturnType<typeof connection>>, target: Target, type: "photo" | "voice", file: { uri: string; name: string; type: string }, release: () => void) => {
    setBusy(true);
    setGood(false);
    setSaved(null);
    setMessage(t("uploading"));
    setDetail("");
    const input = { targetId: target.id, ...(target.rowId ? { rowId: target.rowId } : {}), type, title: title.trim() || undefined, file };
    // Its own key: the sheet may be closed and opened for something else
    // before the answer is there, and the memo must still be kept.
    const { key } = (saveKey.current = draftKey(saveKey.current, JSON.stringify(["capture.upload", input])));
    const item = fileItem(type, file);
    if (keepFirst() && (await keep(item, key))) return;
    // Kept on the device while it is on its way: that may take minutes, and
    // the app may end before it does. The sheet is free for the next capture
    // then. Only without room there it goes as it is.
    showUpload(key);
    const kept = profile ? await captureQueue.sendNow(profile, queuedOf(item, target, key), release) : null;
    const shown = about.current === key;
    if (shown) showUpload(null);
    const result = kept ?? (await uploadCapture(target_, input, undefined, key));
    // (A note saved meanwhile has its own.)
    if (result.ok && saveKey.current?.key === key) saveKey.current = null;
    // The message is about another capture by now: this one arrived, or
    // stands in the queue as waiting or refused.
    if (kept && !shown) return void (kept.ok && refreshSuite({ force: true }));
    if (!result.ok && (kept ? outcomeOf(kept) !== "refused" : queueable(result)) && (await keep(item, key, !!kept))) return;
    if (result.ok) {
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

  // Why there is no recording or photo, in place of what was saved before.
  const refuse = useCallback((text: string) => {
    showUpload(null);
    setGood(false);
    setSaved(null);
    setDetail("");
    setMessage(text);
  }, []);
  const record = useCallback(async () => {
    const permission = await requestRecordingPermissionsAsync();
    if (!permission.granted) return refuse(t("micDenied"));
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, allowsBackgroundRecording: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
    } catch {
      // Android keeps what is prepared, and refuses every try after it.
      await recorder.stop().catch(() => {});
      return refuse(t("recordFailed"));
    }
    setMessage((now) => (now === t("micDenied") || now === t("recordFailed") ? "" : now));
    const since = Date.now();
    setRecordingSince(since);
    setRecording(since);
    donateShortcut("voice");
  }, [recorder, refuse]);

  // "Stop" in the Live Activity or the notification.
  useEffect(() => {
    onStopRecording(recordingSince ? () => void stop() : null);
    return () => onStopRecording(null);
  }, [recordingSince, stop]);

  // Siri / the control "Voice memo": recording starts at once; one that
  // runs goes on.
  useEffect(() => {
    if (request?.mode === "voice" && request.record && target && !started.current) {
      started.current = true;
      if (!recordingSince) void record();
    }
  }, [request, target, record]);

  // ---- Photo ----
  const photo = async (camera: boolean) => {
    if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) return refuse(t("cameraDenied"));
    const result = await systemScreen(() =>
      camera ? ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.8 }) : ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.8 }),
    );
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
    <View style={{ marginTop: 10, marginBottom: 12 }}>
      <Reveal.Provider value={inTargets}>
        {/* Opened by itself: first the list, without the keyboard over it. */}
        <SearchField value={query} onChangeText={setQuery} label={t("scanSearch")} placeholder={t("scanSearch")} autoFocus={!choosing || !!moving} hits={shown} />
      </Reveal.Provider>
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
            {sameTarget(current, choice) ? <Text aria-hidden style={{ color: p.brand, fontSize: 18 }}>✓</Text> : null}
          </Pressable>
        ))}
      </View>
      {left > 0 ? <ListNote text={t("captureMore", { n: left })} /> : null}
      {shown.length || !searchSettled(found, query) ? null : <ListNote said text={t(found.failed ? "widgetOffline" : "captureNothingFound")} />}
    </View>
  );

  const heading = { note: t("captureNewNote"), task: t("captureNewTask"), voice: t("captureVoice"), photo: t("capturePhoto") }[kind];
  const input = [styles.input, { color: p.text, borderColor: p.fieldLine, backgroundColor: p.card }];
  return (
    <Modal visible={!!request} animationType={modalAnimation(motion)} presentationStyle="pageSheet" onRequestClose={close} onDismiss={onDismiss}>
      <SheetBody style={{ backgroundColor: p.background }}>
        <Heading searching={searching}>
          <SheetHeader title={heading} out="close" onOut={close} />
          {/* Above the keyboard, whatever is scrolled. */}
          {message ? (
            <View style={{ marginTop: 12, marginHorizontal: 20, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 12, borderWidth: 1, borderColor: good ? p.brand : p.line, backgroundColor: p.card }}>
              <Text style={[styles.text, { color: good ? p.text : p.muted, fontWeight: good ? "600" : "400" }]} accessibilityLabel={message}>
                {good ? `✓ ${message}` : message}
              </Text>
              {uploading && uploading.key === direct ? <UploadBar percent={uploading.percent} /> : null}
              {detail && !busy ? (
                <Text style={[styles.small, { color: p.muted, marginTop: 6 }]} selectable>
                  {t("errorDetails", { detail })}
                </Text>
              ) : null}
              {message === t("micDenied") || message === t("cameraDenied") ? (
                <Button title={t("systemSettings")} kind="secondary" onPress={() => void Linking.openSettings()} style={{ marginTop: 10 }} />
              ) : null}
              {saved ? (
                <Button
                  title={t("openPage")}
                  kind="secondary"
                  onPress={() => {
                    onOpen(saved);
                    onClose();
                  }}
                  style={{ marginTop: 10 }}
                />
              ) : null}
            </View>
          ) : null}
        </Heading>
        <ScrollView ref={scroll} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 20 }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
          <Reveal.Provider value={inSheet}>
            <View ref={content} collapsable={false}>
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
                  accessibilityLabel={`${t("configTarget")}: ${target?.name ?? "–"}`}
                  style={{ minHeight: 44, justifyContent: "center" }}
                >
                  <Text style={[styles.small, { color: choices?.length ? p.brand : p.muted }]}>{`${t("configTarget")}: ${target?.name ?? "–"}${choices?.length ? (picking ? " ▴" : " ▾") : ""}`}</Text>
                </Pressable>
              ) : null}
              {picking && !moving && choices?.length ? targetList(target) : null}
              {mode === "note" || mode === "task" ? (
                <>
                  <TextInput
                    ref={titleField}
                    value={title}
                    onChangeText={(next) => edit(() => setTitle(next))}
                    placeholder={t("captureTitleField")}
                    placeholderTextColor={p.muted}
                    autoFocus={knowsTarget}
                    style={[...input, { marginTop: 6 }]}
                    accessibilityLabel={t("captureTitleField")}
                    returnKeyType="next"
                  />
                  {chips.length ? (
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 }} accessible accessibilityLabel={shorthand}>
                      {chips.map((chip, index) => (
                        <View key={`${chip.kind}-${index}`} style={{ borderRadius: 999, borderWidth: 1, borderColor: p.line, backgroundColor: p.card, paddingHorizontal: 10, paddingVertical: 4 }}>
                          <Text style={[styles.small, { color: p.text }]}>{chip.label}</Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                  <CaptureText value={text} onChangeText={(next) => edit(() => setText(next))} style={input} minHeight={120} reset={request} />
                  {target && offersProperties(target) ? <CaptureProperties targetId={target.id} database={target.kind === "database"} properties={properties} onChange={setProperties} template={template} onTemplate={setTemplate} /> : null}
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
                  {keptEmpty({ title, text, properties, template }) ? null : <Button title={t("captureDraftDiscard")} kind="danger" disabled={busy} onPress={discardDraft} style={{ marginTop: 10 }} />}
                </>
              ) : null}
              {mode === "voice" ? (
                <View style={{ alignItems: "center", marginTop: 32 }}>
                  <Text style={{ fontSize: 44, fontWeight: "700", color: recordingSince ? "#e5484d" : p.muted, fontVariant: ["tabular-nums"] }}>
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
              {waiting.length ? (
                <View style={{ marginTop: 24 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                    <Pressable onPress={() => setListed((open) => !open)} accessibilityRole="button" accessibilityState={{ expanded: listed }} accessibilityLabel={t("captureWaiting", { n: waiting.length })} style={{ flex: 1, minHeight: 44, justifyContent: "center" }}>
                      <Text style={[styles.small, { color: p.brand }]}>{`${t("captureWaiting", { n: waiting.length })}${listed ? " ▴" : " ▾"}`}</Text>
                    </Pressable>
                    <Button title={t("captureSendNow")} kind="secondary" busy={sending} onPress={() => void sendNow()} />
                  </View>
                  {uploading && uploading.key !== direct ? <UploadBar percent={uploading.percent} /> : null}
                  {listed
                    ? waiting.map((item) => (
                        <View key={item.key} style={{ marginTop: 10, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12, backgroundColor: p.card, flexDirection: "row", alignItems: "center", gap: 12 }}>
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.text, { color: p.text }]} numberOfLines={2}>
                              {nameOf(item)}
                            </Text>
                            <Text style={[styles.small, { color: p.muted, marginTop: 2 }]} numberOfLines={1}>
                              {/* The time first: a long name of the target is cut off behind it. */}
                              {[item.at ? formatWhen(item.at, Date.now(), locale()) : "", item.target.name].filter(Boolean).join(" · ")}
                            </Text>
                          </View>
                          <Button title={t("captureDiscard")} accessibilityLabel={`${t("captureDiscard")}: ${nameOf(item)}`} kind="danger" onPress={() => discard(item)} />
                        </View>
                      ))
                    : null}
                </View>
              ) : null}
              {failed.map((item) => (
                <View key={item.key} style={{ marginTop: 16, padding: 14, borderRadius: 12, backgroundColor: p.card }}>
                  <Text style={[styles.text, { color: p.text }]} numberOfLines={2}>
                    {nameOf(item)}
                  </Text>
                  <Text style={[styles.small, { color: p.muted, marginTop: 4 }]}>
                    {notSent(item)}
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
            </View>
          </Reveal.Provider>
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
