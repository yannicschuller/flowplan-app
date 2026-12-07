// Android's share sheet into a chat conversation (flowplan#955,
// src/chat-share.ts): the conversations and the message with this
// profile's share token – never the web view's session.
import * as Crypto from "expo-crypto";
import type { Connection } from "../widgets/api";
import { instanceFetch } from "../custom-headers";
import { isShareToken, SHARE_MAX_FILES, shareConversations, shareFields, type ShareChannel } from "../chat-share";
import { store } from "../store";
import { t } from "../i18n";

const shareToken = () => {
  const token = store.shareToken();
  return isShareToken(token) ? token : null;
};

// The conversations to offer; [] while chat is off everywhere (or there is
// no share token: an instance before flowplan#955's follow-ups).
export async function loadShareChannels(conn: Connection): Promise<ShareChannel[]> {
  const token = shareToken();
  if (!token) return [];
  try {
    const answer = await instanceFetch(`${conn.server}/api/mobile/share/conversations?lang=${encodeURIComponent(conn.lang)}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    });
    return answer.ok ? shareConversations(await answer.json()) : [];
  } catch {
    return [];
  }
}

export type ChatShareResult = { ok: true; path: string } | { ok: false; error: string };

export async function sendToChat(conn: Connection, channel: ShareChannel, draft: { title: string; text: string; url: string; files: { uri: string; name: string; type: string }[] }, messageId: string = Crypto.randomUUID()): Promise<ChatShareResult> {
  const token = shareToken();
  if (!token) return { ok: false, error: t("shareChatNoSession") };
  try {
    const form = new FormData();
    for (const [name, value] of Object.entries(shareFields(channel.id, messageId, { title: draft.title, text: draft.text, link: draft.url }))) form.append(name, value);
    for (const file of draft.files.slice(0, SHARE_MAX_FILES)) form.append("file", { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
    const answer = await instanceFetch(`${conn.server}/api/mobile/share/send?lang=${encodeURIComponent(conn.lang)}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      body: form,
    });
    if (answer.status === 401) return { ok: false, error: t("shareChatNoSession") };
    if (!answer.ok) {
      const body = (await answer.json().catch(() => null)) as { error?: unknown } | null;
      return { ok: false, error: typeof body?.error === "string" && body.error ? body.error.slice(0, 300) : t("widgetOffline") };
    }
    return { ok: true, path: `/#chat/${channel.id}` };
  } catch {
    return { ok: false, error: t("widgetOffline") };
  }
}
