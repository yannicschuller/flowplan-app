// Sharing into a chat conversation (flowplan#955): the share sheet's
// "Chat" target. What another app shared (text, a link, files) becomes one
// message in a channel or direct conversation the person may write in.
//
// The workspaces come with the device token (/api/mobile/intents/workspaces,
// as for the Focus filters); the conversations and the message need the
// window's session (Flowplan's chat API: GET /api/chat/channels,
// /api/command chat.send) – through the call layer's network
// (src/calls/network.ts: the window's cookie, or the window's page). Files
// go up first (/api/upload, purpose "chat") – only with the native network.
// Only shown while chat is switched on for the workspace (`enabled`); never
// end-to-end encrypted conversations (the app cannot encrypt for them),
// archived ones or ones the person may only read.
//
// Pure: the answers in, the requests out.
import { isUuid } from "./calls/types";

export type ShareChannel = { id: string; workspaceId: string; workspace: string; label: string; kind: "channel" | "direct" };

type RawChannel = {
  id?: unknown;
  kind?: unknown;
  name?: unknown;
  general?: unknown;
  archived?: unknown;
  encrypted?: unknown;
  nameCipher?: unknown;
  mayPost?: unknown;
  members?: unknown;
};

// One workspace's answer of GET /api/chat/channels → the conversations to
// offer, or null when chat is off there.
export function shareChannels(answer: unknown, workspace: { id: string; name: string }, selfId: string | null, labels: { general: string; you: string }): ShareChannel[] | null {
  const a = answer as { enabled?: unknown; channels?: unknown; direct?: unknown } | null;
  if (!a || typeof a !== "object" || a.enabled !== true) return null;
  const out: ShareChannel[] = [];
  const take = (raw: RawChannel, kind: "channel" | "direct") => {
    if (!isUuid(raw.id) || raw.mayPost !== true || raw.archived === true || raw.encrypted === true || raw.nameCipher) return;
    let label = "";
    if (kind === "channel") label = typeof raw.name === "string" && raw.name.trim() ? `# ${raw.name.trim()}` : raw.general === true ? `# ${labels.general}` : "";
    else {
      const members = Array.isArray(raw.members) ? (raw.members as { id?: unknown; name?: unknown }[]) : [];
      const others = members.filter((m) => m && m.id !== selfId && typeof m.name === "string").map((m) => String(m.name).trim()).filter(Boolean);
      label = others.length ? others.slice(0, 4).join(", ") + (others.length > 4 ? " …" : "") : labels.you;
    }
    if (!label) return;
    out.push({ id: raw.id.toLowerCase(), workspaceId: workspace.id, workspace: workspace.name, label: label.slice(0, 120), kind });
  };
  for (const raw of Array.isArray(a.direct) ? (a.direct as RawChannel[]).slice(0, 200) : []) take(raw ?? {}, "direct");
  for (const raw of Array.isArray(a.channels) ? (a.channels as RawChannel[]).slice(0, 300) : []) take(raw ?? {}, "channel");
  return out;
}

export const CHAT_TEXT_MAX = 8000;
// The shared title, text and link as one message (Markdown text; a link on
// its own line becomes a preview there).
export function shareMessageText(draft: { title?: string; text?: string; link?: string }): string {
  const parts = [draft.title, draft.text, draft.link].map((p) => (p ?? "").trim()).filter(Boolean);
  // A link already in the text is not repeated.
  if (draft.link && draft.text?.includes(draft.link.trim())) parts.pop();
  return parts.join("\n\n").slice(0, CHAT_TEXT_MAX);
}

// The chat.send command (lib/openapi.ts in Flowplan).
export function chatSendCommand(channelId: string, messageId: string, text: string, attachments: string[] = []) {
  return {
    action: "chat.send",
    channelId,
    messageId,
    ...(text ? { text } : {}),
    ...(attachments.length ? { attachments: attachments.filter(isUuid).slice(0, 10) } : {}),
  };
}

// The id of an uploaded file from /api/upload's answer.
export function uploadedFileId(answer: unknown): string | null {
  const id = (answer as { id?: unknown } | null)?.id;
  return isUuid(id) ? id : null;
}

export const filterChannels = (list: readonly ShareChannel[], query: string) => {
  const q = query.trim().toLowerCase();
  return q ? list.filter((c) => c.label.toLowerCase().includes(q) || c.workspace.toLowerCase().includes(q)) : [...list];
};
