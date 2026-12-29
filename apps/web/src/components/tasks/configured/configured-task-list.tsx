import type { ProjectTaskConfiguration } from "@substrate/contracts/tasks/configuration";

import { useId, useRef, useState, type ReactNode } from "react";

import { TaskBoardLanes } from "../board/task-board";
import { taskSwimlanes, type TaskLane } from "../board/task-swimlanes";
import { taskTitle } from "../display-names";
import { TaskPointerSensor } from "../drag/task-pointer-sensor";
import { TaskCreateForm } from "../editor/task-form";
import { useTaskLabels } from "../labels/use-task-labels";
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
import { TaskStatusSection } from "../list/task-status-section";
import { useTaskViewOptions } from "../list/task-view-options";
import type { TaskDisplayFields } from "../task-fields";
import { TaskOpenLink } from "../task-open-link";
import type { ProjectDetail, Task } from "../types";
import {
  configuredTaskGroups,
  quickCompletion,
  taskForView,
  taskState,
  taskStateWrite,
  taskTypeGroups,
  taskVariant,
} from "./task-runtime";
import { TaskStateMenu } from "./task-state-menu";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useFocusReturn } from "@/components/feedback/dialogs/use-focus-return";
import type { FilterValue, FilterField } from "@/components/filters";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { BoardCard, BoardColumn } from "@/components/layout/board";
import { PageBody } from "@/components/layout/page-layout";
import { DueDate } from "@/components/time/due-date";
import { Button } from "@/components/ui/button";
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
import { Archive, Check, Columns3, ListTodo, Plus, Tag } from "lucide-react";

const views = [
  { value: "list", label: "List", icon: ListTodo },
  { value: "board", label: "Board", icon: Columns3 },
] as const;

