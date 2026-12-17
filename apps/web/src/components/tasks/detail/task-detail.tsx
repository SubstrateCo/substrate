import { taskCapabilities } from "@substrate/contracts/access/capabilities";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { createContext, useContext, useId, useState, type ReactNode } from "react";

import { TaskContext } from "../../context/references/task-context";
import { archivedByName, useTaskArchive } from "../archive/archive-actions";
import { ArchivedNotice } from "../archive/archived-notice";
import { TaskEditForm } from "../editor/task-form";
import { TaskLinks } from "../links/task-links";
import { ProjectIcon } from "../projects/project-icon";
import type { ProjectDetail, TaskDraft } from "../types";
import { TaskActions } from "./actions/task-actions";
import { TaskBlockers } from "./task-blockers";
import { TaskDescription } from "./task-description";
import { TaskProperties } from "./task-properties";
import { TaskSubtasks } from "./task-subtasks";
import {
  messageAttachmentPreviewUrl,
  getMessageAttachmentTextPreview,
  messageAttachmentPlaybackUrl,
  messageAttachmentUrl,
  type TaskAttachmentTarget,
} from "@/api/files/attachments";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { RecordDiscussion } from "@/components/context/discussions/record-discussion";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { CopyButton } from "@/components/feedback/actions/copy-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useFocusAfterRender } from "@/components/feedback/dialogs/use-focus-after-render";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { useRegisterDraft } from "@/components/feedback/unsaved/unsaved-drafts-context";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
import { MessageAttachments } from "@/components/messaging/messages/attachments/message-attachments";
import {
  RecordDetailLayout,
  RecordDetailLoading,
  RecordTitle,
} from "@/components/records/detail/record-detail-layout";
import { PanelSection } from "@/components/records/panel/panel-section";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { Button } from "@/components/ui/button";
import { Pressable } from "@/components/ui/pressable";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useShareLink } from "@/hooks/use-share-link";
import { messageLink, workLink } from "@/lib/navigation/record-links";
import { hiddenTask, isArchivedTask } from "@/lib/tasks/task-status";
import { useReadRecordNotifications } from "@/queries/context/notifications/mutations";
import { taskSourceAttachmentsOptions } from "@/queries/files/attachments";
import { useRecordSectionsPending } from "@/queries/records/detail-readiness";
import { useTaskUpdate } from "@/queries/tasks/mutations";
import { projectTaskOptions, taskQueryOptions } from "@/queries/tasks/options";
import { useLoadedProject } from "@/queries/tasks/use-project";
import { ChevronRight, Pencil, Share2 } from "lucide-react";
import { toast } from "sonner";

const TaskInspectorActive = createContext(true);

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
  return (
    <TaskDetailContent
      detail={detail}
      task={task}
      projectEntityId={projectEntityId}
      taskId={taskId}
      visible={visible}
      onSelectTask={onSelectTask}
      onSubtask={onSubtask}
    />
  );
}

export type TaskInspectorDetail = Pick<
  ProjectDetail,
  "project" | "level" | "actors" | "tasks" | "links"
> &
  Partial<Pick<ProjectDetail, "archivedParents">> & {
    currentActorEntityId: string;
  };

/** Shared inspector content; the caller owns project or task-local data loading. */
export function TaskDetailContent({
  detail,
  task,
  projectEntityId,
  taskId,
  onSelectTask,
  onSubtask,
  visible,
}: {
  detail: TaskInspectorDetail;
  task: ProjectDetail["tasks"][number];
  projectEntityId: string;
  taskId: string;
  onSelectTask: (id: string) => void;
  onSubtask?: () => void;
  visible: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const mobile = useMediaQuery("(max-width: 639px)");
  const archive = useTaskArchive(organizationId);
  const parentId = task.parentTaskEntityId;
  const archivedParents = detail.archivedParents ?? [];
  const listedParent = parentId
    ? [...detail.tasks, ...archivedParents].find((row) => row.entityId === parentId)
    : undefined;
  const unlistedParent = useQuery({
    ...projectTaskOptions(organizationId, projectEntityId, parentId ?? ""),
    enabled: visible && !!parentId && !listedParent,
  });
  const sectionsPending = useRecordSectionsPending(organizationId, taskId, false, visible, {
    discussion: true,
    relatedContext: true,
  });
  useReadRecordNotifications(organizationId, taskId, visible);
  const taskRead = useQuery({
    ...taskQueryOptions(organizationId, taskId),
    enabled: visible,
  });
  const descriptionPending = visible && taskRead.isPending;
  const update = useTaskUpdate(organizationId, projectEntityId);
  const [editDirty, setEditDirty] = useState(false);
  const active = useContext(TaskInspectorActive);
  const dirty = active && editDirty;
  useRegisterDraft(taskId, dirty);
  const [editing, setEditing] = useState(false);
  const editButtonId = useId();
  const focusAfterRender = useFocusAfterRender();
  if (editing && sectionsPending) setEditing(false);
  if (sectionsPending || descriptionPending) return <RecordDetailLoading label="task" />;
  const archived = isArchivedTask(task);
  const { canEdit, canArchive } = taskCapabilities({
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
  const description = taskRead.data?.description;
  const startEditing = canEdit && description !== undefined ? () => setEditing(true) : undefined;
  const parent = listedParent ?? unlistedParent.data;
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
                  archivedBy={archivedByName(detail, task.archivedByActorEntityId)}
                  restorePending={archive.pendingId === task.entityId}
                  onRestore={canArchive ? () => archive.restore(task) : undefined}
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
                    archivePending={archive.pendingId === task.entityId}
                    onArchive={() => (archived ? archive.restore(task) : archive.archive(task))}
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
              pending={update.isPending}
              onChange={updateTask}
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
            (taskRead.isError ? (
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
          <RecordAttachments
            key={`${organizationId}:${task.entityId}`}
            entityType="task"
            entityId={task.entityId}
            canEdit={canEdit}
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
              canEdit={canEdit}
              show="links"
              excludeRelations={["blocks", "duplicates"]}
            />
          </TaskContext>
        </RecordDetailLayout>
      </section>
    </>
  );
}

function TaskSourceAttachments({
  target,
  visible,
}: {
  target: TaskAttachmentTarget;
  visible: boolean;
}) {
  const query = useQuery({ ...taskSourceAttachmentsOptions(target), enabled: visible });
  const source = query.data?.source;
  if (!source || !query.data?.attachments.length) return null;
  const file = (attachmentId: string) => ({
    organizationId: target.organizationId,
    conversationId: source.conversationId,
    messageId: source.messageId,
    attachmentId,
  });
  return (
    <PanelSection
      id="sourceFiles"
      aria-label="Source message files"
      title="Source message files"
      description="Only people who can open the source message see these files."
      actions={
        <Button variant="link" size="sm" asChild>
          <Link {...messageLink(target.organizationId, source.conversationId, source.messageId)}>
            Open source message
          </Link>
        </Button>
      }
    >
      <MessageAttachments
        loadTextPreview={(attachment, signal) =>
          getMessageAttachmentTextPreview(file(attachment.id), signal)
        }
        attachments={query.data.attachments}
        href={(attachment) => messageAttachmentUrl(file(attachment.id))}
        playbackHref={(attachment) => messageAttachmentPlaybackUrl(file(attachment.id))}
        previewHref={(attachment) => messageAttachmentPreviewUrl(file(attachment.id))}
      />
    </PanelSection>
  );
}
