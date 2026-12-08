import type { Activity, ActivityAction } from "@substrate/contracts/activity";

import type { ReactNode } from "react";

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

/** A task's discussions elsewhere and its activity, with other context (`children`) between. */
export function TaskContext({
  taskEntityId,
  visible,
  children,
}: {
  taskEntityId: string;
  visible: boolean;
  children?: ReactNode;
}) {
  return (
    <>
      <WorkDiscussions entityId={taskEntityId} visible={visible} omitOwnDiscussion />
      {children}
      <RecordActivity
        entityId={taskEntityId}
        label="Task activity"
        visible={visible}
        describe={describeTaskActivity}
      />
    </>
  );
}
