import type { Message } from "@/api/messaging/requests";
import type { MessageLocation } from "@/queries/messaging/messages/new-messages";

export function threadMeetingTarget(root: Pick<Message, "id" | "meeting">) {
  return {
    threadId: root.meeting ? root.meeting.scopeThreadId : root.id,
    callId: root.meeting && !root.meeting.endedAt ? root.meeting.id : undefined,
  };
}

export function sameMeetingScope(left: MessageLocation, right: MessageLocation) {
  return (
    left.organizationId === right.organizationId &&
    left.conversationId === right.conversationId &&
    left.threadId === right.threadId
  );
}
