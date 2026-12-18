import { taskCapabilities } from "@substrate/contracts/access/capabilities";

import { useQuery } from "@tanstack/react-query";

import type { ReactNode } from "react";

import { archivedByName, useTaskArchive } from "../archive/archive-actions";
import type { ProjectDetail, TaskDraft } from "../types";
import { TaskContext } from "./task-context";
import { TaskDetailView } from "./task-detail-view";
import { TaskInspectorActive } from "./task-inspector-context";
import { TaskSourceAttachments } from "./task-source-attachments";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { RecordDiscussion } from "@/components/discussions/record-discussion";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
import { RecordDetailLoading } from "@/components/records/detail/record-detail-layout";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { isArchivedTask } from "@/lib/tasks/task-status";
import { useReadRecordNotifications } from "@/queries/context/notifications/mutations";
import { useRecordSectionsPending } from "@/queries/records/detail-readiness";
import { useTaskUpdate } from "@/queries/tasks/mutations";
import { projectTaskOptions, taskQueryOptions } from "@/queries/tasks/options";
import { useLoadedProject } from "@/queries/tasks/use-project";
import { toast } from "sonner";

export function TaskSheet({
  open,
  children,
  onClose,
}: {
  open: boolean;
  children: ReactNode;
  onClose: () => void;
}) {
  return (
    <PageSheet
      open={open}
      label="Task"
      size="wide"
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <TaskInspectorActive.Provider value={open}>{children}</TaskInspectorActive.Provider>
    </PageSheet>
  );
}

type TaskSelection = {
  projectEntityId: string;
  taskId: string;
  onSelectTask: (id: string) => void;
  onSubtask?: () => void;
  visible: boolean;
};

export function TaskDetail(props: TaskSelection) {
  const { projectEntityId, taskId, visible } = props;
  const { organizationId } = useWorkspaceScope();
  const { resource } = useLoadedProject(organizationId, projectEntityId);
  const detail = resource.data;
  const listed = detail?.tasks.find((candidate) => candidate.entityId === taskId);
  const unlisted = useQuery({
    ...projectTaskOptions(organizationId, projectEntityId, taskId),
    enabled: visible && !!detail && !listed,
  });
  const task = listed ?? unlisted.data ?? undefined;
  const unlistedLoading = !!detail && !listed && unlisted.isPending;
  if (visible && unlistedLoading) return <RecordDetailLoading label="task" />;
  if (!detail || !task) return null;
  return <TaskDetailContent {...props} detail={detail} task={task} />;
}

export type TaskInspectorDetail = Pick<
  ProjectDetail,
  "project" | "level" | "actors" | "tasks" | "links"
> &
  Partial<Pick<ProjectDetail, "archivedParents">> & {
    currentActorEntityId: string;
  };

/** Shared inspector data; the caller owns project or task-local data loading. */
export function TaskDetailContent({
  detail,
  task,
  ...selection
}: TaskSelection & {
  detail: TaskInspectorDetail;
  task: ProjectDetail["tasks"][number];
}) {
  const { projectEntityId, taskId, visible } = selection;
  const { organizationId } = useWorkspaceScope();
  const archive = useTaskArchive(organizationId);
  const parentId = task.parentTaskEntityId;
  const listedParent = parentId
    ? [...detail.tasks, ...(detail.archivedParents ?? [])].find((row) => row.entityId === parentId)
    : undefined;
  const unlistedParent = useQuery({
    ...projectTaskOptions(organizationId, projectEntityId, parentId ?? ""),
    enabled: visible && !!parentId && !listedParent,
  });
  const sectionsPending = useRecordSectionsPending(organizationId, taskId, false, visible, {
    discussion: true,
    relatedContext: true,
    sourceAttachmentsProjectId: projectEntityId,
  });
  useReadRecordNotifications(organizationId, taskId, visible);
  const taskRead = useQuery({
    ...taskQueryOptions(organizationId, taskId),
    enabled: visible,
  });
  const update = useTaskUpdate(organizationId, projectEntityId);
  const archived = isArchivedTask(task);
  const capabilities = taskCapabilities({
    level: detail.level,
    archived,
    projectArchived: !!detail.project.archivedAt,
  });
  const updateTask = (patch: Partial<TaskDraft>) =>
    update.mutate(
      { taskEntityId: task.entityId, ...patch },
      {
        onError: (error) =>
          toast.error(
            actionErrorMessage(error, "Couldn’t update this task. Your change was undone."),
          ),
      },
    );
  return (
    <TaskDetailView
      {...selection}
      {...capabilities}
      organizationId={organizationId}
      detail={detail}
      task={task}
      parent={listedParent ?? unlistedParent.data}
      sectionsPending={sectionsPending}
      descriptionPending={visible && taskRead.isPending}
      description={taskRead.data?.description}
      descriptionError={taskRead.isError}
      archived={archived}
      archivedBy={archivedByName(detail, task.archivedByActorEntityId)}
      archivePending={archive.pendingId === task.entityId}
      updatePending={update.isPending}
      onRestore={() => archive.restore(task)}
      onArchive={() => (archived ? archive.restore(task) : archive.archive(task))}
      onChange={updateTask}
    >
      <RecordAttachments
        key={`${organizationId}:${task.entityId}`}
        entityType="task"
        entityId={task.entityId}
        canEdit={capabilities.canEdit}
        visible={visible}
      />
      <TaskSourceAttachments
        key={`${organizationId}:${task.entityId}:source`}
        target={{
          organizationId,
          projectEntityId: detail.project.entityId,
          taskEntityId: task.entityId,
        }}
        visible={visible}
      />
      <RecordDiscussion
        visible={visible}
        entityId={task.entityId}
        archived={!!detail.project.archivedAt || archived}
      />
      <TaskContext visible={visible} taskEntityId={task.entityId}>
        <RelatedPanel
          entityId={task.entityId}
          canEdit={capabilities.canEdit}
          show="links"
          excludeRelations={["blocks", "duplicates"]}
        />
      </TaskContext>
    </TaskDetailView>
  );
}
