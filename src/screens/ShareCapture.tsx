// Android: what was shared from another app ("Save to Flowplan": text,
// links, photos, PDFs), and "Quick capture" (Quick Settings tile, app
// shortcut). One compact screen: where it goes – the inbox (the person's
// default capture database) or a page or database they pick –, title, text,
// link and files, saved in one go with the instance's capture.share action
// (android/share.ts). Files can also go to a space, a page of its own each
// (Flowplan #569, capture/save with place "pages") – offered only by
// instances that list spaces. With chat switched on (flowplan#955) the
// conversations one may write in are targets too: the share becomes a
// message there (src/native/chat-share.ts). After a share, "Done" goes back
// to the app that shared.
import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { CaptureText } from "./CaptureText";
import { Heading, SheetHeader } from "./SheetHeader";
import * as ImagePicker from "expo-image-picker";
import { clearShare, leaveApp, type SharedContent, type SharedFile } from "../../modules/flowplan-android/src";
import { t } from "../i18n";
import { localDay } from "../summary";
import { widgetData, widgetOptions } from "../widgets/api";
import { captureTargets, filePageSpaces, saveFilePages } from "../capture";
import { connection, refreshSuite, timeZone } from "../native/suite";
import { fileSize, hasContent, MAX_SHARE_FILES, saveShare, shareDraft, shareTargetPath, type ShareDraft } from "../android/share";
import { Button, ListNote, SheetBody, styles, UploadBar, useAnnounced, useOpened, usePalette } from "../ui";
import { draftKey, type DraftKey } from "../idempotency";
import { modalAnimation, showsSpinner } from "../motion";
import { useMotion } from "../native/motion";
import { detailOf } from "../upload";
import { percentOf } from "../time-limit";
import { loadShareChannels, sendToChat } from "../native/chat-share";
import type { ShareChannel } from "../chat-share";

export type ShareRequest = { kind: "share"; content: SharedContent } | { kind: "quick" };
type Target = { id: string; name: string; detail: string; kind: string };

const EMPTY: ShareDraft = { title: "", text: "", url: "", files: [], skipped: [] };
const str = (value: unknown) => (typeof value === "string" ? value : "");

