import type { ReactNode } from "react";

import { WorkDiscussions } from "@/components/discussions/work-discussions";
import { RecordActivity } from "@/components/records/activity/record-activity";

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
      <RecordActivity entityId={taskEntityId} label="Task activity" visible={visible} />
    </>
  );
}
