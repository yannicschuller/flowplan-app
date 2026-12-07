// Sharing into a chat conversation (flowplan#955): the share sheet's
// "Chat" target. What another app shared (text, a link, files) becomes one
// message in a channel or direct conversation the person may write in.
//
// Neither the web view's session nor the device token (which only reads):
// the installation's share token (Authorization: Bearer fps_…), which the
// instance hands out at the app's registration (Flowplan's
// lib/mobile-chat-share.ts) and the app keeps per profile – also for the
// iOS share extension (plugins/capture, through the widgets' shared
// keychain item). It opens two requests only:
//   GET  /api/mobile/share/conversations   the ones to offer (recent
//        first; never archived or end-to-end encrypted ones, never one the
//        person may only read)
//   POST /api/mobile/share/send   multipart: channelId, messageId, title,
//        text, url and up to ten "file" parts – the instance makes the
//        message (title, text and link, a link already in the text once).
//
// Pure: the answers in, the requests out.
import { isUuid } from "./calls/types";

export type ShareChannel = { id: string; workspaceId: string; workspace: string; label: string; kind: "channel" | "direct" };

const SHARE_TOKEN = /^fps_[A-Za-z0-9_-]{40}$/;
export const isShareToken = (value: unknown): value is string => typeof value === "string" && SHARE_TOKEN.test(value);

// GET /api/mobile/share/conversations → the conversations to offer.
export function shareConversations(answer: unknown): ShareChannel[] {
  const list = (answer as { conversations?: unknown } | null)?.conversations;
  if (!Array.isArray(list)) return [];
  const out: ShareChannel[] = [];
  for (const raw of list.slice(0, 100)) {
    const c = raw as Record<string, unknown> | null;
    if (!c || !isUuid(c.id) || (c.kind !== "channel" && c.kind !== "direct") || typeof c.title !== "string" || !c.title.trim()) continue;
    out.push({
      id: c.id.toLowerCase(),
      kind: c.kind,
      label: c.title.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 120),
      workspaceId: isUuid(c.workspaceId) ? c.workspaceId.toLowerCase() : "",
      workspace: typeof c.workspace === "string" ? c.workspace.slice(0, 80) : "",
    });
  }
  return out;
}

export const CHAT_TEXT_MAX = 8000;
export const SHARE_MAX_FILES = 10;
// The fields of POST /api/mobile/share/send (besides the files).
export function shareFields(channelId: string, messageId: string, draft: { title?: string; text?: string; link?: string }): Record<string, string> {
  const fields: Record<string, string> = { channelId, messageId };
  const title = (draft.title ?? "").trim().slice(0, 500);
  const text = (draft.text ?? "").trim().slice(0, CHAT_TEXT_MAX);
  const link = (draft.link ?? "").trim();
  if (title) fields.title = title;
  if (text) fields.text = text;
  if (/^https?:\/\//i.test(link) && link.length <= 2000) fields.url = link;
  return fields;
}

export const filterChannels = (list: readonly ShareChannel[], query: string) => {
  const q = query.trim().toLowerCase();
  return q ? list.filter((c) => c.label.toLowerCase().includes(q) || c.workspace.toLowerCase().includes(q)) : [...list];
};