export function ShareCapture({
  request,
  onClose,
  onDismiss,
  onOpen,
}: {
  request: ShareRequest | null;
  onClose: () => void;
  onDismiss: () => void;
  // A path of the instance in the app's window (the saved page, or the web
  // share target of instances from before capture.share).
  onOpen: (path: string) => void;
}) {
  const p = usePalette();
  const motion = useMotion();
  const [draft, setDraft] = useState<ShareDraft>(EMPTY);
  const [inbox, setInbox] = useState<Target | null>(null);
  const [targets, setTargets] = useState<Target[]>([]);
  // Spaces for "a page per file" (kind "space"); shown while there are files.
  const [spaces, setSpaces] = useState<Target[]>([]);
  // Chat conversations (kind "chat"), while chat is on (flowplan#955).
  const [chats, setChats] = useState<ShareChannel[]>([]);
  const [target, setTarget] = useState<Target | null>(null);
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState("");
  const [takesShare, setTakesShare] = useState(true);
  // The targets are being asked for; the instance did not answer.
  const [loading, setLoading] = useState(false);
  const [unreached, setUnreached] = useState(false);
  const [busy, setBusy] = useState(false);
  // How far the upload of the files is.
  const [percent, setPercent] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  // What actually went wrong, under a failure (src/upload.ts).
  const [detail, setDetail] = useState("");
  const [saved, setSaved] = useState<string | null>(null);

  // A new share or quick capture: its content, the inbox and the other
  // targets. The same one, back from behind the app lock or a call, stays as
  // it was typed.
  const shownFor = useRef<ShareRequest | null>(null);
  useEffect(() => {
    if (!request || shownFor.current === request) return;
    shownFor.current = request;
    setDraft(request.kind === "share" ? shareDraft(request.content) : EMPTY);
    setInbox(null);
    setTargets([]);
    setSpaces([]);
    setChats([]);
    setTarget(null);
    pagesMemory.current = { keys: new Map(), saved: new Map() };
    setPicking(false);
    setQuery("");
    setTakesShare(true);
    setDetail("");
    setSaved(null);
    loadTargets(request);
  }, [request]);

  const loadTargets = (request: ShareRequest) => {
    const current = () => shownFor.current === request;
    setMessage("");
    setUnreached(false);
    const server = connection();
    setLoading(!!server);
    if (!server) return setMessage(t("widgetSignIn"));
    void loadShareChannels(server).then((list) => current() && setChats(list));
    void Promise.all([
      widgetData(server, [{ id: "capture", kind: "capture", config: {} }], { today: localDay(), zone: timeZone() }),
      widgetOptions(server, "capture"),
      captureTargets(server),
    ]).then(([data, options, capture]) => {
      if (!current()) return;
      setLoading(false);
      setSpaces(
        (capture.ok ? filePageSpaces(capture.value) : []).map((space) => ({
          id: space.id,
          name: space.name,
          detail: [t("shareSpacePages"), space.workspace || ""].filter(Boolean).join(" · "),
          kind: "space",
        })),
      );
      if (!data.ok && !options.ok) {
        setUnreached(true);
        return setMessage(t("widgetOffline"));
      }
      const answer = data.ok ? data.value.get("capture") : null;
      const found = answer?.ok ? (answer.data.target as Record<string, unknown> | null) : null;
      const inboxTarget = found?.id ? { id: str(found.id), name: str(found.name), detail: str(found.space), kind: str(found.kind) } : null;
      const list = options.ok && Array.isArray(options.value.targets) ? (options.value.targets as Record<string, unknown>[]) : [];
      setInbox(inboxTarget);
      setTarget((chosen) => chosen ?? inboxTarget);
      setTargets(
        list
          .filter((page) => !page.encrypted && str(page.id))
          .map((page) => ({ id: str(page.id), name: str(page.name), detail: [str(page.space), str(page.workspace)].filter(Boolean).join(" · "), kind: str(page.kind) })),
      );
      setTakesShare(!options.ok || options.value.share === true);
      if (!inboxTarget) setMessage(list.length ? t("shareChooseTarget") : t("captureNoTarget"));
      if (!inboxTarget && list.length) setPicking(true);
    });
  };

  const chatTargets = useMemo<Target[]>(() => chats.map((c) => ({ id: c.id, name: c.label, detail: [t("shareChat"), c.workspace].filter(Boolean).join(" · "), kind: "chat" })), [chats]);
  const choices = useMemo(() => [...(draft.files.length ? [...targets, ...spaces] : targets), ...chatTargets], [targets, spaces, chatTargets, draft.files.length]);
  const hits = useMemo(() => {
    const q = query.trim().toLowerCase();
    return choices.filter((item) => !q || `${item.name} ${item.detail}`.toLowerCase().includes(q));
  }, [choices, query]);
  const shown = hits.slice(0, 50);
  useAnnounced(useOpened(request) && message);
  // A space without files left takes nothing: back to the inbox.
  useEffect(() => {
    if (target?.kind === "space" && !draft.files.length) setTarget(inbox);
  }, [target, draft.files.length, inbox]);

  const set = (change: Partial<ShareDraft>) => setDraft((value) => ({ ...value, ...change }));
  const fromShare = request?.kind === "share";

  const close = () => {
    if (fromShare) clearShare();
    onClose();
    // Saved from another app's share sheet: back there.
    if (fromShare && saved !== null) leaveApp();
  };

  // The share's Idempotency-Key: Save again after a failure sends the same
  // one while the share is unchanged (the first attempt may have arrived).
  const saveKey = useRef<DraftKey | null>(null);
  // A page per file: each file's key and the files already through.
  const pagesMemory = useRef({ keys: new Map<string, string>(), saved: new Map<string, string>() });
  const onProgress = (sent: number, total: number) => setPercent(percentOf(sent, total));
  const save = async () => {
    const server = connection();
    if (!server || !target || !hasContent(draft)) return;
    setUnreached(false);
    if (draft.files.length) setPercent(0);
    await saveTo(server, target).finally(() => setPercent(null));
  };
  const saveTo = async (server: NonNullable<ReturnType<typeof connection>>, target: Target) => {
    if (target.kind === "chat") {
      const channel = chats.find((c) => c.id === target.id);
      if (!channel) return;
      setBusy(true);
      setDetail("");
      setMessage(draft.files.length ? t("uploading") : "");
      saveKey.current = draftKey(saveKey.current, JSON.stringify([target.id, draft.title, draft.text, draft.url, draft.files.map((file) => file.uri)]));
      // The message's id doubles as the Idempotency-Key: Save again sends the same message.
      const result = await sendToChat(server, channel, draft, saveKey.current.key, onProgress);
      setBusy(false);
      if (result.ok) {
        setSaved(result.path);
        setMessage(t("shareChatSent", { name: channel.label }));
        if (fromShare) clearShare();
      } else setMessage(t("captureFailed", { error: result.error }));
      return;
    }
    if (target.kind === "space") {
      if (!draft.files.length) return;
      setBusy(true);
      setDetail("");
      const result = await saveFilePages(server, target.id, draft.files, pagesMemory.current, (done, total) => {
        onProgress(done, total);
        setMessage(t("sharePagesProgress", { done: String(Math.min(Math.floor(done) + 1, total)), total: String(total) }));
      });
      setBusy(false);
      if (result.ok) {
        setSaved(result.value.url);
        setMessage(t("sharePagesSaved", { count: String(result.value.count), target: target.name }));
        if (fromShare) clearShare();
        void refreshSuite({ force: true });
      } else {
        setMessage(t("captureFailed", { error: "error" in result ? result.error || t("widgetOffline") : t("widgetSignIn") }));
        setDetail(detailOf(result));
      }
      return;
    }
    // Instances from before capture.share: text and links through their
    // web share target, files not at all.
    if (!takesShare) {
      if (draft.files.length) return setMessage(t("shareTooOld"));
      onClose();
      onOpen(shareTargetPath(draft));
      return;
    }
    setBusy(true);
    setMessage(draft.files.length ? t("uploading") : "");
    setDetail("");
    saveKey.current = draftKey(saveKey.current, JSON.stringify([target.id, draft.title, draft.text, draft.url, draft.files.map((file) => file.uri)]));
    const result = await saveShare(server, target.id, draft, undefined, saveKey.current.key, undefined, onProgress);
    setBusy(false);
    if (result.ok) {
      setSaved(result.value.url ?? "");
      setMessage(t("captureSaved", { target: target.name }));
      if (fromShare) clearShare();
      void refreshSuite({ force: true });
    } else {
      setMessage(t("captureFailed", { error: "error" in result ? result.error || t("widgetOffline") : t("widgetSignIn") }));
      setDetail(detailOf(result));
    }
  };

  // Quick capture: a photo from the camera or the library.
  const addPhoto = async (camera: boolean) => {
    if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) return;
    const result = camera
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.8 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.8, allowsMultipleSelection: true, selectionLimit: MAX_SHARE_FILES });
    if (result.canceled) return;
    const added: SharedFile[] = result.assets.map((asset, index) => ({
      uri: asset.uri,
      name: asset.fileName || `photo-${Date.now()}-${index + 1}.jpg`,
      type: asset.mimeType || "image/jpeg",
      size: asset.fileSize ?? 0,
    }));
    setDraft((value) => ({ ...value, files: [...value.files, ...added].slice(0, MAX_SHARE_FILES) }));
  };

  // What is said stands below the files, with many of them out of sight: it
  // is brought there when the upload starts and when it ends.
  const content = useRef<ComponentRef<typeof ScrollView>>(null);
  const said = busy ? "busy" : picking ? "" : message + detail;
  useEffect(() => {
    if (!said) return;
    // Once it is laid out.
    const timer = setTimeout(() => content.current?.scrollToEnd({ animated: motion === "normal" }), 50);
    return () => clearTimeout(timer);
  }, [said, motion]);

  const input = [styles.input, { color: p.text, borderColor: p.fieldLine, backgroundColor: p.card }];
  const done = saved !== null;
  return (
    <Modal visible={!!request} animationType={modalAnimation(motion)} presentationStyle="pageSheet" onRequestClose={close} onDismiss={onDismiss}>
      <SheetBody style={{ backgroundColor: p.background }}>
        <Heading searching={picking && !done}>
          <SheetHeader title={fromShare ? t("shareTitle") : t("quickCaptureTitle")} out={done ? "done" : "cancel"} onOut={close} />
        </Heading>
        <ScrollView ref={content} contentContainerStyle={{ padding: 20 }} keyboardShouldPersistTaps="handled">
          {/* Where it goes */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t("configTarget")}: ${target?.name ?? (loading ? t("configLoading") : "–")}. ${t("shareChange")}`}
            accessibilityState={{ expanded: picking && !done, busy: loading }}
            disabled={done || !choices.length}
            onPress={() => setPicking((value) => !value)}
            style={{ flexDirection: "row", alignItems: "center", backgroundColor: p.card, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12 }}
          >
            <View style={{ flex: 1 }}>
              <Text style={[styles.small, { color: p.muted }]}>{t("configTarget")}</Text>
              {loading && !target && showsSpinner(motion) ? (
                <ActivityIndicator color={p.muted} style={{ alignSelf: "flex-start", height: styles.text.lineHeight }} />
              ) : (
                <Text style={[styles.text, { color: p.text, fontWeight: "600" }]} numberOfLines={1}>
                  {target ? (target.id === inbox?.id ? `${t("shareInbox")} · ${target.name}` : target.name) : loading ? t("configLoading") : "–"}
                </Text>
              )}
            </View>
            {choices.length && !done ? <Text style={{ color: p.brand, fontWeight: "600" }}>{picking ? "▲" : t("shareChange")}</Text> : null}
          </Pressable>
          {picking && !done ? (
            <View style={{ marginTop: 8 }}>
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder={t("shareSearch")}
                placeholderTextColor={p.muted}
                style={input}
                accessibilityLabel={t("shareSearch")}
                autoCorrect={false}
                // Android, landscape: no full-screen keyboard over the hits.
                disableFullscreenUI
              />
              <View style={{ backgroundColor: p.card, borderRadius: 12, overflow: "hidden", marginTop: 8 }}>
                {(inbox && !query.trim() ? [{ ...inbox, name: `${t("shareInbox")} · ${inbox.name}` }, ...shown.filter((item) => item.id !== inbox.id)] : shown).map((item, index) => (
                  <Pressable
                    key={item.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: item.id === target?.id }}
                    onPress={() => {
                      setTarget(choices.find((x) => x.id === item.id) ?? inbox);
                      setPicking(false);
                      setQuery("");
                      setMessage("");
                    }}
                    style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 11, borderTopWidth: index ? 1 : 0, borderColor: p.line }}
                  >
                    <Text aria-hidden style={{ width: 26, color: p.muted }}>{item.kind === "database" ? "▦" : item.kind === "space" ? "▣" : item.kind === "chat" ? "💬" : "▤"}</Text>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.text, { color: p.text }]} numberOfLines={1}>
                        {item.name || t("configDefault")}
                      </Text>
                      {item.detail ? (
                        <Text style={[styles.small, { color: p.muted }]} numberOfLines={1}>
                          {item.detail}
                        </Text>
                      ) : null}
                    </View>
                    {item.id === target?.id ? <Text aria-hidden style={{ color: p.brand, fontSize: 18 }}>✓</Text> : null}
                  </Pressable>
                ))}
              </View>
              {hits.length > shown.length ? <ListNote text={t("captureMore", { n: hits.length - shown.length })} /> : null}
              {hits.length ? null : <ListNote said text={t("captureNothingFound")} />}
            </View>
          ) : null}

          {/* What it is */}
          {!done ? (
            <>
              <TextInput
                value={draft.title}
                onChangeText={(title) => set({ title })}
                placeholder={t("captureTitleField")}
                placeholderTextColor={p.muted}
                autoFocus={!fromShare}
                style={[...input, { marginTop: 16 }]}
                accessibilityLabel={t("captureTitleField")}
                returnKeyType="next"
              />
              {/* flowplan#1119: folded under "+ Text" unless open on this device or shared text fills it. */}
              <CaptureText value={draft.text} onChangeText={(text) => set({ text })} style={input} minHeight={96} />
              {draft.url || fromShare ? (
                <TextInput
                  value={draft.url}
                  onChangeText={(url) => set({ url })}
                  placeholder={t("shareLinkField")}
                  placeholderTextColor={p.muted}
                  keyboardType="url"
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[...input, { marginTop: 10 }]}
                  accessibilityLabel={t("shareLinkField")}
                />
              ) : null}
              {draft.files.length ? (
                <View style={{ backgroundColor: p.card, borderRadius: 12, overflow: "hidden", marginTop: 12 }}>
                  {draft.files.map((file, index) => (
                    <View key={`${file.uri}-${index}`} style={{ flexDirection: "row", alignItems: "center", paddingLeft: 14, borderTopWidth: index ? 1 : 0, borderColor: p.line }}>
                      <Text aria-hidden style={{ width: 26, color: p.muted }}>{file.type === "application/pdf" ? "📄" : "🖼"}</Text>
                      <Text style={[styles.text, { color: p.text, flex: 1 }]} numberOfLines={1}>
                        {file.name}
                      </Text>
                      {file.size ? <Text style={[styles.small, { color: p.muted, marginLeft: 8 }]}>{fileSize(file.size)}</Text> : null}
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t("shareRemoveFile", { name: file.name })}
                        onPress={() => set({ files: draft.files.filter((_, i) => i !== index) })}
                        style={{ paddingHorizontal: 14, paddingVertical: 12 }}
                        hitSlop={6}
                      >
                        <Text style={{ color: p.muted, fontSize: 16 }}>✕</Text>
                      </Pressable>
                    </View>
                  ))}
                </View>
              ) : null}
              {draft.skipped.length ? (
                <Text style={[styles.small, { color: p.muted, marginTop: 8 }]}>{t("shareSkipped", { names: draft.skipped.join(", ") })}</Text>
              ) : null}
              {!fromShare && draft.files.length < MAX_SHARE_FILES ? (
                <View style={[styles.row, { marginTop: 12 }]}>
                  <Button title={t("takePhoto")} kind="secondary" disabled={busy} onPress={() => void addPhoto(true)} style={{ flex: 1 }} />
                  <Button title={t("choosePhoto")} kind="secondary" disabled={busy} onPress={() => void addPhoto(false)} style={{ flex: 1 }} />
                </View>
              ) : null}
              <Button
                title={t("save")}
                busy={busy}
                disabled={!target || !hasContent(draft) || (target.kind === "space" && !draft.files.length)}
                onPress={() => void save()}
                style={{ marginTop: 18 }}
              />
            </>
          ) : null}

          {message ? <Text style={[styles.text, { color: p.muted, marginTop: 18 }]}>{message}</Text> : null}
          <UploadBar percent={percent} />
          {unreached && request ? <Button title={t("retry")} kind="secondary" onPress={() => loadTargets(request)} style={{ marginTop: 12 }} /> : null}
          {message && detail && !busy ? (
            <Text style={[styles.small, { color: p.muted, marginTop: 6 }]} selectable>
              {t("errorDetails", { detail })}
            </Text>
          ) : null}
          {done ? (
            <View style={{ marginTop: 12, gap: 10 }}>
              {saved ? (
                <Button
                  title={t("openPage")}
                  onPress={() => {
                    clearShare();
                    onClose();
                    onOpen(saved);
                  }}
                />
              ) : null}
              {fromShare ? <Button title={t("shareBack")} kind="secondary" onPress={close} /> : null}
            </View>
          ) : null}
        </ScrollView>
      </SheetBody>
    </Modal>
  );
}
