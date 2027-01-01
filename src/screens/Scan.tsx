// The document scanner (iPhone, iPad, Android): from the page's "Scan document"
// (its page is the target, the camera opens at once) or from a link
// (flowplan://scan, Shortcuts) with the choice where to: the inbox, a page
// or a database. The camera finds the pages, Vision reads the text; the PDF
// goes to the instance with that text (lib/mobile-capture.ts), at the end of
// a page or as a new record. A scan with its target given (the page's)
// shows no sheet of its own: the camera opens over the page, whose editor
// then shows the new PDF; a small line over the page says what happens in
// between, and a failure is reported. Every scan is kept on the device
// until the instance has it (src/capture-queue.ts): nobody scans twenty
// pages again because of the line. On Android ML Kit (Google Play services)
// scans and reads; without Play services the entry says so and offers to add
// a PDF or photo as a file instead (scanMode).
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Animated, Linking, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { File } from "expo-file-system";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { pickDocument, scanDocument, scannerAvailable, scannerModule, type PickedFile } from "../../modules/flowplan-capture/src";
import {
  captureTargets,
  matchingTargets,
  MAX_TARGETS,
  scanLanguages,
  scanMode,
  scannerRefused,
  scansAtOnce,
  scanTitle,
  targetChoices,
  type CaptureTarget,
  type NoScan,
  type ScanRequest,
} from "../capture";
import { ENTRY_KIND } from "../capture-draft";
import { outcomeOf, sendCapture, type QueuedCapture } from "../capture-queue";
import { locale, t } from "../i18n";
import { newIdempotencyKey } from "../idempotency";
import { haptic } from "../native/actions";
import { captureQueue } from "../native/capture-queue";
import { systemScreen } from "../native/sheets";
import { connection, timeZone } from "../native/suite";
import { store } from "../store";
import { localDay } from "../summary";
import { percentOf } from "../time-limit";
import { Button, ListNote, SheetBody, styles, UploadBar, useAndroidKeyboard, useAnnounced, useIosKeyboard, useOpened, usePalette } from "../ui";
import { fadeDuration, modalAnimation } from "../motion";
import { keyboardSpace } from "../safe-areas";
import { useMotion } from "../native/motion";
import { detailOf } from "../upload";
import { Heading, SheetHeader } from "./SheetHeader";
import type { Connection } from "../widgets/api";

type Choice = CaptureTarget & { inbox?: boolean };
// A finished scan (or the file picked instead) with where it goes and the
// sheet it was made in, none for a page's.
type Taken = { item: QueuedCapture; from: Connection; profile: string | null; sheet: ScanRequest | null };

const mode = () => scanMode(Platform.OS, scannerModule(), scannerAvailable());

