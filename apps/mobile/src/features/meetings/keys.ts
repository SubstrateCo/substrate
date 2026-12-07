import { queryKeys, type QueryScope } from "@/queries/keys";

export const meetingKeys = {
  all: (scope: QueryScope) => queryKeys.domain(scope, "meetings"),
  /** A conversation's call, or a thread's. A conversation key is the prefix of its threads' keys. */
  meeting: (scope: QueryScope, conversationId: string, threadId?: string) =>
    [
      ...meetingKeys.all(scope),
      conversationId,
      ...(threadId ? (["thread", threadId] as const) : []),
    ] as const,
  rings: (scope: QueryScope) => [...meetingKeys.all(scope), "rings"] as const,
  ringInbox: (scope: QueryScope) => [...meetingKeys.rings(scope), "inbox"] as const,
  ringList: (scope: QueryScope, conversationId: string, callId?: string) =>
    [...meetingKeys.rings(scope), conversationId, ...(callId ? [callId] : [])] as const,
};
