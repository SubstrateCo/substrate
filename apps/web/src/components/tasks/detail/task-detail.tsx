import { useContext, useState } from "react";

import { CopyLink } from "../../context/links/copy-link";
import { TaskContext } from "../../context/references/task-context";
import { TaskForm } from "../editor/task-form";
import { TaskLinks } from "../links/task-links";
import type { TaskDraft } from "../types";
import { TaskActions } from "./task-actions";
import { TaskInspectorActive } from "./task-inspector-context";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { TaskSourceAttachments } from "@/components/attachments/task-source-attachments";
import { RecordDiscussion } from "@/components/context/discussions/record-discussion";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved-changes-guard";
import { useRegisterDraft } from "@/components/feedback/unsaved-drafts-context";
import { RecordDetailLoading } from "@/components/records/record-detail-layout";
import { TaskDetail as TaskDetailView } from "@/components/tasks/detail/task-detail-view";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { workLink } from "@/lib/navigation/record-links";
import { useRecordSectionsPending } from "@/queries/records/detail-readiness";
import { useTaskUpdate } from "@/queries/tasks/mutations";
import { useLoadedProject } from "@/queries/tasks/use-project";
import { toast } from "sonner";

export function TaskDetail({
  projectEntityId,
  taskId,
  onSelectTask,
  onSubtask,
  visible,
}: {
  projectEntityId: string;
  taskId: string;
  onSelectTask: (id: string) => void;
  onSubtask?: () => void;
  visible: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const { resource, capabilities } = useLoadedProject(organizationId, projectEntityId);
  const detail = resource.data;
  const task = detail?.tasks.find((candidate) => candidate.entityId === taskId);
  const sectionsPending = useRecordSectionsPending(
    organizationId,
    taskId,
    false,
    visible && !!task,
  );
  const update = useTaskUpdate(organizationId, projectEntityId);
  const [editDirty, setEditDirty] = useState(false);
  const active = useContext(TaskInspectorActive);
  const dirty = active && editDirty;
  useRegisterDraft(taskId, dirty);
  if (!detail || !task) return null;
  if (sectionsPending) return <RecordDetailLoading label="task" />;
  const currentActor = detail.actors.find(
    (actor) => actor.entityId === detail.currentActorEntityId,
  );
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
    <>
      <UnsavedChangesGuard
        dirty={dirty}
        description="Your task edits haven’t been saved."
        name={`Task “${task.title}”`}
      />
      <TaskDetailView
        capabilities={capabilities}
        detail={detail}
        task={task}
        onSelectTask={onSelectTask}
        onSubtask={onSubtask}
        onUpdate={updateTask}
        assignToMeAction={
          capabilities.canEdit &&
          currentActor?.assignable &&
          currentActor.entityId !== task.assigneeActorEntityId ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={update.isPending}
              onClick={() => updateTask({ assigneeActorEntityId: currentActor.entityId })}
            >
              Assign to me
            </Button>
          ) : undefined
        }
        actions={
          <>
            <CopyLink
              grouped
              label="Copy task link"
              link={workLink(organizationId, detail.project.entityId, task.entityId)}
            />
            {capabilities.canEdit && <TaskActions task={task} />}
          </>
        }
        links={<TaskLinks task={task} />}
        renderEditor={(onDone) => (
          <TaskForm
            projectEntityId={projectEntityId}
            task={task}
            onDirtyChange={setEditDirty}
            onCancel={() => {
              setEditDirty(false);
              onDone();
            }}
            onSaved={() => {
              setEditDirty(false);
              onDone();
            }}
          />
        )}
      >
        <RecordDiscussion
          visible={visible}
          entityId={task.entityId}
          archived={!!detail.project.archivedAt}
        />
        <RecordAttachments
          key={`${organizationId}:${task.entityId}`}
          entityType="task"
          entityId={task.entityId}
          canEdit={capabilities.canEdit && !detail.project.archivedAt}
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
        <TaskContext visible={visible} taskEntityId={task.entityId} />
      </TaskDetailView>
    </>
  );
}