export function Scan({ request, hidden = false, onClose: closed, onDismiss, onOpen }: { request: ScanRequest | null; hidden?: boolean; onClose: () => void; onDismiss: () => void; onOpen: (path: string) => void }) {
  const p = usePalette();
  const motion = useMotion();
  const [choices, setChoices] = useState<Choice[] | null>(null);
  const [target, setTarget] = useState<Choice | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<"" | "scanning" | "saving">("");
  const [message, setMessage] = useState("");
  // What actually went wrong, under a failure (src/upload.ts).
  const [detail, setDetail] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  // Android without Google Play services, an iPhone whose camera is off for
  // Flowplan: why, and a file instead of a scan.
  const [explain, setExplain] = useState<NoScan | null>(null);
  // The scan that was not taken; `kept`: it is in the queue.
  const [failed, setFailed] = useState<(Taken & { kept: boolean }) | null>(null);
  // The scan between the camera and the instance: its text is read (no
  // percent yet), then it is uploaded.
  const [under, setUnder] = useState<{ key: string; percent: number | null; sheet: ScanRequest | null } | null>(null);
  const started = useRef<ScanRequest | null>(null);
  const direct = scansAtOnce(request);
  // Without a sheet, messages come as an alert; a failure's detail under it.
  const report = (text: string, why = "") => {
    if (direct) return Alert.alert(t("scanHeading"), why ? `${text}\n\n${t("errorDetails", { detail: why })}` : text);
    setMessage(text);
    setDetail(why);
  };

  // A fresh start for every request; the targets only when there is a
  // choice. The same one, back from behind the app lock or a call, goes on.
  const shownFor = useRef<ScanRequest | null>(null);
  useEffect(() => {
    if (!request || shownFor.current === request) return;
    shownFor.current = request;
    setQuery("");
    setMessage("");
    setDetail("");
    setSaved(null);
    setFailed(null);
    setBusy("");
    setChoices(null);
    setTarget(request.target ? { id: request.target, name: "", kind: "" } : null);
    const now = mode();
    setExplain(now === "explain" ? "scanNeedsPlayServices" : null);
    if (now === "none") return setMessage(t("scanUnavailable"));
    const target_ = connection();
    if (!target_) return setMessage(t("widgetSignIn"));
    if (request.target) return;
    void captureTargets(target_).then((result) => {
      if (!result.ok) {
        setMessage("signedOut" in result ? t("widgetSignIn") : result.error || t("widgetOffline"));
        return setDetail(detailOf(result));
      }
      const list = targetChoices(result.value);
      setChoices(list);
      setTarget(list[0] ?? null);
      if (!list.length) setMessage(t("captureNoTarget"));
    });
  }, [request]);

  // Closed by the person: what comes after that is said over the page. (The
  // app lock and a call only hide the sheet.)
  const onClose = () => {
    const leave = () => {
      shownFor.current = null;
      closed();
    };
    if (failed && !failed.kept && !direct) discard(failed, leave);
    else leave();
  };

  // Taken: on its way. Over the page the next scan can start meanwhile.
  const take = (from: Connection, into: Choice, what: Pick<QueuedCapture, "mode" | "title" | "text" | "file">) => {
    const item: QueuedCapture = {
      ...what,
      key: newIdempotencyKey(),
      at: Date.now(),
      target: { id: into.id, name: into.name, kind: into.kind, ...(request?.rowId ? { kind: ENTRY_KIND, rowId: request.rowId } : {}) },
      dueToday: false,
      today: localDay(),
      zone: timeZone(),
      locale: locale(),
    };
    if (direct) {
      setBusy("");
      onClose();
    }
    return send({ item, from, profile: store.profiles().active, sheet: direct ? null : request });
  };

  const scan = async (into: Choice) => {
    const target_ = connection();
    if (!target_ || busy) return;
    setMessage("");
    setDetail("");
    setSaved(null);
    setBusy("scanning");
    const lang = locale();
    const title = scanTitle(lang);
    // An earlier scan may still be on its way.
    const uploading = (now: typeof under) => (now?.key ? now : null);
    const reading = () => setUnder({ key: "", percent: null, sheet: direct ? null : request });
    let result;
    try {
      result = await systemScreen(() => scanDocument(title, scanLanguages(lang), reading));
    } catch (error) {
      setUnder(uploading);
      setBusy("");
      const why = scannerRefused(error, Platform.OS);
      if (why) return offerFile(into, why);
      report(t("captureFailed", { error: (error as Error).message || "" }));
      if (direct) onClose();
      return;
    }
    setUnder(uploading);
    // Cancelled: from the page back to it, otherwise the choice stays.
    if (!result) {
      setBusy("");
      if (direct) onClose();
      return;
    }
    const { uri, name, text } = result;
    await take(target_, into, { mode: "scan", title, text, file: { uri, name, type: "application/pdf" } });
  };

  // No scan here: a PDF or photo from the file picker, to the same place.
  const importFile = async (into: Choice) => {
    const target_ = connection();
    if (!target_ || busy) {
      if (direct) onClose();
      return;
    }
    setMessage("");
    setDetail("");
    setSaved(null);
    let file;
    try {
      file = await pickFile();
    } catch (error) {
      report(t("captureFailed", { error: (error as Error).message || "" }));
      if (direct) onClose();
      return;
    }
    if (!file) {
      if (direct) onClose();
      return;
    }
    const { uri, name, type } = file;
    await take(target_, into, { mode: "import", title: name, text: "", file: { uri, name, type } });
  };

  // The sentence and the file instead: from the page as an alert, in the
  // sheet in place of "Scan".
  const offerFile = (into: Choice, why: NoScan) => {
    setExplain(why);
    if (!direct) return;
    Alert.alert(
      t("scanHeading"),
      t(why),
      [
        { text: t("cancel"), style: "cancel", onPress: onClose },
        { text: t("scanPickFile"), onPress: () => void importFile(into) },
        ...(why === "cameraDenied" ? [{ text: t("systemSettings"), onPress: toSettings }] : []),
      ],
      { cancelable: true, onDismiss: onClose },
    );
  };

  const toSettings = () => {
    void Linking.openSettings();
    if (direct) onClose();
  };

  // To the instance, into the queue first.
  const send = async (taken: Taken) => {
    const { item, from, profile, sheet } = taken;
    const { key, target: into } = item;
    const moves = (percent: number | null) => setUnder((now) => (percent !== null ? { key, percent, sheet } : now?.key === key ? null : now));
    // Whether its sheet is still open.
    const here = () => !!sheet && shownFor.current === sheet;
    if (here()) {
      setBusy("saving");
      setFailed(null);
      setMessage(t("uploading"));
      setDetail("");
    }
    moves(0);
    const still = captureQueue.onProgress((_profile, sent, percent) => {
      if (sent === key) moves(percent);
    });
    // Once the queue has it, the scanner's own file goes.
    const kept = profile ? await captureQueue.sendNow(profile, item, () => deleteFile(taken)) : null;
    still();
    // Without room in the queue it goes as it is.
    const answer = kept ?? (await sendCapture(from, item, (sent, total) => moves(percentOf(sent, total))));
    moves(null);
    if (!kept && answer.ok) deleteFile(taken);
    if (here()) setBusy("");
    if (answer.ok) {
      haptic("success");
      if (!here()) return;
      setSaved(answer.value.url ?? "");
      return setMessage(t("captureSaved", { target: choices?.some((choice) => choice.inbox && choice.id === into.id) ? t("scanInbox") : into.name }));
    }
    if (kept && outcomeOf(kept) !== "refused") {
      if (!here()) return Alert.alert(t("scanHeading"), t("captureQueued"));
      setSaved("");
      return setMessage(t("captureQueued"));
    }
    haptic("error");
    const text = [t("captureFailed", { error: "signedOut" in answer ? t("widgetSignIn") : answer.error || t("widgetOffline") }), ...(kept ? [t("scanKept")] : [])].join("\n\n");
    const why = detailOf(answer);
    if (here()) {
      setFailed({ ...taken, kept: !!kept });
      setMessage(text);
      return setDetail(why);
    }
    Alert.alert(t("scanHeading"), why ? `${text}\n\n${t("errorDetails", { detail: why })}` : text, [
      kept ? { text: t("close"), style: "cancel" } : { text: t("captureDiscard"), style: "destructive", onPress: () => deleteFile(taken) },
      { text: t("retry"), onPress: () => void again(taken) },
    ]);
  };

  // The same scan once more, with the same key; from the sheet to the target
  // chosen now.
  const again = async (taken: Taken, into?: Choice) => {
    const { item, profile } = taken;
    const target = into && into.id !== item.target.id ? { id: into.id, name: into.name, kind: into.kind } : item.target;
    if (profile) await captureQueue.retarget(profile, item.key, target).catch(() => {});
    await send({ ...taken, item: { ...item, target } });
  };

  const discard = (taken: Taken, then?: () => void) =>
    Alert.alert(t("captureDiscardAsk"), taken.item.title, [
      { text: t("cancel"), style: "cancel" },
      {
        text: t("captureDiscard"),
        style: "destructive",
        onPress: () => {
          if (taken.profile) void captureQueue.discard(taken.profile, taken.item.key).catch(() => {});
          deleteFile(taken);
          setFailed(null);
          setMessage("");
          setDetail("");
          then?.();
        },
      },
    ]);

  // From the page: the camera opens right away, once `target` is this
  // request's page and not the one of the scan before.
  useEffect(() => {
    if (!request || !direct || started.current === request || !target || target.id !== request.target) return;
    started.current = request;
    const now = mode();
    if (now === "none" || !connection()) {
      report(now === "none" ? t("scanUnavailable") : t("widgetSignIn"));
      return onClose();
    }
    if (now === "explain") return offerFile(target, "scanNeedsPlayServices");
    void scan(target);
  }, [request, target]);

  const hits = useMemo(() => matchingTargets(choices ?? [], query), [choices, query]);
  const shown = hits.slice(0, MAX_TARGETS);
  const status = busy ? t(busy === "scanning" ? "scanBusy" : "uploading") : message;
  useAnnounced(useOpened(request) && !direct && status);
  const input = [styles.input, { color: p.text, borderColor: p.fieldLine, backgroundColor: p.card }];
  const sheet = (
    <Modal visible={!!request && !direct} animationType={modalAnimation(motion)} presentationStyle="pageSheet" onRequestClose={onClose} onDismiss={onDismiss}>
      <SheetBody style={{ backgroundColor: p.background }}>
        {/* The one field here is the search. */}
        <Heading searching>
          <SheetHeader title={t("scanHeading")} out={saved === null ? "cancel" : "done"} onOut={onClose} disabled={busy === "saving"} />
        </Heading>
        <ScrollView contentContainerStyle={{ padding: 20 }} keyboardShouldPersistTaps="handled">
          <Text style={[styles.small, { color: p.muted }]}>{t(explain ?? "scanText")}</Text>
          {choices && choices.length ? (
            <>
              <Text style={[styles.label, { color: p.muted }]}>{t("scanWhere")}</Text>
              {choices.length > 8 ? (
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder={t("scanSearch")}
                  placeholderTextColor={p.muted}
                  style={[...input, { marginBottom: 10 }]}
                  accessibilityLabel={t("scanSearch")}
                  autoCorrect={false}
                  // Android, landscape: no full-screen keyboard over the hits.
                  disableFullscreenUI
                  clearButtonMode="while-editing"
                />
              ) : null}
              <View style={{ backgroundColor: p.card, borderRadius: 12, overflow: "hidden" }}>
                {shown.map((choice, index) => (
                  <Pressable
                    key={choice.inbox ? "inbox" : choice.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: target?.id === choice.id }}
                    onPress={() => setTarget(choice)}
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
                    {target?.id === choice.id ? <Text aria-hidden style={{ color: p.brand, fontSize: 18 }}>✓</Text> : null}
                  </Pressable>
                ))}
              </View>
              {hits.length > shown.length ? <ListNote text={t("captureMore", { n: hits.length - shown.length })} /> : null}
              {hits.length ? null : <ListNote said text={t("captureNothingFound")} />}
            </>
          ) : null}
          {!direct ? (
            <Button
              title={failed ? t("retry") : explain ? t("scanPickFile") : t("scanStart")}
              busy={!!busy}
              disabled={!target || (!failed && !explain && mode() !== "scan")}
              onPress={() => target && void (failed ? again(failed, target) : explain ? importFile(target) : scan(target))}
              style={{ marginTop: 20 }}
            />
          ) : null}
          {explain === "cameraDenied" && !failed ? <Button title={t("systemSettings")} kind="secondary" disabled={!!busy} onPress={toSettings} style={{ marginTop: 12 }} /> : null}
          {status ? <Text style={[styles.text, { color: p.muted, marginTop: 20 }]}>{status}</Text> : null}
          {under && under.sheet === request ? <UploadBar percent={under.percent} /> : null}
          {!busy && message && detail ? (
            <Text style={[styles.small, { color: p.muted, marginTop: 6 }]} selectable>
              {t("errorDetails", { detail })}
            </Text>
          ) : null}
          {failed ? <Button title={t("captureDiscard")} kind="danger" onPress={() => discard(failed)} style={{ marginTop: 12 }} /> : null}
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
  return (
    <>
      {sheet}
      {under && !hidden && (!request || direct) ? <Under text={t(under.percent === null ? "scanBusy" : "uploading")} percent={under.percent} /> : null}
    </>
  );
}

