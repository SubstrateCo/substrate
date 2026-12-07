import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { IconAction } from "@/components/feedback/actions/icon-action";
import {
  followThreadOptions,
  threadFollowingOptions,
} from "@/queries/messaging/unread/thread-following";
import { Bell, BellOff } from "lucide-react";
import { toast } from "sonner";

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
  const following = state.data.following;
  return (
    <IconAction
      label={following ? "Unfollow thread" : "Follow thread"}
      aria-pressed={following}
      disabled={follow.isPending}
      onClick={() =>
        follow.mutate(!following, {
          onError: (error) =>
            toast.error(actionErrorMessage(error, "Couldn’t change following. Try again.")),
        })
      }
    >
      {following ? <BellOff /> : <Bell />}
    </IconAction>
  );
}
