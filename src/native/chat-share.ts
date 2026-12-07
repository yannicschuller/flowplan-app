// Android's share sheet into a chat conversation (flowplan#955,
// src/chat-share.ts): the workspaces with the device token, the
// conversations and the message with the window's session (the call
// layer's network, src/native/calls.ts). Files go up first – only with the
// app's own requests (the window's cookie); through the page only text.
import * as Crypto from "expo-crypto";
import type { Connection } from "../widgets/api";
import { instanceFetch } from "../custom-headers";
import { chatSendCommand, shareChannels, shareMessageText, uploadedFileId, type ShareChannel } from "../chat-share";
import { callNetwork } from "./calls";
import { isUuid } from "../calls/types";
import { t } from "../i18n";

async function workspaces(conn: Connection): Promise<{ id: string; name: string }[]> {
  try {
    const answer = await instanceFetch(`${conn.server}/api/mobile/intents/workspaces`, { headers: { Authorization: `Bearer ${conn.token}`, Accept: "application/json" } });
    if (!answer.ok) return [];
    const data = (await answer.json()) as { workspaces?: { id?: unknown; name?: unknown }[] };
    return (data.workspaces ?? []).filter((w) => isUuid(w.id)).map((w) => ({ id: String(w.id), name: typeof w.name === "string" ? w.name : "" })).slice(0, 10);
  } catch {
    return [];
  }
}

// The conversations to offer; [] while chat is off everywhere (or the
// window is not signed in).
export async function loadShareChannels(conn: Connection): Promise<ShareChannel[]> {
  let network;
  try {
    network = await callNetwork(conn.server);
  } catch {
    return [];
  }
  const list: ShareChannel[] = [];
  for (const workspace of await workspaces(conn)) {
    const answer = await network.get(`/api/chat/channels?workspace=${workspace.id}`).catch(() => null);
    list.push(...(shareChannels(answer, workspace, null, { general: t("shareChatGeneral"), you: t("shareChatYou") }) ?? []));
  }
  return list;
}

export type ChatShareResult = { ok: true; path: string } | { ok: false; error: string };

export async function sendToChat(conn: Connection, channel: ShareChannel, draft: { title: string; text: string; url: string; files: { uri: string; name: string; type: string }[] }, messageId: string = Crypto.randomUUID()): Promise<ChatShareResult> {
  try {
    const network = await callNetwork(conn.server);
    const attachments: string[] = [];
    if (draft.files.length) {
      if (!network.upload) return { ok: false, error: t("shareChatFilesUnavailable") };
      for (const file of draft.files.slice(0, 10)) {
        const id = uploadedFileId(await network.upload(channel.id, file));
        if (id) attachments.push(id);
      }
    }
    await network.post("/api/command", chatSendCommand(channel.id, messageId, shareMessageText({ title: draft.title, text: draft.text, link: draft.url }), attachments));
    return { ok: true, path: `/#chat/${channel.id}` };
  } catch (e) {
    const message = (e as Error)?.message;
    return { ok: false, error: message === "signedOut" ? t("shareChatNoSession") : message || t("widgetOffline") };
  }
}
