import { projectCapabilities } from "@substrate/contracts/access/capabilities";
import {
  taskPriorityValues,
  taskStatusValues,
  type TaskPriority,
  type TaskStatus,
  taskStatusLabels,
} from "@substrate/contracts/tasks";
import {
  taskLinkRelationLabels,
  taskLinkRelations,
  type TaskLinkRelation,
} from "@substrate/contracts/tasks/links";
import { assignableActors } from "@substrate/contracts/tasks/project-access";
import {
  archivedByName,
  hiddenTask,
  isArchivedTask,
  isClosedTask,
  taskRelations,
  type TaskRelation,
} from "@substrate/contracts/tasks/task-list";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";

import { ArchivedNotice } from "./archive/archived-notice";
import { useTaskArchive } from "./archive/use-task-archive";
import { TaskPriorityIcon } from "./cues/task-cues";
import { TaskCreate } from "./editor/task-create";
import { TaskLinkPicker } from "./links/task-link-picker";
import { TaskForm } from "./task-form";
import { TaskMessageContext } from "./task-message-context";
import { TaskMove } from "./task-move";
import { TaskSourceFiles } from "./task-source-files";
import { RecordAttachments } from "@/components/crm/records/record-attachments";
import { RecordConnections } from "@/components/crm/records/record-connections";
import { RecordDiscussion } from "@/components/crm/records/record-discussion";
import { Button } from "@/components/ui/button";
import { DateTimeField } from "@/components/ui/date-time-field";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { formatDate, taskPriorityLabels } from "@/features/records/format";
import { recordQueries, useRecordScope, useTasksWrite } from "@/features/records/queries";
import { recordLinkActions } from "@/features/records/record-links/record-tools";
import { recordRequests, type ProjectTask } from "@/features/records/requests";
import type { OnOpenRecord } from "@/features/records/types";
import { dateOnlyToDate, dateToDateOnly } from "@/features/records/ui/date-only";
import { DetailHeader } from "@/features/records/ui/layout";
import { DetailSection, Property, Row, TaskStatusIcon } from "@/features/records/ui/rows";
import { ActionSheet, ConfirmSheet, PickerSheet } from "@/features/records/ui/sheet";
import {
  EmptyState,
  ErrorState,
  LoadingRows,
  MutationError,
  Notice,
} from "@/features/records/ui/states";
import { usePullRefresh } from "@/features/records/ui/use-pull-refresh";
import type { QueryScope } from "@/queries/keys";
import { Link2, ListTodo, Lock } from "lucide-react-native";

type Props = {
  organizationId: string;
  taskId: string;
  projectId?: string;
  onOpenRecord: OnOpenRecord;
  onClose?: () => void;
  onOpenConversation?: (conversationId: string, messageId?: string) => void;
};

export function TaskDetailView(props: Props) {
  const scope = useRecordScope(props.organizationId);
  const location = useQuery({
    ...recordQueries.taskLocation(scope, props.taskId),
    staleTime: 0,
  });
  const projectId = location.error
    ? undefined
    : (location.data?.projectEntityId ?? props.projectId);
  if (!projectId)
    return (
      <View className="flex-1 bg-surface">
        <DetailHeader
          kind="Task"
          title={location.error ? "Task" : "Loading…"}
          icon={ListTodo}
          onClose={props.onClose}
        />
        {location.error ? (
          <ErrorState
            error={location.error}
            noun="this task"
            onRetry={() => void location.refetch()}
          />
        ) : (
          <LoadingRows label="Loading task" />
        )}
      </View>
    );
  return <TaskInProject {...props} scope={scope} projectId={projectId} />;
}

type Picking = "status" | "priority" | "assignee" | "move" | "linkRelation" | null;

