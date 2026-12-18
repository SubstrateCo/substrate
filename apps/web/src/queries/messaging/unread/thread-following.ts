import { mutationOptions, queryOptions, type QueryClient } from "@tanstack/react-query";

import { followThread, threadFollowing } from "@/api/messaging/read-state";
import { queryKeys } from "@/queries/keys";
import { domainTargets, invalidateTargets } from "@/queries/targets";

export const threadFollowingOptions = (
  organizationId: string,
  conversationId: string,
  threadId: string,
) =>
  queryOptions({
    queryKey: queryKeys.threadFollowing(organizationId, conversationId, threadId),
    queryFn: ({ signal }) =>
      threadFollowing({ data: { organizationId, conversationId, threadId }, signal }),
  });

/** Follows or unfollows a thread, then rereads unread counts and the thread's state. */
export const followThreadOptions = (
  client: QueryClient,
  organizationId: string,
  conversationId: string,
  threadId: string,
) =>
  mutationOptions({
    meta: { errorMessage: "Couldn’t change following. Try again." },
    mutationFn: (following: boolean) =>
      followThread({ data: { organizationId, conversationId, threadId, following } }),
    onSuccess: (state) => {
      client.setQueryData(
        threadFollowingOptions(organizationId, conversationId, threadId).queryKey,
        state,
      );
      void invalidateTargets(
        client,
        domainTargets("messaging", organizationId, conversationId, "read", { threadId }),
      );
    },
  });
