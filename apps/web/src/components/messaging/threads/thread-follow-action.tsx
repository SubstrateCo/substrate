import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { FollowAction } from "@/components/feedback/actions/follow-action";
import {
  followThreadOptions,
  threadFollowingOptions,
} from "@/queries/messaging/unread/thread-following";

/** Follows or unfollows a thread: its replies count as unread and notify only while followed. */
export function ThreadFollowAction({
  organizationId,
  conversationId,
  threadId,
}: {
  organizationId: string;
  conversationId: string;
  threadId: string;
}) {
  const client = useQueryClient();
  const state = useQuery(threadFollowingOptions(organizationId, conversationId, threadId));
  const follow = useMutation(followThreadOptions(client, organizationId, conversationId, threadId));
  if (!state.data) return null;
  return (
    <FollowAction
      following={state.data.following}
      pending={follow.isPending}
      followLabel="Follow thread"
      unfollowLabel="Unfollow thread"
      onToggle={follow.mutate}
    />
  );
}
