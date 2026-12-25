import { useNavigate } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { TaskDetailContent, TaskSheet } from "./task-detail";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PageSheetBody, PageSheetHeader } from "@/components/layout/sheet/page-sheet";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { useTaskInspector } from "@/queries/tasks/use-task-inspector";
import { Unlink } from "lucide-react";

export type TaskRecord = { projectEntityId: string; taskEntityId: string };

export function TaskRecordSheet({
  open,
  task,
  onClose,
}: {
  open: boolean;
  task: TaskRecord;
  onClose: () => void;
}) {
  return (
    <TaskSheet open={open} onClose={onClose}>
      <TaskRecordContent key={task.taskEntityId} {...task} />
    </TaskSheet>
  );
}

export function TaskRecordContent({ projectEntityId, taskEntityId }: TaskRecord) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const query = useTaskInspector(organizationId, projectEntityId, taskEntityId);
  const resource = resourceState(query);
  const detail = resource.data;
  const task = detail?.tasks.find((row) => row.entityId === taskEntityId);
  if (!detail || !task) {
    const status =
      resource.status === "loading" || resource.status === "unavailable"
        ? resource.status
        : "error";
    return (
      <OpenedTaskState
        status={status}
        description="This task was removed or you no longer have access."
        onRetry={() => void query.refetch()}
      />
    );
  }
  return (
    <TaskDetailContent
      detail={detail}
      task={task}
      visible
      projectEntityId={projectEntityId}
      taskId={taskEntityId}
      onSelectTask={(id) =>
        void navigate(
          recordLink(organizationId, {
            entityType: "task",
            entityId: id,
            location: projectEntityId,
          }),
        )
      }
    />
  );
}

export function OpenedTaskState({
  status,
  description,
  onRetry,
}: {
  status: "loading" | "unavailable" | "error";
  description: string;
  onRetry: () => void;
}) {
  let content: ReactNode;
  if (status === "loading") content = <LoadingState label="Loading task" />;
  else if (status === "unavailable")
    content = <ContentNotice icon={Unlink} title="Task unavailable" description={description} />;
  else content = <ErrorState title="Couldn’t load task" onRetry={onRetry} />;
  return (
    <>
      <PageSheetHeader title="Task" />
      <PageSheetBody>{content}</PageSheetBody>
    </>
  );
}
