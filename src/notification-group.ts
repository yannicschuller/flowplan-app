// Which notifications Android and iOS stack together (flowplan#1467): the
// messages of one chat conversation, or the notifications of one workspace.
// Android groups by setGroup (expo-notifications posts the group's summary
// for it), iOS by the notification's threadIdentifier – both from the
// decrypted relay message, on the device: modules/flowplan-push/android/…/
// PushGroup.kt and plugins/notification-service/NotificationService.swift
// follow these rules (tests compare them).
//
// - The instance's hint `data.group` (lib/push-group.ts in Flowplan:
//   "chat:<conversation>" or "ws:<workspace>"), when it is a short plain id;
// - else a chat link (/#chat/<conversation>/…) is its conversation;
// - else none: the system's own grouping.
// Always with the instance's origin in front, so two profiles' (instances')
// notifications never share a group.
export const GROUP_HINT = /^[A-Za-z0-9_.:-]{1,64}$/;
export const CHAT_PATH = /^\/#chat\/([A-Za-z0-9_-]{1,64})(?:[/?]|$)/;

export function notificationGroup(origin: string, path: string | null | undefined, data: Record<string, unknown> | null | undefined): string | null {
  if (!origin) return null;
  const hint = data?.group;
  if (typeof hint === "string" && GROUP_HINT.test(hint)) return `${origin}|${hint}`;
  const chat = path ? CHAT_PATH.exec(path)?.[1] : undefined;
  return chat ? `${origin}|chat:${chat}` : null;
}
