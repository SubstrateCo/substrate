import { useQuery } from "@tanstack/react-query";

import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { useRecordPanel } from "@/components/records/panel/record-panel-context";
import { useMediaQuery } from "@/hooks/use-media-query";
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
  const mobile = useMediaQuery("(max-width: 639px)");
  const labelled = useRecordPanel()?.type === "task" && mobile;
  const state = useQuery({ ...recordFollowingOptions(organizationId, entityId), enabled: visible });
  const follow = useFollowRecord(organizationId, entityId);
  if (!state.data) return null;
  const following = state.data.following;
  const label = following ? "Unfollow" : "Follow";
  const icon = following ? <BellOff /> : <Bell />;
  return (
    <div className={labelled ? "grid min-w-0 grid-cols-1" : "flex shrink-0"}>
      <IconAction
        label={label}
        size={labelled ? "sm" : "icon-sm"}
        aria-pressed={following}
        disabled={follow.isPending}
        onClick={() =>
          follow.mutate(!following, {
            onError: (error) =>
              toast.error(actionErrorMessage(error, "Couldn’t change following. Try again.")),
          })
        }
      >
        {labelled ? (
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- Native content must inherit the Button size gap.
          <span className="flex w-full min-w-0 items-center gap-[inherit]">
            {icon}
            {label}
          </span>
        ) : (
          icon
        )}
      </IconAction>
    </div>
  );
}
