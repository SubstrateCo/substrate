import type { Activity, ActivityAction } from "@substrate/contracts/activity";

import { WorkDiscussions } from "../discussions/work-discussions";
import { RecordActivity } from "@/components/records/detail/record-activity";

/** How the task timeline phrases events that name the task or a discussion. */
const taskPhrasing: Partial<Record<ActivityAction, string>> = {
  created: "created the task",
  created_from_message: "created this from",
  discussion_linked: "linked",
  discussion_unlinked: "unlinked",
};

const describeTaskActivity = (item: Activity) => taskPhrasing[item.action] ?? item.label;

export function TaskContext({ taskEntityId, visible }: { taskEntityId: string; visible: boolean }) {
  return (
    <>
      <WorkDiscussions entityId={taskEntityId} visible={visible} omitOwnDiscussion />
      <RecordActivity
        entityId={taskEntityId}
        label="Task activity"
        visible={visible}
        describe={describeTaskActivity}
      />
    </>
  );
}