export function ConfiguredTaskList({
  display,
  detail,
  configuration,
  canEdit,
  selectedId,
  onSelect,
  onCreate,
  onShowArchived,
}: {
  display: TaskDisplayFields;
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
  const [saved, setFilters] = useState<TaskFilters>(defaultTaskFilters);
  const [selectedFilters, setConfiguredFilters] = useState<FilterValue<"type" | "state">>({});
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
  const liveTasks = detail.tasks
    .filter((task) => !task.archivedAt)
    .map((task) => taskForView(task, configuration.catalogRevision));
  const { groupBy, swimlane, controls, filters, fields } = useTaskViewOptions(
    view,
    liveTasks,
    detail.project.taskLabels,
    saved,
    display,
    configuration.catalog,
  );
  const stateGroups = configuredTaskGroups(configuration, liveTasks);
  const configuredFilters: FilterValue<"type" | "state"> = {};
  for (const field of ["type", "state"] as const) {
    const selected = selectedFilters[field];
    if (!selected || !fields[field]) continue;
    const options = field === "type" ? configuration.catalog.variants : stateGroups;
    const values = selected.values.filter((id) =>
      options.some((option) => option.id === id && id !== "unconfigured"),
    );
    if (values.length) configuredFilters[field] = { ...selected, values };
  }
  const filtered = hasActiveFilters(filters);
  let tasks =
    filtered || filters.sort !== "default" ? filterTasks(liveTasks, filters, blocked) : liveTasks;
  const types = configuredFilters.type && new Set(configuredFilters.type.values);
  const states = configuredFilters.state && new Set(configuredFilters.state.values);
  if (types || states) {
    tasks = tasks.filter(
      (task) =>
        (!types || types.has(taskVariant(task)?.id ?? "")) &&
        (!states || states.has(taskState(task)?.id ?? "")),
    );
  }
  const active =
    activeId === undefined ? undefined : tasks.find((task) => task.entityId === activeId);
  const changeState = (id: string, stateId: string) => {
    if (!display.status) return;
    const task = tasks.find((candidate) => candidate.entityId === id);
    const variant = task && taskState(task) && taskStateWrite(task, stateId);
    if (canEdit && variant && !update.isPending) update.mutate({ taskEntityId: id, variant });
  };
  const creationTarget = (groupId: string) => {
    if ((groupBy !== "state" && groupBy !== "type") || groupId === "unconfigured") return;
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
  const filterFields: FilterField<"type" | "state">[] = fields.type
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
    : [];
  if (fields.state)
    filterFields.push({
      id: "state",
      label: "Status",
      icon: ListTodo,
      kind: "option",
      multiple: true,
      options: stateGroups
        .filter((group) => group.id !== "unconfigured")
        .map((group) => ({
          value: group.id,
          label: group.name,
        })),
    });
  const board = view === "board";
  const labelsForTask = useTaskLabels(board ? undefined : detail.project.taskLabels);
  const actorsById = new Map<string, ProjectDetail["actors"][number]>();
  if (display.assignee && tasks.some((task) => task.assigneeActorEntityId)) {
    for (const actor of detail.actors) {
      if (!actorsById.has(actor.entityId)) actorsById.set(actor.entityId, actor);
    }
  }
  const parentTitles = new Map<string, string>();
  if (!board && display.parent && tasks.some((task) => task.parentTaskEntityId)) {
    for (const parent of detail.tasks) {
      if (!parentTitles.has(parent.entityId)) parentTitles.set(parent.entityId, parent.title);
    }
  }
  const item = (task: Task) => {
    const onChange = canEdit && display.status && taskState(task) ? changeState : undefined;
    const dragDisabled = groupBy !== "state" || update.isPending;
    const assignee = task.assigneeActorEntityId
      ? actorsById.get(task.assigneeActorEntityId)
      : undefined;
    const pending = update.isPending;
    if (!board)
      return (
        <TaskListItem
          display={display}
          key={task.entityId}
          task={task}
          assignee={assignee}
          parentTitle={
            task.parentTaskEntityId ? parentTitles.get(task.parentTaskEntityId) : undefined
          }
          labelsForTask={labelsForTask}
          blocked={blocked.has(task.entityId)}
          selected={selectedId === task.entityId}
          onSelect={onSelect}
          onStateChange={onChange}
          dragDisabled={dragDisabled}
          statusPending={pending}
        />
      );
    return (
      <ConfiguredBoardCard
        display={display}
        key={task.entityId}
        task={task}
        selected={task.entityId === selectedId}
        onSelect={onSelect}
        onChange={onChange}
        dragDisabled={dragDisabled}
        pending={pending}
        assignee={assignee}
      />
    );
  };
  const groupItems = (lane: Task[]) => {
    let groups: TaskLane[];
    if (groupBy === "state")
      groups = lane === liveTasks ? stateGroups : configuredTaskGroups(configuration, lane);
    else if (groupBy === "type") groups = taskTypeGroups(configuration, lane);
    else groups = taskSwimlanes(lane, groupBy, [], detail.actors);
    return groups.map((group) => (
      <ConfiguredGroup
        key={group.id}
        group={group}
        board={board}
        statusProjectId={groupBy === "state" ? detail.project.entityId : undefined}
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
        {group.tasks.map(item)}
      </ConfiguredGroup>
    ));
  };
  const archivedOnly = !liveTasks.length && detail.archivedCount > 0;
  let emptyDescription: string | undefined;
  if (archivedOnly) {
    emptyDescription =
      detail.archivedCount === 1
        ? "The only task in this project is archived."
        : `All ${detail.archivedCount} tasks in this project are archived.`;
  }
  return (
    <section aria-label="Project tasks" className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      <PageBody
        variant="pane"
        scroll={view === "list" ? "body" : "content"}
        header={
          <TaskListToolbar
            fields={fields}
            filters={filters}
            onChange={setFilters}
            assignees={taskAssignees(detail.actors, liveTasks)}
            labels={detail.project.taskLabels}
            filtered={filtered || !!types || !!states}
            shown={tasks.length}
            total={liveTasks.length}
            configurationFilters={{
              fields: filterFields,
              value: configuredFilters,
              onChange: setConfiguredFilters,
            }}
            viewControl={
              <>
                {controls}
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
            const target = over?.data.current?.groupId;
            if (
              groupBy === "state" &&
              stateGroups.some(
                (group) =>
                  group.id === target && !group.state.retired && group.id !== "unconfigured",
              )
            )
              changeState(String(active.data.current?.taskId ?? active.id), target);
          }}
        >
          {board ? (
            <TaskBoardLanes
              tasks={tasks}
              actors={detail.actors}
              labels={detail.project.taskLabels}
              grouping={groupBy}
              swimlane={swimlane}
              statusPending={update.isPending}
            >
              {groupItems}
            </TaskBoardLanes>
          ) : (
            <div className="pb-6">{groupItems(tasks)}</div>
          )}
          <DragOverlay dropAnimation={null}>
            {active && (
              <BoardCard overlay size="sm">
                {taskTitle(active)}
              </BoardCard>
            )}
          </DragOverlay>
        </DndContext>
        {!tasks.length && !board && groupBy === "none" && (
          <ContentNotice
            icon={archivedOnly ? Archive : ListTodo}
            title={archivedOnly ? "No active tasks" : "No tasks yet"}
            description={emptyDescription}
            action={
              archivedOnly &&
              onShowArchived && (
                <Button variant="outline" onClick={onShowArchived}>
                  View archived tasks
                </Button>
              )
            }
          />
        )}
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
  board,
  statusProjectId,
  disabled,
  onCreate,
  children,
}: {
  group: { id: string; name: string; tasks: Task[] };
  board: boolean;
  statusProjectId?: string;
  disabled: boolean;
  onCreate?: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const { setNodeRef, isOver } = useDroppable({ id, data: { groupId: group.id }, disabled });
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
  if (statusProjectId)
    return (
      <section
        ref={setNodeRef}
        aria-labelledby={`${id}-label`}
        className={isOver ? "bg-row-highlight" : undefined}
      >
        <TaskStatusSection
          id={id}
          projectId={statusProjectId}
          sectionKey={`configured:${group.id}`}
          label={group.name}
          count={group.tasks.length}
          onCreate={onCreate}
        >
          {children}
        </TaskStatusSection>
      </section>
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
  display,
  dragDisabled,
  task,
  selected,
  onSelect,
  onChange,
  pending,
  assignee,
}: {
  display: TaskDisplayFields;
  dragDisabled: boolean;
  task: Task;
  selected: boolean;
  onSelect: (id: string) => void;
  onChange?: (id: string, stateId: string) => void;
  pending: boolean;
  assignee?: ProjectDetail["actors"][number];
}) {
  const id = useId();
  const { setNodeRef, listeners, isDragging } = useDraggable({
    id,
    data: { taskId: task.entityId },
    disabled: dragDisabled || !onChange || pending,
  });
  const completion = display.status && quickCompletion(task);
  return (
    <BoardCard ref={setNodeRef} size="sm" selected={selected} dragging={isDragging} {...listeners}>
      <TaskOpenLink
        task={task}
        dragging={isDragging}
        onClick={() => onSelect(task.entityId)}
        focus="stretched"
        className="line-clamp-2 font-medium"
      >
        {taskTitle(task)}
      </TaskOpenLink>
      <div className="relative z-10 flex items-center gap-2 text-xs text-muted-foreground">
        {display.status && <TaskStateMenu task={task} onChange={onChange} disabled={pending} />}
        {display.status && <span className="min-w-0 flex-1 truncate">{taskState(task)?.name}</span>}
        {completion && onChange && (
          <IconAction
            size="icon-xs"
            label={`Complete ${taskTitle(task)}`}
            disabled={pending}
            onClick={() => onChange(task.entityId, completion.id)}
          >
            <Check aria-hidden />
          </IconAction>
        )}
        {display.priority && <TaskPriorityCue priority={task.priority} board />}
        {display.assignee && (
          <TaskAssigneeAvatar assignee={assignee} assigned={!!task.assigneeActorEntityId} />
        )}
      </div>
      {display.dueDate && task.dueDate && (
        <span className="text-xs text-muted-foreground">
          <DueDate value={task.dueDate} />
        </span>
      )}
    </BoardCard>
  );
}