function TaskInProject({
  scope,
  projectId,
  taskId,
  onOpenRecord,
  onClose,
  onOpenConversation,
}: Props & { scope: QueryScope; projectId: string }) {
  const query = useQuery(recordQueries.project(scope, projectId));
  const pull = usePullRefresh(query.refetch);
  const taskRead = useQuery(recordQueries.task(scope, taskId));
  const write = useTasksWrite(scope);
  const [picking, setPicking] = useState<Picking>(null);
  const [editing, setEditing] = useState(false);
  const [addingSubtask, setAddingSubtask] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [linkRelation, setLinkRelation] = useState<TaskLinkRelation | null>(null);
  const [linkMenu, setLinkMenu] = useState<string | null>(null);
  const detail = query.data;
  const listed = detail?.tasks.find((row) => row.entityId === taskId);
  // The project lists open tasks; an archived one opens through its own read.
  const archivedRead = useQuery({
    queryKey: [...recordQueries.task(scope, taskId).queryKey, "archived", projectId],
    queryFn: ({ signal }) =>
      recordRequests.projectTasks(
        { organizationId: scope.organizationId, projectEntityId: projectId, taskEntityIds: taskId },
        { signal },
      ),
    enabled: !!detail && !listed,
    retry: false,
  });
  const task = listed ?? archivedRead.data?.tasks[0];
  const archive = useTaskArchive(scope, projectId);

  if (query.isPending || (detail && !listed && archivedRead.isPending))
    return (
      <View className="flex-1 bg-surface">
        <DetailHeader kind="Task" title="Loading…" icon={ListTodo} onClose={onClose} />
        <LoadingRows label="Loading task" />
      </View>
    );
  if (query.error || !detail || !task)
    return (
      <View className="flex-1 bg-surface">
        <DetailHeader kind="Task" title="Task" icon={ListTodo} onClose={onClose} />
        {query.error ? (
          <ErrorState error={query.error} noun="this task" onRetry={() => void query.refetch()} />
        ) : (
          <EmptyState
            icon={Lock}
            title="This task was deleted or moved"
            description="Open it again from its project."
          />
        )}
      </View>
    );

  const projectArchived = !!detail.project.archivedAt;
  // An archived task is read-only like a task in an archived project, until an editor restores it.
  const taskArchived = isArchivedTask(task);
  const archived = projectArchived || taskArchived;
  const editable = projectCapabilities({ level: detail.level, archived }).canEdit;
  const canArchive = projectCapabilities({
    level: detail.level,
    archived: projectArchived,
  }).canEdit;
  const currentActor = detail.actors.find(
    (actor) => actor.entityId === detail.currentActorEntityId,
  );
  const description = taskRead.data?.description;
  const update = (
    fields: Partial<Pick<ProjectTask, "status" | "priority" | "assigneeActorEntityId" | "dueDate">>,
  ) =>
    write.mutate({
      action: "updateTask",
      projectEntityId: projectId,
      taskEntityId: taskId,
      ...fields,
    });
  const assignee = detail.actors.find((actor) => actor.entityId === task.assigneeActorEntityId);
  const parent =
    detail.tasks.find((row) => row.entityId === task.parentTaskEntityId) ??
    detail.archivedParents.find((row) => row.entityId === task.parentTaskEntityId);
  const subtasks = detail.tasks.filter((row) => row.parentTaskEntityId === taskId);
  const doneSubtasks = subtasks.filter((row) => row.status === "completed").length;
  const links = taskRelations(detail.links, taskId);
  const link = recordLinkActions(scope.organizationId, { kind: "task", id: taskId, projectId });

  return (
    <View className="flex-1 bg-surface" testID="task-detail">
      <DetailHeader
        kind={`Task · ${detail.project.name}`}
        title={task.title}
        icon={ListTodo}
        onClose={onClose}
        onEdit={editable && description !== undefined ? () => setEditing(true) : undefined}
        actions={[
          ...link,
          ...(editable
            ? [{ label: "Move to another project", onPress: () => setPicking("move") }]
            : []),
          ...(canArchive
            ? [
                {
                  label: taskArchived ? "Restore task" : "Archive task",
                  disabled: archive.pendingId === taskId,
                  onPress: () => (taskArchived ? archive.restore(task) : archive.archive(task)),
                },
              ]
            : []),
          ...(editable
            ? [{ label: "Delete task", destructive: true, onPress: () => setDeleting(true) }]
            : []),
        ]}
      />
      {task.archivedAt ? (
        <View className="px-4 pt-3">
          <ArchivedNotice
            kind="task"
            archivedAt={task.archivedAt}
            archivedBy={archivedByName(detail, task.archivedByActorEntityId)}
            restorePending={archive.pendingId === taskId}
            onRestore={canArchive ? () => archive.restore(task) : undefined}
          />
        </View>
      ) : null}
      {!archived && !editable ? <Notice>You can view this task but not change it.</Notice> : null}
      <ScrollView
        refreshControl={
          <RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />
        }
      >
        {write.error && !editing && !addingSubtask && !deleting ? (
          <View className="px-4 pt-2">
            <MutationError error={write.error} />
          </View>
        ) : null}
        <TaskDescription
          failed={!!taskRead.error}
          description={description}
          onAdd={editable && description !== undefined ? () => setEditing(true) : undefined}
        />
        <View className="mt-2 border-t border-border">
          <Property
            label="Status"
            value={taskStatusLabels[task.status]}
            onPress={editable ? () => setPicking("status") : undefined}
          />
          <Property
            label="Priority"
            value={taskPriorityLabels[task.priority]}
            onPress={editable ? () => setPicking("priority") : undefined}
          />
          <Property
            label="Assignee"
            value={assignee?.name ?? (task.assigneeActorEntityId ? "Former member" : null)}
            placeholder="Unassigned"
            onPress={editable ? () => setPicking("assignee") : undefined}
          />
          {editable &&
          currentActor?.assignable &&
          currentActor.entityId !== task.assigneeActorEntityId ? (
            <View className="border-b border-border px-4 py-2 pl-[136px]">
              <Button
                variant="outline"
                size="sm"
                className="self-start"
                disabled={write.isPending}
                onPress={() => update({ assigneeActorEntityId: currentActor.entityId })}
              >
                <Text>Assign to me</Text>
              </Button>
            </View>
          ) : null}
          <View className="min-h-11 flex-row items-center gap-2 border-b border-border px-4 py-1.5">
            <Text className="w-28 text-sm font-normal text-muted-foreground">Due date</Text>
            {editable ? (
              <DateTimeField
                mode="date"
                label="Due date"
                placeholder="No due date"
                clearable
                className="flex-1"
                value={dateOnlyToDate(task.dueDate ?? "")}
                onChange={(date) => update({ dueDate: date ? dateToDateOnly(date) : null })}
              />
            ) : (
              <Text className="flex-1 text-sm">{formatDate(task.dueDate) || "No due date"}</Text>
            )}
          </View>
          <Property
            label="Project"
            value={detail.project.name}
            onPress={() => onOpenRecord({ kind: "project", id: projectId })}
          />
          {task.parentTaskEntityId ? (
            <Property
              label="Parent"
              value={parent?.title ?? hiddenTask}
              onPress={
                parent
                  ? () => onOpenRecord({ kind: "task", id: parent.entityId, projectId })
                  : undefined
              }
            />
          ) : null}
        </View>
        <DetailSection
          title={subtasks.length ? `Subtasks  ${doneSubtasks}/${subtasks.length}` : "Subtasks"}
          action={
            editable ? { label: "Add subtask", onPress: () => setAddingSubtask(true) } : undefined
          }
        >
          {subtasks.length ? (
            subtasks.map((row) => (
              <Row
                key={row.entityId}
                title={row.title}
                muted={isClosedTask(row)}
                leading={<TaskStatusIcon status={row.status} />}
                accessibilityLabel={`${taskStatusLabels[row.status]}: ${row.title}`}
                chevron
                onPress={() => onOpenRecord({ kind: "task", id: row.entityId, projectId })}
              />
            ))
          ) : (
            <Text className="px-4 py-3 text-sm text-muted-foreground">No subtasks</Text>
          )}
        </DetailSection>
        <DetailSection
          title="Linked tasks"
          count={links.length || undefined}
          action={
            editable
              ? { label: "Link a task", icon: Link2, onPress: () => setPicking("linkRelation") }
              : undefined
          }
        >
          {links.length ? (
            links.map((link) => (
              <Row
                key={link.id}
                title={link.other?.title ?? hiddenTask}
                subtitle={`${taskLinkRelationLabels[link.relation]}${link.other ? ` · ${link.other.projectName}` : ""}${link.blocking ? " · Blocking" : ""}`}
                leading={link.other ? <TaskStatusIcon status={link.other.status} /> : undefined}
                onPress={() => {
                  if (editable) setLinkMenu(link.id);
                  else if (link.other)
                    onOpenRecord({
                      kind: "task",
                      id: link.other.entityId,
                      projectId: link.other.projectEntityId,
                    });
                }}
                chevron={!editable && !!link.other}
              />
            ))
          ) : (
            <Text className="px-4 py-3 text-sm text-muted-foreground">No linked tasks.</Text>
          )}
        </DetailSection>
        <RecordConnections
          scope={scope}
          entityId={taskId}
          structure={false}
          excludeRelations={["blocks", "duplicates"]}
          editable={editable}
          onOpenRecord={onOpenRecord}
        />
        <RecordDiscussion
          scope={scope}
          entityId={taskId}
          archived={archived}
          conversationId={task.discussionConversationId}
          onOpenConversation={onOpenConversation}
          onOpenRecord={onOpenRecord}
        />
        <RecordAttachments
          scope={scope}
          target={{ organizationId: scope.organizationId, entityId: taskId }}
          editable={editable}
          noun="task"
        />
        <TaskSourceFiles
          scope={scope}
          projectEntityId={projectId}
          taskEntityId={taskId}
          onOpenConversation={onOpenConversation}
        />
        <TaskMessageContext
          scope={scope}
          entityId={taskId}
          onOpenConversation={onOpenConversation}
        />
        <View className="h-10" />
      </ScrollView>

      {picking === "status" ? (
        <PickerSheet
          title="Status"
          value={task.status}
          choices={taskStatusValues.map((value) => ({
            value,
            label: taskStatusLabels[value],
            icon: <TaskStatusIcon status={value} />,
          }))}
          onSelect={(status: TaskStatus) => update({ status })}
          onClose={() => setPicking(null)}
        />
      ) : null}
      {picking === "priority" ? (
        <PickerSheet
          title="Priority"
          value={task.priority}
          choices={taskPriorityValues.toReversed().map((value) => ({
            value,
            label: taskPriorityLabels[value],
            icon: <TaskPriorityIcon priority={value} />,
          }))}
          onSelect={(priority: TaskPriority) => update({ priority })}
          onClose={() => setPicking(null)}
        />
      ) : null}
      {picking === "assignee" ? (
        <PickerSheet
          title="Assignee"
          searchable
          value={task.assigneeActorEntityId ?? "unassigned"}
          choices={[
            { value: "unassigned", label: "Unassigned" },
            ...assignableActors(detail, task.assigneeActorEntityId).map((actor) => ({
              value: actor.entityId,
              label: actor.name,
              description: actor.type === "agent" ? "Agent" : undefined,
            })),
          ]}
          onSelect={(value) =>
            update({ assigneeActorEntityId: value === "unassigned" ? null : value })
          }
          onClose={() => setPicking(null)}
        />
      ) : null}
      {picking === "move" ? (
        <TaskMove
          scope={scope}
          currentProjectId={projectId}
          taskId={taskId}
          pending={write.isPending}
          error={write.error}
          onClose={() => setPicking(null)}
          onSave={(destination, parentTaskEntityId) =>
            write.mutate(
              {
                action: "moveTask",
                projectEntityId: projectId,
                taskEntityId: taskId,
                destinationProjectEntityId: destination,
                parentTaskEntityId,
              },
              {
                onSuccess: () => {
                  setPicking(null);
                  onOpenRecord({ kind: "task", id: taskId, projectId: destination });
                },
              },
            )
          }
        />
      ) : null}
      {picking === "linkRelation" ? (
        <PickerSheet
          title="Link type"
          value={null}
          choices={taskLinkRelations.map((value) => ({
            value,
            label: taskLinkRelationLabels[value],
          }))}
          onSelect={setLinkRelation}
          onClose={() => setPicking(null)}
        />
      ) : null}
      {linkRelation ? (
        <TaskLinkPicker
          scope={scope}
          taskId={taskId}
          currentProjectId={projectId}
          title={`${taskLinkRelationLabels[linkRelation]}…`}
          onSelect={(otherTaskEntityId) =>
            write.mutate({
              action: "addTaskLink",
              projectEntityId: projectId,
              taskEntityId: taskId,
              relation: linkRelation,
              otherTaskEntityId,
            })
          }
          onClose={() => setLinkRelation(null)}
        />
      ) : null}
      {linkMenu ? (
        <LinkMenu
          link={links.find((link) => link.id === linkMenu)}
          onClose={() => setLinkMenu(null)}
          onOpen={(other) =>
            onOpenRecord({ kind: "task", id: other.entityId, projectId: other.projectEntityId })
          }
          onRemove={() =>
            write.mutate({
              action: "removeTaskLink",
              projectEntityId: projectId,
              taskEntityId: taskId,
              linkId: linkMenu,
            })
          }
        />
      ) : null}
      {editing && description !== undefined ? (
        <TaskForm
          task={{ ...task, description }}
          actors={assignableActors(detail, task.assigneeActorEntityId)}
          pending={write.isPending}
          error={write.error}
          onClose={() => {
            write.reset();
            setEditing(false);
          }}
          onSubmit={(draft) =>
            write.mutate(
              { action: "updateTask", projectEntityId: projectId, taskEntityId: taskId, ...draft },
              { onSuccess: () => setEditing(false) },
            )
          }
        />
      ) : null}
      {addingSubtask ? (
        <TaskCreate
          scope={scope}
          detail={detail}
          parentTaskEntityId={taskId}
          onClose={() => setAddingSubtask(false)}
          onCreated={(id) => {
            setAddingSubtask(false);
            onOpenRecord({ kind: "task", id, projectId });
          }}
        />
      ) : null}
      {deleting ? (
        <ConfirmSheet
          title="Delete this task?"
          description={
            subtasks.length
              ? "This also deletes all its subtasks, including nested subtasks. You can't undo this."
              : "You can't undo this."
          }
          confirmLabel="Delete"
          destructive
          pending={write.isPending}
          error={write.error}
          onCancel={() => setDeleting(false)}
          onConfirm={() =>
            write.mutate(
              { action: "deleteTask", projectEntityId: projectId, taskEntityId: taskId },
              {
                onSuccess: () => {
                  setDeleting(false);
                  onClose?.();
                },
              },
            )
          }
        />
      ) : null}
    </View>
  );
}

