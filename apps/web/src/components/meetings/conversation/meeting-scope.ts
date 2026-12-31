import type { MessageLocation } from "@/queries/messaging/messages/new-messages";

export function sameMeetingScope(left: MessageLocation, right: MessageLocation) {
  return (
    left.organizationId === right.organizationId &&
    left.conversationId === right.conversationId &&
    left.threadId === right.threadId
  );
}
