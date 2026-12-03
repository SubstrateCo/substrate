import type { TasksWrite } from "@substrate/contracts/tasks/input";

import {
  mutationOptions,
  useMutation,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { domainTargets, invalidateTargets, type QueryTarget } from "../targets";
import { mutateTasks, type getProject } from "@/api/tasks/requests";

export function useTasksMutation(organizationId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (data: TasksWrite) => mutateTasks({ data: { ...data, organizationId } }),
    onSuccess: (result, input) =>
      invalidateTasksWrite(client, { ...input, organizationId }, result.id),
  });
}

type ProjectData = Awaited<ReturnType<typeof getProject>>;
type TaskUpdate = Extract<TasksWrite, { action: "updateTask" }>;

function patchProjectTask(detail: ProjectData, input: TaskUpdate): ProjectData {
  const { title, description, status, priority, assigneeActorEntityId, dueDate } = input;
  const fields = Object.fromEntries(
    Object.entries({ title, description, status, priority, assigneeActorEntityId, dueDate }).filter(
      ([, value]) => value !== undefined,
    ),
  );
  return {
    ...detail,
    tasks: detail.tasks.map((task) =>
      task.entityId === input.taskEntityId ? { ...task, ...fields } : task,
    ),
  };
}

export function taskUpdateOptions(
  client: QueryClient,
  organizationId: string,
  projectEntityId: string,
) {
  const key = queryKeys.project(organizationId, projectEntityId);
  return mutationOptions({
    meta: { optimistic: [key] },
    mutationFn: (input: Omit<TaskUpdate, "action" | "organizationId" | "projectEntityId">) =>
      mutateTasks({
        data: { ...input, action: "updateTask", organizationId, projectEntityId },
      }),
    onMutate: async (input) => {
      await client.cancelQueries({ queryKey: key });
      const previous = client.getQueryData<ProjectData>(key);
      if (previous)
        client.setQueryData<ProjectData>(
          key,
          patchProjectTask(previous, {
            ...input,
            action: "updateTask",
            organizationId,
            projectEntityId,
          }),
        );
      return { previous };
    },
    onError: (_error, _input, context) => {
      if (context?.previous) client.setQueryData(key, context.previous);
    },
    onSettled: (_result, _error, input) =>
      invalidateTasksWrite(
        client,
        { ...input, action: "updateTask", organizationId, projectEntityId },
        input.taskEntityId,
      ),
  });
}

export function useTaskUpdate(organizationId: string, projectEntityId: string) {
  return useMutation(taskUpdateOptions(useQueryClient(), organizationId, projectEntityId));
}

export function invalidateTasksWrite(client: QueryClient, input: TasksWrite, id: string) {
  const organizationId = input.organizationId;
  if (input.action === "archiveTask" || input.action === "restoreTask") {
    const archived = input.action === "archiveTask";
    // Move the row between the list and the Archived tab now; the refetch below confirms it.
    client.setQueryData<ProjectData>(
      queryKeys.project(organizationId, input.projectEntityId),
      (detail) =>
        detail && {
          ...detail,
          tasks: detail.tasks.map((task) =>
            task.entityId === input.taskEntityId
              ? {
                  ...task,
                  archivedAt: archived ? new Date().toISOString() : null,
                  archivedByActorEntityId: archived ? detail.currentActorEntityId : null,
                }
              : task,
          ),
        },
    );
  }
  if (input.action === "deleteTask")
    client.setQueryData<ProjectData>(
      queryKeys.project(organizationId, input.projectEntityId),
      (detail) => {
        if (!detail) return detail;
        const removed = new Set([input.taskEntityId]);
        let size: number;
        do {
          size = removed.size;
          for (const task of detail.tasks)
            if (task.parentTaskEntityId && removed.has(task.parentTaskEntityId))
              removed.add(task.entityId);
        } while (removed.size !== size);
        return {
          ...detail,
          tasks: detail.tasks.filter((task) => !removed.has(task.entityId)),
          links: detail.links.filter(
            (link) =>
              !(link.source && removed.has(link.source.entityId)) &&
              !(link.target && removed.has(link.target.entityId)),
          ),
        };
      },
    );
  return invalidateTargets(client, tasksWriteTargets(client, input, id));
}

