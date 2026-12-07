/** Where a call lives: a conversation, or one thread of it. */
export interface MeetingScope {
  organizationId: string;
  conversationId: string;
  threadId?: string;
}

/** The call scope of a thread root: a call root keeps its source scope and names its live call. */
export function threadMeetingTarget(root: {
  id: string;
  meeting?: { id: string; scopeThreadId?: string; endedAt?: string | null } | null;
}) {
  return {
    threadId: root.meeting ? root.meeting.scopeThreadId : root.id,
    callId: root.meeting && !root.meeting.endedAt ? root.meeting.id : undefined,
  };
}

export function sameMeetingScope(left: MeetingScope, right: MeetingScope) {
  return (
    left.organizationId === right.organizationId &&
    left.conversationId === right.conversationId &&
    left.threadId === right.threadId
  );
}
