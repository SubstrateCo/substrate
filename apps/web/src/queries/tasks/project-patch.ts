import { expandProjectLink } from "@substrate/contracts/tasks/links";

import type { getProject, getProjectTasks } from "@/api/tasks/requests";

export type ProjectData = Awaited<ReturnType<typeof getProject>>;
export type ProjectTask = ProjectData["tasks"][number];
export type TaskRead = Awaited<ReturnType<typeof getProjectTasks>>;

// IDs are unique lowercase UUIDs, which sort as the server sorts them.
const byId = (a: { entityId: string }, b: { entityId: string }) =>
  a.entityId < b.entityId ? -1 : 1;

/**
 * The detail with the named tasks as `items` now show them: open ones listed in ID order,
 * archived ones left to the Archived tab, and each archived task that an open subtask names kept
 * as a parent label. Returns undefined when that is not enough to know the result.
 */
function withTasks(
  detail: ProjectData,
  named: ReadonlySet<string>,
  items: readonly ProjectTask[],
): ProjectData | undefined {
  const tasks = [
    ...detail.tasks.filter((task) => !named.has(task.entityId)),
    ...items.filter((task) => !task.archivedAt),
  ].sort(byId);
  const labels = new Map(
    [
      ...detail.archivedParents.filter((parent) => !named.has(parent.entityId)),
      ...items.flatMap((task) =>
        task.archivedAt
          ? [{ entityId: task.entityId, title: task.title, archivedAt: task.archivedAt }]
          : [],
      ),
    ].map((parent) => [parent.entityId, parent] as const),
  );
  const open = new Set(tasks.map((task) => task.entityId));
  const parents = new Set<string>();
  for (const task of tasks) {
    const parent = task.parentTaskEntityId;
    if (!parent || open.has(parent)) continue;
    // An open subtask whose parent is neither listed nor known needs the full read.
    if (!labels.has(parent)) return undefined;
    parents.add(parent);
  }
  return {
    ...detail,
    tasks,
    archivedParents: [...labels.values()]
      .filter((parent) => parents.has(parent.entityId))
      .sort(byId),
  };
}

/**
 * Writes a read of the named tasks into the project detail, or returns undefined when the full
 * detail must be read instead: a named task is gone from the project (deleted, moved or no longer
 * readable), its assignee is not among the project's actors, or no open task would remain, since
 * only the full read counts the archived tasks.
 */
export function patchProjectTasks(
  detail: ProjectData,
  taskEntityIds: readonly string[],
  read: TaskRead,
): ProjectData | undefined {
  const named = new Set(taskEntityIds);
  const items = new Map(read.tasks.map((task) => [task.entityId, task] as const));
  if ([...named].some((id) => !items.has(id))) return undefined;
  const actors = new Set(detail.actors.map((actor) => actor.entityId));
  if (
    read.tasks.some(
      (task) => task.assigneeActorEntityId !== null && !actors.has(task.assigneeActorEntityId),
    )
  )
    return undefined;
  const patched = withTasks(detail, named, read.tasks);
  if (!patched?.tasks.length) return undefined;
  // Links that touch a named task are replaced by the read: in place, removed, or added last,
  // as the newest. A named task is readable, so it is never a link's hidden end.
  const touches = (link: ProjectData["links"][number]) =>
    (!!link.source && named.has(link.source.entityId)) ||
    (!!link.target && named.has(link.target.entityId));
  // The read leaves this project out of the link ends in it, as the detail's read does.
  const fresh = new Map(
    read.links.map((link) => [link.id, expandProjectLink(link, detail.project)] as const),
  );
  const links = detail.links.flatMap((link) => {
    if (!touches(link)) return [link];
    const replaced = fresh.get(link.id);
    fresh.delete(link.id);
    return replaced ? [replaced] : [];
  });
  return { ...patched, links: [...links, ...fresh.values()] };
}

/**
 * Moves one task between the open list and the Archived tab at once, as the server will after an
 * archive or a restore. Restoring needs the task itself, from the archive list or its own read.
 */
export function moveArchivedTask(
  detail: ProjectData,
  taskEntityId: string,
  archived: boolean,
  restored?: ProjectTask,
): ProjectData {
  const named = new Set([taskEntityId]);
  if (archived) {
    const task = detail.tasks.find((candidate) => candidate.entityId === taskEntityId);
    if (!task) return detail;
    const archivedAt = new Date().toISOString();
    const item = { ...task, archivedAt, archivedByActorEntityId: detail.currentActorEntityId };
    const next = withTasks(detail, named, [item]);
    return next ? { ...next, archivedCount: detail.archivedCount + 1 } : detail;
  }
  if (!restored || detail.tasks.some((task) => task.entityId === taskEntityId)) return detail;
  const item = { ...restored, archivedAt: undefined, archivedByActorEntityId: undefined };
  const next = withTasks(detail, named, [item]);
  return next ? { ...next, archivedCount: Math.max(0, detail.archivedCount - 1) } : detail;
}