// The system's file picker for a PDF or a photo, as a copy of the app's own;
// null when cancelled. iOS: only what the instance takes as it is, the photos
// of an iPhone (HEIC) are not among it.
async function pickFile(): Promise<Pick<PickedFile, "uri" | "name" | "type"> | null> {
  if (Platform.OS !== "ios") return pickDocument();
  const { result } = await systemScreen(() => File.pickFileAsync({ mimeTypes: ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif"] }));
  return result && { uri: result.uri, name: result.name, type: result.type };
}

function deleteFile({ item }: Taken) {
  try {
    if (item.file) new File(item.file.uri).delete();
  } catch {}
}

// What happens to a page's scan, over the page and above its tab bar – and
// above the keyboard, which the page opens again once the camera or the file
// picker is gone.
function Under({ text, percent }: { text: string; percent: number | null }) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const android = useAndroidKeyboard(true);
  const ios = useIosKeyboard();
  const below = keyboardSpace(android, insets.bottom) || ios || insets.bottom;
  const motion = useMotion();
  const shown = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const fade = Animated.timing(shown, { toValue: 1, duration: fadeDuration(motion), useNativeDriver: true });
    fade.start();
    return () => fade.stop();
  }, [shown]);
  useAnnounced(text);
  return (
    <Animated.View
      pointerEvents="none"
      style={{ position: "absolute", bottom: below + 72, alignSelf: "center", minWidth: 220, maxWidth: "90%", paddingHorizontal: 16, paddingVertical: 12, borderRadius: 16, borderWidth: 1, borderColor: p.line, backgroundColor: p.card, elevation: 6, opacity: shown }}
    >
      <Text style={[styles.small, { color: p.text, textAlign: "center" }]}>{text}</Text>
      <UploadBar percent={percent} />
    </Animated.View>
  );
}
