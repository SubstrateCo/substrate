import type { Message } from "@/api/messaging/requests";

export function threadMeetingTarget(root: Pick<Message, "id" | "meeting">) {
  return {
    threadId: root.meeting ? root.meeting.scopeThreadId : root.id,
    callId: root.meeting && !root.meeting.endedAt ? root.meeting.id : undefined,
  };
}

export type MeetingScope = {
  organizationId: string;
  conversationId: string;
  threadId?: string;
};

export function sameMeetingScope(left: MeetingScope, right: MeetingScope) {
  return (
    left.organizationId === right.organizationId &&
    left.conversationId === right.conversationId &&
    left.threadId === right.threadId
  );
}
