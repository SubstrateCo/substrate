import type { NotificationEvent, NotificationGroup } from "./requests";
import { recordTargetFor, type RecordTarget } from "@/lib/navigation";

/** Where an update opens: its message in the conversation, or its record. */
export type InboxLink =
  | { kind: "conversation"; conversationId: string; messageId?: string }
  | { kind: "record"; target: RecordTarget }
  | { kind: "none" };

export function updateLink(item: NotificationGroup | NotificationEvent): InboxLink {
  if (item.conversationId)
    return {
      kind: "conversation",
      conversationId: item.conversationId,
      messageId: item.messageId,
    };
  if (item.entityType && item.entityId)
    return {
      kind: "record",
      target: recordTargetFor(item.entityType, item.entityId, item.location),
    };
  return { kind: "none" };
}
