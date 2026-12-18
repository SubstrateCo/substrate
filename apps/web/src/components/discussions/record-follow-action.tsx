import { useQuery } from "@tanstack/react-query";

import { FollowAction } from "@/components/feedback/actions/follow-action";
import { useRecordPanel } from "@/components/records/panel/record-panel-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { useFollowRecord } from "@/queries/context/link-mutations";
import { recordFollowingOptions } from "@/queries/context/links";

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
  const mobile = !useMinWidth("sm");
  const labelled = useRecordPanel()?.type === "task" && mobile;
  const state = useQuery({ ...recordFollowingOptions(organizationId, entityId), enabled: visible });
  const follow = useFollowRecord(organizationId, entityId);
  if (!state.data) return null;
  return (
    <div className={labelled ? "grid min-w-0 grid-cols-1" : "flex shrink-0"}>
      <FollowAction
        following={state.data.following}
        pending={follow.isPending}
        labelled={labelled}
        onToggle={follow.mutate}
      />
    </div>
  );
}
