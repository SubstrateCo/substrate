import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { useId, useRef, useState, type ReactNode } from "react";

import { TaskPointerSensor } from "../drag/task-pointer-sensor";
import { TaskCreateForm } from "../editor/task-form";
import { blockedTaskIds } from "../links/task-relations";
import {
  defaultTaskFilters,
  filterTasks,
  hasActiveFilters,
  taskAssignees,
  type TaskFilters,
} from "../list/task-filters";
import { TaskListItem, TaskAssigneeAvatar, TaskPriorityCue } from "../list/task-list-item";
import { TaskListToolbar } from "../list/task-list-toolbar";
import { TaskOpenLink } from "../task-open-link";
import type { ProjectDetail, Task } from "../types";
import {
  configuredTaskGroups,
  quickCompletion,
  taskState,
  taskStateWrite,
  taskVariant,
} from "./task-runtime";
import { TaskStateMenu } from "./task-state-menu";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useFocusReturn } from "@/components/feedback/dialogs/use-focus-return";
import { ViewOptionControl, type FilterValue, type FilterField } from "@/components/filters";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { Board, BoardCard, BoardColumn } from "@/components/layout/board";
import { PageBody } from "@/components/layout/page-layout";
import { DueDate } from "@/components/time/due-date";
import { Heading } from "@/components/ui/heading";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useTaskUpdate } from "@/queries/tasks/mutations";
import {
  DndContext,
  DragOverlay,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { Check, Columns3, ListTodo, Plus, Rows3, Tag } from "lucide-react";

const views = [
  { value: "list", label: "List", icon: ListTodo },
  { value: "board", label: "Board", icon: Columns3 },
] as const;
const groupOptions = [
  { value: "state", label: "Status" },
  { value: "type", label: "Type" },
] as const;

export function ConfiguredTaskList({
  detail,
  configuration,
  canEdit,
  selectedId,
  onSelect,
  onCreate,
}: {
  detail: ProjectDetail;
  configuration: ProjectTaskConfiguration;
  canEdit: boolean;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCreate?: (status?: Task["status"]) => void;
  onShowArchived?: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const [view, setView] = useState<"list" | "board">("list");
  const [groupBy, setGroupBy] = useState<"state" | "type">("state");
  const [filters, setFilters] = useState<TaskFilters>(defaultTaskFilters);
  const [configuredFilters, setConfiguredFilters] = useState<FilterValue<"type" | "state">>({});
  const [creating, setCreating] = useState<{ stateId?: string; variantId?: string }>();
  const [activeId, setActiveId] = useState<string>();
  const createButton = useRef<HTMLButtonElement>(null);
  const focus = useFocusReturn(createButton);
  const update = useTaskUpdate(organizationId, detail.project.entityId, {
    errorMessage: "Couldn’t change the task status.",
  });
  const sensors = useSensors(
    useSensor(TaskPointerSensor, { activationConstraint: { distance: 6 } }),
  );
  const blocked = blockedTaskIds(detail.links, detail.tasks);
  const liveTasks = detail.tasks.filter((task) => !task.archivedAt);
  const tasks = filterTasks(liveTasks, filters, blocked).filter(
    (task) =>
      (!configuredFilters.type?.values.length ||
        configuredFilters.type.values.includes(taskVariant(task)?.id ?? "")) &&
      (!configuredFilters.state?.values.length ||
        configuredFilters.state.values.includes(taskState(task)?.id ?? "")),
  );
  const stateGroups = configuredTaskGroups(configuration, tasks);
  const groups =
    groupBy === "state"
      ? stateGroups
      : configuration.catalog.variants.map((variant) => ({
          id: variant.id,
          name: variant.name,
          tasks: tasks.filter((task) => taskVariant(task)?.id === variant.id),
        }));
  const active = liveTasks.find((task) => task.entityId === activeId);
  const changeState = (id: string, stateId: string) => {
    const task = liveTasks.find((candidate) => candidate.entityId === id);
    const variant = task && taskStateWrite(task, stateId);
    if (canEdit && variant && !update.isPending) update.mutate({ taskEntityId: id, variant });
  };
  const creationTarget = (groupId: string) => {
    const state = stateGroups.find((group) => group.id === groupId);
    const variant =
      groupBy === "type"
        ? configuration.catalog.variants.find(
            (candidate) => candidate.id === groupId && !candidate.retired,
          )
        : configuration.catalog.variants.find(
            (candidate) => candidate.lifecycleId === state?.lifecycle.id && !candidate.retired,
          );
    if (
      !variant ||
      (groupBy === "state" &&
        (state?.state.retired ||
          (state?.lifecycle.transitions !== undefined &&
            state.lifecycle.initialStateId !== groupId)))
    )
      return;
    return { variantId: variant.id, stateId: groupBy === "state" ? groupId : undefined };
  };
  const startCreation = (groupId: string) => {
    const target = creationTarget(groupId);
    if (!canEdit || !onCreate || !target) return;
    focus.remember();
    setCreating(target);
  };
  const filterFields: FilterField<"type" | "state">[] = [
    ...(configuration.catalog.variants.length > 1
      ? [
          {
            id: "type" as const,
            label: "Type",
            icon: Tag,
            kind: "option" as const,
            multiple: true,
            options: configuration.catalog.variants.map((variant) => ({
              value: variant.id,
              label: variant.name,
            })),
          },
        ]
      : []),
    {
      id: "state",
      label: "Status",
      icon: ListTodo,
      kind: "option",
      multiple: true,
      options: configuredTaskGroups(configuration, liveTasks).map((group) => ({
        value: group.id,
        label: group.name,
      })),
    },
  ];
  const item = (task: Task, board: boolean) => {
    const assignee = detail.actors.find((actor) => actor.entityId === task.assigneeActorEntityId);
    const pending = update.isPending && update.variables.taskEntityId === task.entityId;
    if (!board)
      return (
        <TaskListItem
          key={task.entityId}
          task={task}
          assignee={assignee}
          parentTitle={
            detail.tasks.find((parent) => parent.entityId === task.parentTaskEntityId)?.title
          }
          labels={detail.project.taskLabels}
          blocked={blocked.has(task.entityId)}
          selected={selectedId === task.entityId}
          onSelect={onSelect}
          onStateChange={canEdit ? changeState : undefined}
          statusPending={pending}
        />
      );
    return (
      <ConfiguredBoardCard
        key={task.entityId}
        task={task}
        selected={task.entityId === selectedId}
        onSelect={onSelect}
        onChange={canEdit ? changeState : undefined}
        pending={pending}
        assignee={assignee}
      />
    );
  };
  return (
    <section aria-label="Project tasks" className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      <PageBody
        variant="pane"
        scroll={view === "list" ? "body" : "content"}
        header={
          <TaskListToolbar
            filters={filters}
            onChange={setFilters}
            assignees={taskAssignees(detail.actors, liveTasks)}
            labels={detail.project.taskLabels}
            filtered={hasActiveFilters(filters) || Object.keys(configuredFilters).length > 0}
            shown={tasks.length}
            total={liveTasks.length}
            configurationFilters={{
              fields: filterFields,
              value: configuredFilters,
              onChange: setConfiguredFilters,
            }}
            viewControl={
              <>
                {configuration.catalog.variants.length > 1 && (
                  <ViewOptionControl
                    label="Group by"
                    icon={Rows3}
                    options={groupOptions}
                    value={groupBy}
                    onValueChange={setGroupBy}
                  />
                )}
                <SegmentedControl
                  aria-label="Task view"
                  value={view}
                  options={views}
                  onValueChange={setView}
                />
              </>
            }
          />
        }
      >
        <DndContext
          sensors={sensors}
          collisionDetection={pointerWithin}
          onDragStart={({ active }) =>
            setActiveId(String(active.data.current?.taskId ?? active.id))
          }
          onDragCancel={() => setActiveId(undefined)}
          onDragEnd={({ active, over }) => {
            setActiveId(undefined);
            if (over)
              changeState(String(active.data.current?.taskId ?? active.id), String(over.id));
          }}
        >
          {view === "board" ? (
            <div className="min-h-0 flex-1 overflow-auto p-6">
              <Board aria-label="Tasks by status">
                {groups.map((group) => (
                  <ConfiguredGroup
                    key={group.id}
                    group={group}
                    board
                    disabled={
                      groupBy !== "state" ||
                      !canEdit ||
                      update.isPending ||
                      (!!active && !taskStateWrite(active, group.id))
                    }
                    onCreate={
                      canEdit && onCreate && creationTarget(group.id)
                        ? () => startCreation(group.id)
                        : undefined
                    }
                  >
                    {group.tasks.map((task) => item(task, true))}
                  </ConfiguredGroup>
                ))}
              </Board>
            </div>
          ) : (
            <div className="pb-6">
              {groups.map((group) => (
                <ConfiguredGroup
                  key={group.id}
                  group={group}
                  disabled={
                    groupBy !== "state" ||
                    !canEdit ||
                    update.isPending ||
                    (!!active && !taskStateWrite(active, group.id))
                  }
                  onCreate={
                    canEdit && onCreate && creationTarget(group.id)
                      ? () => startCreation(group.id)
                      : undefined
                  }
                >
                  {group.tasks.map((task) => item(task, false))}
                </ConfiguredGroup>
              ))}
            </div>
          )}
          <DragOverlay dropAnimation={null}>
            {active && (
              <BoardCard overlay size="sm">
                {active.title}
              </BoardCard>
            )}
          </DragOverlay>
        </DndContext>
        {!groups.length && <ContentNotice icon={ListTodo} title="No tasks yet" />}
      </PageBody>
      {creating && (
        <TaskCreateForm
          detail={detail}
          initialStateId={creating.stateId}
          initialVariantId={creating.variantId}
          onSaved={(id) => {
            setCreating(undefined);
            onSelect(id);
          }}
          onCancel={() => setCreating(undefined)}
          onRestoreFocus={focus.restore}
        />
      )}
    </section>
  );
}

function ConfiguredGroup({
  group,
  board = false,
  disabled,
  onCreate,
  children,
}: {
  group: { id: string; name: string; tasks: Task[] };
  board?: boolean;
  disabled: boolean;
  onCreate?: () => void;
  children: ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: group.id, disabled });
  const id = useId();
  if (board)
    return (
      <BoardColumn
        ref={setNodeRef}
        label={group.name}
        listLabel={`${group.name} tasks`}
        count={group.tasks.length}
        onAdd={onCreate}
        addLabel={`Add task to ${group.name}`}
        isOver={isOver}
        empty={group.tasks.length ? undefined : "No tasks"}
      >
        {children}
      </BoardColumn>
    );
  return (
    <section
      ref={setNodeRef}
      aria-labelledby={id}
      className={isOver ? "bg-row-highlight" : undefined}
    >
      <div className="flex items-center gap-2 px-6 py-2">
        <Heading id={id} level={2} variant="label">
          {group.name}
        </Heading>
        <span className="flex-1 text-xs text-muted-foreground">{group.tasks.length}</span>
        {onCreate && (
          <IconAction size="icon-xs" label={`Add task to ${group.name}`} onClick={onCreate}>
            <Plus aria-hidden />
          </IconAction>
        )}
      </div>
      <ul>{children}</ul>
    </section>
  );
}

function ConfiguredBoardCard({
  task,
  selected,
  onSelect,
  onChange,
  pending,
  assignee,
}: {
  task: Task;
  selected: boolean;
  onSelect: (id: string) => void;
  onChange?: (id: string, stateId: string) => void;
  pending: boolean;
  assignee?: ProjectDetail["actors"][number];
}) {
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id: task.entityId,
    disabled: !onChange || pending,
  });
  const completion = quickCompletion(task);
  return (
    <BoardCard ref={setNodeRef} size="sm" selected={selected} dragging={isDragging} {...listeners}>
      <TaskOpenLink
        task={task}
        dragging={isDragging}
        onClick={() => onSelect(task.entityId)}
        focus="stretched"
        className="line-clamp-2 font-medium"
      >
        {task.title}
      </TaskOpenLink>
      <div className="relative z-10 flex items-center gap-2 text-xs text-muted-foreground">
        <TaskStateMenu task={task} onChange={onChange} disabled={pending} />
        <span className="min-w-0 flex-1 truncate">{taskState(task)?.name}</span>
        {completion && onChange && (
          <IconAction
            size="icon-xs"
            label={`Complete ${task.title}`}
            disabled={pending}
            onClick={() => onChange(task.entityId, completion.id)}
          >
            <Check aria-hidden />
          </IconAction>
        )}
        <TaskPriorityCue priority={task.priority} board />
        <TaskAssigneeAvatar assignee={assignee} assigned={!!task.assigneeActorEntityId} />
      </div>
      {task.dueDate && (
        <span className="text-xs text-muted-foreground">
          <DueDate value={task.dueDate} />
        </span>
      )}
    </BoardCard>
  );
}
