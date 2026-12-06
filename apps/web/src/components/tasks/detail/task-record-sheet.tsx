import { useNavigate } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { TaskDetail, TaskSheet } from "./task-detail";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PageSheetBody, PageSheetHeader } from "@/components/layout/sheet/page-sheet";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordLink } from "@/lib/navigation/record-links";
import { useProject } from "@/queries/tasks/use-project";
import { useProjectTask, type ProjectTaskState } from "@/queries/tasks/use-project-task";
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
  const unavailable = "This task was removed or you no longer have access.";
  if (!resource.data || !opened) {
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
  // An archived task is not in the project's open list; it opens through its own read.
  if (opened.state.status !== "ready")
    return (
      <OpenedTaskState state={opened.state} description={unavailable} onRetry={opened.refetch} />
    );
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
