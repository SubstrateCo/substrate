import { useContext, useId, useState, type ReactNode } from "react";

import { ArchivedNotice } from "../archive/archived-notice";
import { TaskEditForm } from "../editor/task-form";
import { TaskLinks } from "../links/task-links";
import { ProjectIcon } from "../projects/project-icon";
import type { ProjectDetail, TaskDraft } from "../types";
import { TaskActions } from "./actions/task-actions";
import { TaskBlockers } from "./task-blockers";
import { TaskDescription } from "./task-description";
import type { TaskInspectorDetail } from "./task-detail";
import { TaskInspectorActive } from "./task-inspector-context";
import { TaskProperties } from "./task-properties";
import { TaskSubtasks } from "./task-subtasks";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { CopyButton } from "@/components/feedback/actions/copy-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useFocusAfterRender } from "@/components/feedback/dialogs/use-focus-after-render";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { useRegisterDraft } from "@/components/feedback/unsaved/unsaved-drafts-context";
import {
  RecordDetailLayout,
  RecordDetailLoading,
  RecordTitle,
} from "@/components/records/detail/record-detail-layout";
import { Button } from "@/components/ui/button";
import { Pressable } from "@/components/ui/pressable";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { useShareLink } from "@/hooks/navigation/use-share-link";
import { workLink } from "@/lib/navigation/record-links";
import { hiddenTask } from "@/lib/tasks/task-status";
import { ChevronRight, Pencil, Share2 } from "lucide-react";

function ShareTaskLink({ projectId, taskId }: { projectId: string; taskId: string }) {
  const shareLink = useShareLink();
  const { organizationId } = useWorkspaceScope();
  if (!shareLink) return null;
  const share = () =>
    void shareLink(workLink(organizationId, projectId, taskId), "Couldn’t share task link");
  return (
    <Button variant="ghost" size="sm" onClick={share}>
      <Share2 aria-hidden="true" />
      Share task link
    </Button>
  );
}

