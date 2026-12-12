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
import type { ProjectTaskState } from "@/queries/tasks/use-project-task";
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
  const unavailable = "This task was removed or you no longer have access.";
  const detail = resource.data;
  const task = detail?.tasks.find((row) => row.entityId === taskEntityId);
  if (!detail || !task) {
    if (resource.status === "loading")
      return (
        <TaskRecordState>
          <LoadingState label="Loading task" />
        </TaskRecordState>
      );
    if (resource.status === "unavailable") return <UnavailableTask description={unavailable} />;
    return (
      <TaskRecordState>
        <ErrorState title="Couldn’t load task" onRetry={() => void query.refetch()} />
      </TaskRecordState>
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

function TaskRecordState({ children }: { children: ReactNode }) {
  return (
    <>
      <PageSheetHeader title="Task" />
      <PageSheetBody className="flex flex-col">{children}</PageSheetBody>
    </>
  );
}

/** A task that is not open yet: loading, unavailable, or failed to load. */
export function OpenedTaskState({
  state,
  description,
  onRetry,
}: {
  state: Exclude<ProjectTaskState, { status: "ready" }>;
  /** Why the task is unavailable. */
  description: string;
  onRetry: () => void;
}) {
  if (state.status === "unavailable") return <UnavailableTask description={description} />;
  return (
    <TaskRecordState>
      {state.status === "loading" ? (
        <LoadingState label="Loading task" />
      ) : (
        <ErrorState title="Couldn’t load task" onRetry={onRetry} />
      )}
    </TaskRecordState>
  );
}

function UnavailableTask({ description }: { description: string }) {
  return (
    <TaskRecordState>
      <ContentNotice icon={Unlink} title="Task unavailable" description={description} />
    </TaskRecordState>
  );
}
