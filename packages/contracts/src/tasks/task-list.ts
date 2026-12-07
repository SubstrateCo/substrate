import { taskLinkRelation, taskLinkRelations } from "./links.ts";
import type { TaskLinkEnd, TaskLinkRelation, TaskLinkView } from "./links.ts";
import type { TaskPriority, TaskStatus } from "./status.ts";

/** The task fields that a project's list filters, sorts and groups. */
export interface TaskListItem {
  entityId: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  assigneeActorEntityId: string | null;
  parentTaskEntityId: string | null;
}

export function isClosedTask(task: { status: TaskStatus }) {
  return task.status === "completed" || task.status === "canceled";
}

/** Archived tasks leave the project's list and board and show only in its Archived tab. */
export function isArchivedTask(task: { archivedAt?: string | null }) {
  return !!task.archivedAt;
}

/** The name of the person or agent who archived a project or task, if the project lists them. */
export function archivedByName(
  detail:
    | {
        actors: readonly { entityId: string; name: string }[];
        members: readonly { actorEntityId: string; name: string }[];
      }
    | undefined,
  actorEntityId?: string | null,
) {
  if (!detail || !actorEntityId) return undefined;
  return (
    detail.actors.find((actor) => actor.entityId === actorEntityId)?.name ??
    detail.members.find((member) => member.actorEntityId === actorEntityId)?.name
  );
}

export const hiddenTask = "A task you can't open";
export const hiddenTaskInline = "a task you can't open";

export const taskPriorityOrder: readonly TaskPriority[] = [
  "urgent",
  "high",
  "medium",
  "low",
  "none",
];

export type TaskView = "list" | "board";

export type TaskSort = "default" | "priority" | "dueDate" | "title";

export type TaskFilters = {
  query: string;
  assignee: string;
  scope: "all" | "active" | "blocked";
  sort: TaskSort;
};

export const defaultTaskFilters: TaskFilters = {
  query: "",
  assignee: "any",
  scope: "all",
  sort: "default",
};

export const taskFilterScopes = ["active", "blocked"] as const;

export function hasActiveFilters(filters: TaskFilters) {
  return !!filters.query.trim() || filters.assignee !== "any" || filters.scope !== "all";
}

export function clearedFilters(filters: TaskFilters): TaskFilters {
  return { ...filters, query: "", assignee: "any", scope: "all" };
}

const comparers: Record<
  Exclude<TaskSort, "default">,
  (a: TaskListItem, b: TaskListItem) => number
> = {
  priority: (a, b) => taskPriorityOrder.indexOf(a.priority) - taskPriorityOrder.indexOf(b.priority),
  dueDate: (a, b) => {
    if (a.dueDate === b.dueDate) return 0;
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate < b.dueDate ? -1 : 1;
  },
  title: (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }),
};

export function filterTasks<T extends TaskListItem>(
  tasks: readonly T[],
  filters: TaskFilters,
  blocked: ReadonlySet<string> = new Set(),
): T[] {
  const query = filters.query.trim().toLocaleLowerCase();
  const matches = tasks.filter(
    (task) =>
      (!query || task.title.toLocaleLowerCase().includes(query)) &&
      (filters.scope === "all" || !isClosedTask(task)) &&
      (filters.scope !== "blocked" || blocked.has(task.entityId)) &&
      (filters.assignee === "any" ||
        (filters.assignee === "unassigned"
          ? !task.assigneeActorEntityId
          : task.assigneeActorEntityId === filters.assignee)),
  );
  return filters.sort === "default" ? matches : matches.sort(comparers[filters.sort]);
}

export interface TaskRelation {
  id: string;
  relation: TaskLinkRelation;
  other: TaskLinkEnd | null;
  blocking: boolean;
}

export function taskRelations(
  links: readonly TaskLinkView[],
  taskEntityId: string,
): TaskRelation[] {
  const relations = links.flatMap((link): TaskRelation[] => {
    let side: "source" | "target";
    if (link.source?.entityId === taskEntityId) side = "source";
    else if (link.target?.entityId === taskEntityId) side = "target";
    else return [];
    const relation = taskLinkRelation(link.kind, side);
    return [
      {
        id: link.id,
        relation,
        other: side === "source" ? link.target : link.source,
        blocking: relation === "blocked_by" && link.blocking,
      },
    ];
  });
  return relations.sort(
    (a, b) => taskLinkRelations.indexOf(a.relation) - taskLinkRelations.indexOf(b.relation),
  );
}

export function descendantIds(
  tasks: readonly { entityId: string; parentTaskEntityId: string | null }[],
  taskEntityId: string,
) {
  const descendants = new Set<string>();
  const pending = [taskEntityId];
  for (let parent = pending.pop(); parent !== undefined; parent = pending.pop()) {
    for (const task of tasks) {
      if (
        task.parentTaskEntityId !== parent ||
        task.entityId === taskEntityId ||
        descendants.has(task.entityId)
      )
        continue;
      descendants.add(task.entityId);
      pending.push(task.entityId);
    }
  }
  return descendants;
}

export function blockedTaskIds(
  links: readonly TaskLinkView[],
  tasks: readonly { entityId: string; status: TaskStatus }[],
) {
  const open = new Set(tasks.flatMap((task) => (isClosedTask(task) ? [] : [task.entityId])));
  return new Set(
    links.flatMap((link) =>
      link.kind === "blocks" && link.blocking && link.target && open.has(link.target.entityId)
        ? [link.target.entityId]
        : [],
    ),
  );
}
