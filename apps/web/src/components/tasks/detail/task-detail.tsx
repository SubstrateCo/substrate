import { taskCapabilities } from "@substrate/contracts/access/capabilities";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { createContext, Fragment, useContext, useId, useState, type ReactNode } from "react";

import { archivedByName, useTaskArchive } from "../archive/archive-actions";
import { ArchivedNotice } from "../archive/archived-task-list";
import { TaskEditForm } from "../editor/task-form";
import { TaskLinks } from "../links/task-links";
import { ProjectIcon } from "../projects/project-icon";
import type { ProjectDetail } from "../types";
import { useTaskFields } from "../use-task-fields";
import { TaskActions } from "./actions/task-actions";
import { resolveTaskDetail } from "./resolve-task-detail";
import { TaskBlockers } from "./task-blockers";
import {
  TaskCustomField,
  TaskTypeProperty,
  TaskWorkflowProperty,
  type TaskConfigurationPatch,
} from "./task-configuration-properties";
import { TaskDescription } from "./task-description";
import { TaskConfiguredLayout } from "./task-layout";
import { TaskProperties } from "./task-properties";
import { TaskSubtasks } from "./task-subtasks";
import {
  getMessageAttachmentTextPreview,
  messageAttachmentPlaybackUrl,
  messageAttachmentPreviewUrl,
  messageAttachmentUrl,
  type TaskAttachmentTarget,
} from "@/api/files/attachments";
import { RecordAttachments } from "@/components/attachments/record-attachments";
import { RecordDiscussion } from "@/components/discussions/record-discussion";
import { WorkDiscussions } from "@/components/discussions/work-discussions";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { CopyButton } from "@/components/feedback/actions/copy-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useFocusAfterRender } from "@/components/feedback/dialogs/use-focus-after-render";
import { UnsavedChangesGuard } from "@/components/feedback/unsaved/unsaved-changes-guard";
import { useRegisterDraft } from "@/components/feedback/unsaved/unsaved-drafts-context";
import { PageSheet } from "@/components/layout/sheet/page-sheet";
import { MessageAttachments } from "@/components/messaging/messages/attachments/message-attachments";
import { useRecordFieldValues } from "@/components/objects/use-record-field-values";
import { RecordActivity } from "@/components/records/activity/record-activity";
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
import { useMinWidth } from "@/hooks/media/use-media-query";
import { useShareLink } from "@/hooks/navigation/use-share-link";
import { messageLink, workLink } from "@/lib/navigation/record-links";
import { hiddenTask, isArchivedTask } from "@/lib/tasks/task-status";
import { useReadRecordNotifications } from "@/queries/context/notifications/mutations";
import { taskSourceAttachmentsOptions } from "@/queries/files/attachments";
import { useRecordSectionsPending } from "@/queries/records/detail-readiness";
import { useTaskUpdate } from "@/queries/tasks/mutations";
import { projectTaskOptions, taskQueryOptions } from "@/queries/tasks/options";
import { useTaskConfiguration } from "@/queries/tasks/use-task-configuration";
import { ChevronRight, Pencil, Share2 } from "lucide-react";

const TaskInspectorActive = createContext(true);
const taskPropertyItems = ["status", "assignee", "dueDate", "priority", "labels"] as const;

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

export type TaskInspectorDetail = Pick<
  ProjectDetail,
  "project" | "level" | "actors" | "tasks" | "links"
> &
  Partial<Pick<ProjectDetail, "archivedParents">> & {
    currentActorEntityId: string;
  };

