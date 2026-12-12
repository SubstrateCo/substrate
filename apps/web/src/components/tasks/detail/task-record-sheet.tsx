import { useNavigate } from "@tanstack/react-router";

import { TaskDetail, TaskSheet } from "./task-detail";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PageSheetBody, PageSheetHeader } from "@/components/layout/sheet/page-sheet";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordLink } from "@/lib/navigation/record-links";
import { useProject } from "@/queries/tasks/use-project";
import { useProjectTask } from "@/queries/tasks/use-project-task";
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
  const { query, resource } = useProject(organizationId, projectEntityId);
  const opened = useProjectTask(organizationId, projectEntityId, resource.data, taskEntityId);
  const task = resource.data ? opened : undefined;
  if (task?.state.status !== "ready") {
    const status = task?.state.status ?? resource.status;
    return (
      <OpenedTaskState
        status={status === "loading" || status === "unavailable" ? status : "error"}
        description="This task was removed or you no longer have access."
        onRetry={task?.refetch ?? (() => void query.refetch())}
      />
    );
  }
  return (
    <TaskDetail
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

/** A task that is not open yet: loading, unavailable, or failed to load. */
export function OpenedTaskState({
  status,
  description,
  onRetry,
}: {
  status: "loading" | "unavailable" | "error";
  /** Why the task is unavailable. */
  description: string;
  onRetry: () => void;
}) {
  return (
    <>
      <PageSheetHeader title="Task" />
      <PageSheetBody className="flex flex-col">
        {status === "unavailable" && (
          <ContentNotice icon={Unlink} title="Task unavailable" description={description} />
        )}
        {status === "loading" && <LoadingState label="Loading task" />}
        {status === "error" && <ErrorState title="Couldn’t load task" onRetry={onRetry} />}
      </PageSheetBody>
    </>
  );
}