/** The description under the title, as the web `RecordDescription`. */
function TaskDescription({
  failed,
  description,
  onAdd,
}: {
  failed: boolean;
  description: string | null | undefined;
  onAdd?: () => void;
}) {
  if (failed)
    return (
      <Text className="px-4 py-2 text-sm text-muted-foreground">
        Couldn&apos;t load the description
      </Text>
    );
  if (description)
    return (
      <Text className="px-4 py-2 text-sm" selectable>
        {description}
      </Text>
    );
  if (!onAdd) return null;
  return (
    <Pressable role="button" pressScale={false} onPress={onAdd} className="self-start px-4 py-2">
      <Text className="text-sm text-muted-foreground">Add a description</Text>
    </Pressable>
  );
}

type LinkEnd = NonNullable<TaskRelation["other"]>;

function LinkMenu({
  link,
  onClose,
  onOpen,
  onRemove,
}: {
  link: TaskRelation | undefined;
  onClose: () => void;
  onOpen: (other: LinkEnd) => void;
  onRemove: () => void;
}) {
  if (!link) return null;
  const other = link.other;
  return (
    <ActionSheet
      title={other?.title ?? "Linked task"}
      onClose={onClose}
      actions={[
        ...(other ? [{ label: "Open task", onPress: () => onOpen(other) }] : []),
        { label: "Remove link", destructive: true, onPress: onRemove },
      ]}
    />
  );
}