/**
 * Deleted or moved work changes who can read it and its discussions, so the writer drops what
 * may show it. A deleted task's project stays visible; its cached detail already omits the task.
 */
function removedWorkResets(organizationId: string, keepProjects: boolean): QueryTarget[] {
  const reset = (queryKey: QueryKey): QueryTarget => ({ queryKey, mode: "reset" });
  return [
    ...(keepProjects
      ? [
          { queryKey: queryKeys.projects(organizationId) },
          { queryKey: queryKeys.projectDetails(organizationId) },
          reset([...queryKeys.tasks(organizationId), "location"]),
        ]
      : [reset(queryKeys.tasks(organizationId))]),
    ...[
      queryKeys.recordAttachments(organizationId),
      queryKeys.recordDiscussion(organizationId),
      queryKeys.messaging(organizationId),
      queryKeys.related(organizationId),
      queryKeys.activity(organizationId),
      queryKeys.messagePages(organizationId),
      queryKeys.messageTargets(organizationId),
      queryKeys.notifications(organizationId),
      ...queryKeys.searches(organizationId),
    ].map(reset),
  ];
}

/** The targets a realtime viewer refreshes for the same change, plus what the writer also needs. */
function tasksWriteTargets(client: QueryClient, input: TasksWrite, id: string): QueryTarget[] {
  const organizationId = input.organizationId;
  const work = (projectId: string, taskIds?: string[]) =>
    domainTargets("tasks", organizationId, undefined, undefined, { projectId, taskIds });
  switch (input.action) {
    case "deleteProject":
      return [...work(input.projectEntityId), ...removedWorkResets(organizationId, false)];
    case "moveTask":
      return [
        ...work(input.projectEntityId, [input.taskEntityId]),
        ...work(input.destinationProjectEntityId, [input.taskEntityId]),
        ...removedWorkResets(organizationId, false),
      ];
    case "deleteTask":
      return [
        ...work(input.projectEntityId, [input.taskEntityId]),
        ...removedWorkResets(organizationId, true),
      ];
    case "archiveProject":
    case "restoreProject":
      // Archiving changes which lists show the project's tasks, discussions and backlinks.
      return [
        ...work(input.projectEntityId),
        { queryKey: queryKeys.tasks(organizationId) },
        { queryKey: queryKeys.conversations(organizationId) },
        { queryKey: queryKeys.related(organizationId) },
      ];
    case "addTaskLink":
    case "removeTaskLink":
      // The other end of a link may be in another project.
      return [
        ...work(input.projectEntityId, [input.taskEntityId]),
        { queryKey: queryKeys.projectDetails(organizationId) },
        { queryKey: queryKeys.activity(organizationId) },
        { queryKey: queryKeys.related(organizationId) },
      ];
    case "share":
    case "revoke": {
      const detail = client.getQueryData<ProjectData>(
        queryKeys.project(organizationId, input.projectEntityId),
      );
      const entityIds = [
        input.projectEntityId,
        ...(detail?.tasks.map((task) => task.entityId) ?? []),
      ];
      return [
        ...work(input.projectEntityId),
        { queryKey: queryKeys.messagePages(organizationId), linksTo: entityIds },
        ...entityIds.flatMap((entityId) => [
          { queryKey: queryKeys.related(organizationId, entityId) },
          { queryKey: queryKeys.activity(organizationId, entityId) },
        ]),
        // Project access decides who can read its tasks' discussions.
        { queryKey: queryKeys.messaging(organizationId), mode: "reset" },
      ];
    }
    case "createProject":
      return work(id);
    case "updateProject":
    case "setProjectPicture":
      return work(input.projectEntityId);
    case "createTask":
    case "updateTask":
      return [
        ...work(input.projectEntityId, [id]),
        { queryKey: queryKeys.notifications(organizationId) },
      ];
    case "archiveTask":
    case "restoreTask":
      // Archiving changes which backlinks show the task.
      return [
        ...work(input.projectEntityId, [input.taskEntityId]),
        { queryKey: queryKeys.related(organizationId) },
        { queryKey: queryKeys.notifications(organizationId) },
      ];
  }
}
