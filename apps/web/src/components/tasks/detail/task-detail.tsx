import { projectCapabilities } from "@substrate/contracts/access/capabilities";
import { taskStatusLabels } from "@substrate/contracts/tasks";
import { assignableActors } from "@substrate/contracts/tasks/project-access";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { createContext, useContext, useId, useState, type ReactNode } from "react";

import { TaskContext } from "../../context/references/task-context";
import { archivedByName, useTaskArchive } from "../archive/archive-actions";
import { ArchivedNotice } from "../archive/archived-notice";
import { TaskEditForm } from "../editor/task-form";
import { TaskLabelPicker } from "../labels/task-label-picker";
import { TaskLinks } from "../links/task-links";
import { ProjectIcon } from "../projects/project-icon";
import { taskPriorityOptions, taskStatusOptions } from "../task-cues/task-options";
import { TaskStatusIcon } from "../task-cues/task-status-icon";
import type { TaskDraft } from "../types";
import { TaskActions } from "./actions/task-actions";
import {
  messageAttachmentPreviewUrl,
  messageAttachmentUrl,
  type TaskAttachmentTarget,
} from "@/api/files/attachments";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { RecordDiscussion } from "@/components/context/discussions/record-discussion";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { CopyButton } from "@/components/feedback/actions/copy-button";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useFocusAfterRender } from "@/components/feedback/dialogs/use-focus-after-render";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { useRegisterDraft } from "@/components/feedback/unsaved/unsaved-drafts-context";
import { OptionSelect, type SelectOption } from "@/components/forms/option-select";
import {
  NotSet,
  Property,
  PropertyList,
  RecordSectionAction,
  recordRows,
} from "@/components/layout/record-section";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
import { MessageAttachments } from "@/components/messaging/messages/attachments/message-attachments";
import { RecordDescription } from "@/components/records/detail/record-description";
import {
  RecordDetailLayout,
  RecordDetailLoading,
  RecordTitle,
} from "@/components/records/detail/record-detail-layout";
import { PanelAddAction, PanelSection } from "@/components/records/panel/panel-section";
import { ActorProperty } from "@/components/records/properties/actor-property";
import { DateProperty } from "@/components/records/properties/date-property";
import { RelatedPanel } from "@/components/records/related/related-panel";
import { Button } from "@/components/ui/button";
import { Item, ItemContent, ItemMedia } from "@/components/ui/item";
import { Pressable } from "@/components/ui/pressable";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { messageLink } from "@/lib/navigation/record-links";
import { hiddenTask, isArchivedTask, isClosedTask } from "@/lib/tasks/task-status";
import { useReadRecordNotifications } from "@/queries/context/notifications/mutations";
import { taskSourceAttachmentsOptions } from "@/queries/files/attachments";
import { useRecordSectionsPending } from "@/queries/records/detail-readiness";
import { useTaskUpdate } from "@/queries/tasks/mutations";
import { projectTaskOptions, taskQueryOptions } from "@/queries/tasks/options";
import { useLoadedProject } from "@/queries/tasks/use-project";
import { ChevronRight, ListTodo, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";

const TaskInspectorActive = createContext(true);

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
  const { resource, capabilities: projectAccess } = useLoadedProject(
    organizationId,
    projectEntityId,
  );
  const archive = useTaskArchive(organizationId);
  const detail = resource.data;
  const listed = detail?.tasks.find((candidate) => candidate.entityId === taskId);
  // The project lists open tasks; an archived task opens through its own read.
  const unlisted = useQuery({
    ...projectTaskOptions(organizationId, projectEntityId, taskId),
    enabled: visible && !!detail && !listed,
  });
  const task = listed ?? unlisted.data ?? undefined;
  // An archived parent with no open subtask is neither listed nor a parent label: read it too.
  const parentId = task?.parentTaskEntityId ?? null;
  const parentKnown =
    !!parentId &&
    !!detail &&
    [...detail.tasks, ...detail.archivedParents].some((row) => row.entityId === parentId);
  const unlistedParent = useQuery({
    ...projectTaskOptions(organizationId, projectEntityId, parentId ?? ""),
    enabled: visible && !!parentId && !parentKnown,
  });
  const sectionsPending = useRecordSectionsPending(
    organizationId,
    taskId,
    false,
    visible && !!task,
    {
      discussion: true,
      relatedContext: true,
    },
  );
  useReadRecordNotifications(organizationId, taskId, visible && !!task);
  // The project lists tasks without descriptions; this task's own read has its description.
  const taskRead = useQuery({
    ...taskQueryOptions(organizationId, taskId),
    enabled: visible && !!task,
  });
  const descriptionPending = visible && !!task && taskRead.isPending;
  const update = useTaskUpdate(organizationId, projectEntityId);
  const [editDirty, setEditDirty] = useState(false);
  const active = useContext(TaskInspectorActive);
  const dirty = active && editDirty;
  useRegisterDraft(taskId, dirty);
  const [editing, setEditing] = useState(false);
  const editButtonId = useId();
  const focusAfterRender = useFocusAfterRender();
  // The editor closes while the task is hidden or loading, as the details unmount.
  if (editing && (!task || sectionsPending)) setEditing(false);
  // An archived task opened by a link shows its loading state while its own read runs.
  const unlistedLoading = !!detail && !listed && unlisted.isPending;
  if (visible && unlistedLoading) return <RecordDetailLoading label="task" />;
  if (!detail || !task) return null;
  if (sectionsPending || descriptionPending) return <RecordDetailLoading label="task" />;
  // An archived task is read-only like a task in an archived project, until an editor restores it.
  const archived = isArchivedTask(task);
  const { canEdit } = archived
    ? projectCapabilities({ level: detail.level, archived: true })
    : projectAccess;
  const canArchive = projectAccess.canEdit;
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
  const stopEditing = () => {
    setEditDirty(false);
    setEditing(false);
    focusAfterRender(() => document.getElementById(editButtonId));
  };
  const description = taskRead.data?.description;
  const startEditing = canEdit && description !== undefined ? () => setEditing(true) : undefined;
  const parent = task.parentTaskEntityId
    ? ([...detail.tasks, ...detail.archivedParents].find(
        (candidate) => candidate.entityId === task.parentTaskEntityId,
      ) ??
      unlistedParent.data ??
      undefined)
    : undefined;
  const subtasks = detail.tasks.filter(
    (candidate) => candidate.parentTaskEntityId === task.entityId,
  );
  const doneSubtasks = subtasks.filter((subtask) => subtask.status === "completed").length;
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
                    <ActionTooltip label={parent.title}>
                      <Pressable
                        className="min-w-0 truncate hover:text-foreground"
                        onClick={() => onSelectTask(parent.entityId)}
                      >
                        {parent.title}
                      </Pressable>
                    </ActionTooltip>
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
                      size="icon-sm"
                      aria-label="Edit task"
                      onClick={startEditing}
                    >
                      <Pencil aria-hidden="true" />
                    </Button>
                  </ActionTooltip>
                )}
                <CopyButton
                  size="icon-sm"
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
                {canArchive && (
                  <TaskActions
                    task={task}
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
              <RecordTitle name={task.title} archived={archived}>
                {taskRead.isError ? (
                  <ContentNotice variant="inline" title="Couldn't load the description" />
                ) : (
                  <RecordDescription
                    description={description}
                    onAdd={startEditing}
                    copyable={false}
                  />
                )}
              </RecordTitle>
            )
          }
          properties={
            <PropertyList>
              <Property label="Status">
                <SelectProperty
                  label="Status"
                  value={task.status}
                  options={taskStatusOptions}
                  onChange={canEdit ? (status) => updateTask({ status }) : undefined}
                />
              </Property>
              <Property label="Priority">
                <SelectProperty
                  label="Priority"
                  value={task.priority}
                  options={taskPriorityOptions}
                  onChange={canEdit ? (priority) => updateTask({ priority }) : undefined}
                />
              </Property>
              <ActorProperty
                kind="task"
                value={task.assigneeActorEntityId}
                actors={
                  canEdit ? assignableActors(detail, task.assigneeActorEntityId) : detail.actors
                }
                onChange={
                  canEdit
                    ? (assigneeActorEntityId) => updateTask({ assigneeActorEntityId })
                    : undefined
                }
                action={
                  canEdit &&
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
              />
              <Property label="Due date">
                <DateProperty
                  label="Due date"
                  value={task.dueDate}
                  highlightOverdue
                  onChange={canEdit ? (dueDate) => updateTask({ dueDate }) : undefined}
                />
              </Property>
              <Property label="Labels">
                <TaskLabelPicker
                  labels={detail.project.taskLabels}
                  value={task.labelIds}
                  disabled={update.isPending}
                  onChange={canEdit ? (labelIds) => updateTask({ labelIds }) : undefined}
                />
              </Property>
            </PropertyList>
          }
        >
          <PanelSection
            id="subtasks"
            empty={!subtasks.length}
            add={
              canEdit &&
              onSubtask && (
                <PanelAddAction
                  label="Add subtask"
                  icon={<ListTodo aria-hidden="true" />}
                  onClick={onSubtask}
                />
              )
            }
            aria-label="Subtasks"
            title="Subtasks"
            count={subtasks.length ? `${doneSubtasks}/${subtasks.length}` : undefined}
            actions={
              canEdit &&
              onSubtask && (
                <RecordSectionAction label="Add subtask" onClick={onSubtask}>
                  <Plus aria-hidden="true" />
                </RecordSectionAction>
              )
            }
          >
            {!subtasks.length && <ContentNotice variant="inline" title="No subtasks" />}
            {!!subtasks.length && (
              <ul className={recordRows}>
                {subtasks.map((subtask) => (
                  <li key={subtask.entityId}>
                    <Item asChild size="xs">
                      <button
                        type="button"
                        className="text-left hover:bg-row-hover"
                        onClick={() => onSelectTask(subtask.entityId)}
                      >
                        <span className="sr-only">{taskStatusLabels[subtask.status]}: </span>
                        <ItemMedia>
                          <TaskStatusIcon status={subtask.status} />
                        </ItemMedia>
                        <ItemContent className="min-w-0">
                          <span className="flex min-w-0 items-center gap-2">
                            <span
                              className={`truncate ${isClosedTask(subtask) || isArchivedTask(subtask) ? "text-muted-foreground" : ""}`}
                            >
                              {subtask.title}
                            </span>
                            {isArchivedTask(subtask) && <Tag className="shrink-0">Archived</Tag>}
                          </span>
                        </ItemContent>
                      </button>
                    </Item>
                  </li>
                ))}
              </ul>
            )}
          </PanelSection>
          <TaskLinks task={task} />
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
              structure={false}
              excludeRelations={["blocks", "duplicates"]}
            />
          </TaskContext>
        </RecordDetailLayout>
      </section>
    </>
  );
}

function SelectProperty<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly SelectOption<T>[];
  onChange?: (value: T) => void;
}) {
  const selected = options.find((option) => option.value === value);
  const content = selected && (
    <span className="flex min-w-0 items-center gap-2">
      <span className="flex size-5 shrink-0 items-center justify-center">{selected.icon}</span>
      <span className="truncate">{selected.label}</span>
    </span>
  );
  if (!onChange) return content ?? <NotSet />;
  return (
    <OptionSelect
      value={value}
      options={options}
      onChange={(next) => {
        if (next !== value) onChange(next);
      }}
      trigger={{
        variant: "ghost",
        size: "sm",
        "aria-label": label,
        className: "-ml-2.5 max-w-full min-w-0",
        children: content,
      }}
      content={{ position: "popper", align: "start", className: "min-w-44" }}
    />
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
        attachments={query.data.attachments}
        href={(attachment) => messageAttachmentUrl(file(attachment.id))}
        previewHref={(attachment) => messageAttachmentPreviewUrl(file(attachment.id))}
      />
    </PanelSection>
  );
}
