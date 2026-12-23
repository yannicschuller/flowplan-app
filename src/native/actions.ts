// Small native services for the page: files to the share sheet, haptic taps,
// and the quick actions on the app icon.
import { Alert, Platform } from "react-native";
import * as Haptics from "expo-haptics";
import * as QuickActions from "expo-quick-actions";
import * as Sharing from "expo-sharing";
import * as Print from "expo-print";
import { getLocales } from "expo-localization";
import { File, Paths } from "expo-file-system";
import { t } from "../i18n";
import { printFromPage } from "../print";

// A file from the page (export, backup, download) goes to the share sheet:
// "Save to Files", AirDrop, other apps.
export async function saveFile(name: string, base64: string, mime: string) {
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 120) || "download";
  const file = new File(Paths.cache, safe);
  try {
    if (file.exists) file.delete();
    file.create();
    file.write(base64, { encoding: "base64" });
    if (await Sharing.isAvailableAsync())
      await Sharing.shareAsync(file.uri, { mimeType: mime || undefined, dialogTitle: t("saveFile") });
  } catch {}
}

// "Print / PDF" in the page (#424, src/print.ts): the system's print dialog
// – a printer, or "Save as PDF".
export function printPage(message: { html?: unknown; title?: unknown; paper?: unknown }) {
  return printFromPage(message, {
    platform: Platform.OS,
    region: getLocales()[0]?.regionCode,
    print: (options) => Print.printAsync(options),
    alert: (title, text) => Alert.alert(title, text),
  });
}

export function haptic(kind: string) {
  if (kind === "success") void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  else if (kind === "warning") void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
  else if (kind === "error") void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  else void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
}

// Long press on the app icon. Paths open in the instance (hash routes of the
// web app), links the app's own screens (capture: a note, a voice memo);
// "server" opens the profile switcher (switch, add or manage; App.tsx). iOS
// shows the first four.
// `study`: the person has flashcards (summary.study) – "Lernen" (#study)
// takes the third place, search moves behind the note.
export function setQuickActions(signedIn: boolean, study = false) {
  const ios = Platform.OS === "ios";
  const search: QuickActions.Action = { id: "search", title: t("actionSearch"), icon: ios ? "symbol:magnifyingglass" : null, params: { path: "/#search" } };
  const items: QuickActions.Action[] = [
    ...(signedIn
      ? [
          { id: "inbox", title: t("actionInbox"), icon: ios ? "symbol:tray" : null, params: { path: "/#inbox" } },
          { id: "tasks", title: t("actionTasks"), icon: ios ? "symbol:checklist" : null, params: { path: "/#tasks" } },
          ...(study ? [{ id: "study", title: t("actionStudy"), icon: ios ? "symbol:rectangle.on.rectangle.angled" : null, params: { path: "/#study" } }] : [search]),
          { id: "note", title: t("actionNote"), icon: ios ? "symbol:square.and.pencil" : null, params: { link: "flowplan://capture?mode=note" } },
          ...(study ? [search] : []),
        ]
      : []),
    { id: "server", title: t("switchProfile"), icon: ios ? "symbol:server.rack" : null, params: { path: "" } },
    ...(signedIn ? [{ id: "voice", title: t("actionVoice"), icon: ios ? "symbol:mic" : null, params: { link: "flowplan://capture?mode=voice&record=1" } }] : []),
  ];
  void QuickActions.setItems(items).catch(() => {});
}

export type QuickAction = { id: string; path: string; link: string };

// The quick action that started the app (iOS: from the scene,
// plugins/with-ipad.js) – null without one.
export function startAction(shortcut: { id?: unknown; path?: unknown; link?: unknown } | undefined): QuickAction | null {
  if (!shortcut || typeof shortcut.id !== "string" || !shortcut.id) return null;
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  return { id: shortcut.id, path: text(shortcut.path), link: text(shortcut.link) };
}

// The action that started the app acts once, also when the listener is set
// again (another profile, flowplan#1637).
let initialTaken = false;
export function onQuickAction(listener: (action: QuickAction) => void) {
  const handle = (action: QuickActions.Action) =>
    listener({ id: action.id, path: String(action.params?.path ?? ""), link: String(action.params?.link ?? "") });
  if (QuickActions.initial && !initialTaken) handle(QuickActions.initial);
  initialTaken = true;
  return QuickActions.addListener(handle);
}
