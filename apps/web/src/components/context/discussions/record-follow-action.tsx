import { actionErrorMessage } from "@substrate/contracts/results/action-message";

import { useQuery } from "@tanstack/react-query";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { useFollowRecord } from "@/queries/context/link-mutations";
import { recordFollowingOptions } from "@/queries/context/links";
import { Bell, BellOff } from "lucide-react";
import { toast } from "sonner";

/** Follows or unfollows a record: its discussion's comments notify the person only while followed. */
export function RecordFollowAction({
  organizationId,
  entityId,
  visible,
}: {
  organizationId: string;
  entityId: string;
  visible: boolean;
}) {
  const state = useQuery({ ...recordFollowingOptions(organizationId, entityId), enabled: visible });
  const follow = useFollowRecord(organizationId, entityId);
  if (!state.data) return null;
  const following = state.data.following;
  return (
    <IconAction
      label={following ? "Unfollow" : "Follow"}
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