export function TaskDetailContent({
  detail,
  task,
  projectEntityId,
  taskId,
  onSelectTask,
  onSubtask,
  visible,
}: TaskSelection & {
  detail: TaskInspectorDetail;
  task: ProjectDetail["tasks"][number];
}) {
  const { organizationId } = useWorkspaceScope();
  const configuration = useTaskConfiguration(organizationId, projectEntityId).data;
  const { display, editable, read } = useTaskFields(projectEntityId);
  const archive = useTaskArchive(organizationId);
  const shareLink = useShareLink();
  const parentId = display.parent ? task.parentTaskEntityId : null;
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
  const taskRead = useQuery({ ...taskQueryOptions(organizationId, taskId), enabled: visible });
  const update = useTaskUpdate(organizationId, projectEntityId, {
    errorMessage: "Couldn’t update this task. Your change was undone.",
  });
  const mobile = !useMinWidth("sm");
  const [editDirty, setEditDirty] = useState(false);
  const dirty = useContext(TaskInspectorActive) && editDirty;
  useRegisterDraft(taskId, dirty);
  const [editing, setEditing] = useState(false);
  const editButtonId = useId();
  const focusAfterRender = useFocusAfterRender();

  const archived = isArchivedTask(task);
  const { canEdit, canArchive, canDelete } = taskCapabilities({
    level: detail.level,
    archived,
    projectArchived: !!detail.project.archivedAt,
  });
  const relations = useRecordFieldValues({
    objectKey: "task",
    entityId: taskId,
    canEdit,
    enabled: visible,
    editable,
  });
  if (editing && sectionsPending) setEditing(false);
  if (sectionsPending || (visible && taskRead.isPending))
    return <RecordDetailLoading label="task" />;

  const parent = listedParent ?? unlistedParent.data;
  const description = display.description ? taskRead.data?.description : undefined;
  const archivePending = archive.pendingId === task.entityId;
  const updateTask = (patch: TaskConfigurationPatch) =>
    update.mutate({ taskEntityId: task.entityId, ...patch });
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
  const textReady = !display.description || description !== undefined;
  const startEditing =
    canEdit && editable("title") && textReady ? () => setEditing(true) : undefined;
  const subtasks = detail.tasks.filter(
    (candidate) => candidate.parentTaskEntityId === task.entityId,
  );
  const configuredTask = { ...task, ...taskRead.data };
  const { layout, catalog, variant, workflow, waitingForWorkflow, fields } = resolveTaskDetail(
    configuration,
    configuredTask.variants,
    read,
    Object.keys(relations.fields),
  );
  const configurationProps = {
    task: configuredTask,
    canEdit,
    pending: update.isPending,
    onChange: updateTask,
  };
  const customFields = Object.fromEntries(
    fields.map(({ id, scalar, readable }) => [
      id,
      scalar ? (
        <TaskCustomField
          key={`${task.entityId}:${id}`}
          {...configurationProps}
          readable={readable}
          canEdit={canEdit && readable && editable(id)}
          field={scalar}
        />
      ) : (
        relations.fields[id]
      ),
    ]),
  );
  const visibleProperties = taskPropertyItems.filter((id) => {
    if (id === "status" && waitingForWorkflow) return false;
    return id === "labels" || display[id];
  });
  const properties = (items: readonly string[] = visibleProperties) => (
    <TaskProperties
      editable={editable}
      task={task}
      detail={detail}
      canEdit={canEdit}
      pending={update.isPending}
      onChange={updateTask}
      items={items}
      status={workflow && <TaskWorkflowProperty {...configurationProps} workflow={workflow} />}
      currentActor={detail.actors.find((actor) => actor.entityId === detail.currentActorEntityId)}
    />
  );
  const sections = {
    blockers: display.status && (
      <TaskBlockers links={detail.links} taskId={task.entityId} organizationId={organizationId} />
    ),
    ...(display.description && {
      description:
        !editing &&
        (taskRead.isError ? (
          <ContentNotice variant="inline" title="Couldn't load the description" />
        ) : (
          <TaskDescription
            description={description}
            onEdit={editable("description") ? startEditing : undefined}
          />
        )),
    }),
    ...(display.parent && {
      subtasks: (
        <TaskSubtasks
          showStatus={display.status}
          key={task.entityId}
          tasks={subtasks}
          onSelect={onSelectTask}
          onAdd={canEdit ? onSubtask : undefined}
        />
      ),
    }),
    links: (
      <TaskLinks key={task.entityId} showStatus={display.status} task={task} detail={detail} />
    ),
    attachments: (
      <RecordAttachments
        key={`${organizationId}:${task.entityId}`}
        entityType="task"
        entityId={task.entityId}
        canEdit={canEdit}
        visible={visible}
      />
    ),
    sourceAttachments: (
      <TaskSourceAttachments
        key={`${organizationId}:${task.entityId}:source`}
        target={{
          organizationId,
          projectEntityId: detail.project.entityId,
          taskEntityId: task.entityId,
        }}
        visible={visible}
      />
    ),
    discussion: (
      <RecordDiscussion
        visible={visible}
        entityId={task.entityId}
        archived={!!detail.project.archivedAt || archived}
      />
    ),
    context: (
      <>
        <WorkDiscussions entityId={task.entityId} visible={visible} omitOwnDiscussion />
        <RelatedPanel
          entityId={task.entityId}
          canEdit={canEdit}
          show="links"
          excludeRelations={["blocks", "duplicates"]}
        />
        <RecordActivity entityId={task.entityId} label="Task activity" visible={visible} />
      </>
    ),
  };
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
                  restorePending={archivePending}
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
              {display.project && <ProjectIcon image={detail.project.image} className="size-3.5" />}
              {display.project && (
                <span className="truncate" title={detail.project.name}>
                  {detail.project.name}
                </span>
              )}
              {parentId && (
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
                  <ActionTooltip
                    label={editable("description") ? "Edit title and description" : "Edit title"}
                  >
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
                {mobile && shareLink && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      void shareLink(
                        workLink(organizationId, projectEntityId, task.entityId),
                        "Couldn’t share task link",
                      )
                    }
                  >
                    <Share2 aria-hidden="true" />
                    Share task link
                  </Button>
                )}
                {(canArchive || canDelete) && (
                  <TaskActions
                    canMove={canEdit && display.project && display.parent}
                    canDelete={canDelete}
                    task={task}
                    embedded={mobile}
                    archivePending={archivePending}
                    onArchive={
                      canArchive
                        ? () => (archived ? archive.restore(task) : archive.archive(task))
                        : undefined
                    }
                  />
                )}
              </>
            ),
          }}
          title={
            editing && canEdit ? (
              <TaskEditForm
                editable={editable}
                detail={detail}
                task={{ ...task, description: taskRead.data?.description ?? "" }}
                onDirtyChange={setEditDirty}
                onDone={stopEditing}
              />
            ) : (
              <RecordTitle name={task.title} archived={archived} />
            )
          }
          properties={
            <>
              {catalog && (
                <TaskTypeProperty {...configurationProps} catalog={catalog} selected={variant} />
              )}
              {!layout && properties()}
              {!layout && Object.values(customFields)}
              {relations.notice}
            </>
          }
        >
          {layout ? (
            <TaskConfiguredLayout
              key={`${task.entityId}:${layout.id}`}
              layout={layout}
              items={{
                ...Object.fromEntries(visibleProperties.map((id) => [id, properties([id])])),
                ...customFields,
                ...sections,
              }}
            />
          ) : (
            Object.entries(sections).map(([id, section]) => <Fragment key={id}>{section}</Fragment>)
          )}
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
        audioTarget={(attachment) => file(attachment.id)}
        href={(attachment) => messageAttachmentUrl(file(attachment.id))}
        playbackHref={(attachment) => messageAttachmentPlaybackUrl(file(attachment.id))}
        previewHref={(attachment) => messageAttachmentPreviewUrl(file(attachment.id))}
      />
    </PanelSection>
  );
}