export function TaskDetailView({
  detail,
  task,
  projectEntityId,
  taskId,
  onSelectTask,
  onSubtask,
  organizationId,
  parent,
  description,
  descriptionError,
  sectionsPending,
  descriptionPending,
  archived,
  archivedBy,
  canEdit,
  canArchive,
  archivePending,
  updatePending,
  onRestore,
  onArchive,
  onChange,
  children,
}: {
  detail: TaskInspectorDetail;
  task: ProjectDetail["tasks"][number];
  projectEntityId: string;
  taskId: string;
  onSelectTask: (id: string) => void;
  onSubtask?: () => void;
  organizationId: string;
  parent?: Pick<ProjectDetail["tasks"][number], "entityId" | "title"> | null;
  description?: string;
  descriptionError: boolean;
  sectionsPending: boolean;
  descriptionPending: boolean;
  archived: boolean;
  archivedBy?: string;
  canEdit: boolean;
  canArchive: boolean;
  archivePending: boolean;
  updatePending: boolean;
  onRestore: () => void;
  onArchive: () => void;
  onChange: (patch: Partial<TaskDraft>) => void;
  children: ReactNode;
}) {
  const mobile = !useMinWidth("sm");
  const [editDirty, setEditDirty] = useState(false);
  const active = useContext(TaskInspectorActive);
  const dirty = active && editDirty;
  useRegisterDraft(taskId, dirty);
  const [editing, setEditing] = useState(false);
  const editButtonId = useId();
  const focusAfterRender = useFocusAfterRender();
  if (editing && sectionsPending) setEditing(false);
  if (sectionsPending || descriptionPending) return <RecordDetailLoading label="task" />;
  const stopEditing = () => {
    setEditDirty(false);
    setEditing(false);
    focusAfterRender(() => {
      const button = document.getElementById(editButtonId);
      const menu = button?.closest('[data-slot="popover-content"]');
      return menu?.id
        ? document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(menu.id)}"]`)
        : button;
    });
  };
  const startEditing = canEdit && description !== undefined ? () => setEditing(true) : undefined;
  const subtasks = detail.tasks.filter(
    (candidate) => candidate.parentTaskEntityId === task.entityId,
  );
  return (
    <>
      <UnsavedChangesGuard
        dirty={dirty}
        description="Your task edits haven’t been saved."
        name={`Task “${task.title}”`}
      />
      <section aria-label="Task details" className="flex min-h-0 min-w-0 flex-1 flex-col">
        <RecordDetailLayout
          panel="task"
          name={task.title}
          archived={archived}
          notice={
            task.archivedAt && (
              <div className="px-4 pt-4">
                <ArchivedNotice
                  kind="task"
                  archivedAt={task.archivedAt}
                  archivedBy={archivedBy}
                  restorePending={archivePending}
                  onRestore={canArchive ? onRestore : undefined}
                />
              </div>
            )
          }
          headerTitle={
            <nav
              aria-label="Task location"
              className="flex min-w-0 flex-1 items-center gap-1 text-xs text-muted-foreground"
            >
              <ProjectIcon image={detail.project.image} className="size-3.5" />
              <span className="truncate" title={detail.project.name}>
                {detail.project.name}
              </span>
              {task.parentTaskEntityId && (
                <>
                  <ChevronRight aria-hidden="true" className="size-3 shrink-0" />
                  {parent ? (
                    <span className="grid min-w-0 grid-cols-1 hover:text-foreground">
                      <ActionTooltip label={parent.title}>
                        <Pressable onClick={() => onSelectTask(parent.entityId)}>
                          <span className="block truncate rounded-sm">{parent.title}</span>
                        </Pressable>
                      </ActionTooltip>
                    </span>
                  ) : (
                    <span className="truncate">{hiddenTask}</span>
                  )}
                </>
              )}
            </nav>
          }
          tools={{
            menu: (
              <>
                {startEditing && !editing && (
                  <ActionTooltip label="Edit title and description">
                    <Button
                      id={editButtonId}
                      variant="ghost"
                      size={mobile ? "sm" : "icon-sm"}
                      aria-label="Edit task"
                      onClick={startEditing}
                    >
                      <Pencil aria-hidden="true" />
                      {mobile && "Edit task"}
                    </Button>
                  </ActionTooltip>
                )}
                <CopyButton
                  size={mobile ? "sm" : "icon-sm"}
                  labelled={mobile}
                  grouped
                  label="Copy task"
                  onCopy={() =>
                    navigator.clipboard.writeText(
                      description ? `# ${task.title}\n\n${description}` : task.title,
                    )
                  }
                  successMessage="Task copied"
                  errorMessage="Couldn’t copy task"
                />
                {mobile && <ShareTaskLink projectId={projectEntityId} taskId={task.entityId} />}
                {canArchive && (
                  <TaskActions
                    task={task}
                    embedded={mobile}
                    archivePending={archivePending}
                    onArchive={onArchive}
                  />
                )}
              </>
            ),
          }}
          title={
            editing && startEditing && description !== undefined ? (
              <TaskEditForm
                detail={detail}
                task={{ ...task, description }}
                onDirtyChange={setEditDirty}
                onDone={stopEditing}
              />
            ) : (
              <RecordTitle name={task.title} archived={archived} />
            )
          }
          properties={
            <TaskProperties
              task={task}
              detail={detail}
              canEdit={canEdit}
              pending={updatePending}
              onChange={onChange}
              currentActor={detail.actors.find(
                (actor) => actor.entityId === detail.currentActorEntityId,
              )}
            />
          }
        >
          <TaskBlockers
            links={detail.links}
            taskId={task.entityId}
            organizationId={organizationId}
          />
          {!editing &&
            (descriptionError ? (
              <ContentNotice variant="inline" title="Couldn't load the description" />
            ) : (
              <TaskDescription description={description} onEdit={startEditing} />
            ))}
          <TaskSubtasks
            key={task.entityId}
            tasks={subtasks}
            onSelect={onSelectTask}
            onAdd={canEdit ? onSubtask : undefined}
          />
          <TaskLinks task={task} detail={detail} />
          {children}
        </RecordDetailLayout>
      </section>
    </>
  );
}
