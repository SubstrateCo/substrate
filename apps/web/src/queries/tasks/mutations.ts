import type { TasksWrite } from "@substrate/contracts/tasks/input";

import {
  partialMatchKey,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { invalidateWorkLabels, staleSearches } from "../context/mutations";
import { queryKeys } from "../keys";
import { queryTargetFilter } from "../targets";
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

export function useTaskUpdate(organizationId: string, projectEntityId: string) {
  const client = useQueryClient();
  const key = queryKeys.project(organizationId, projectEntityId);
  return useMutation({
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
  if (
    input.action === "deleteProject" ||
    input.action === "deleteTask" ||
    input.action === "moveTask"
  )
    return Promise.all([
      ...(input.action === "deleteTask"
        ? [
            client.invalidateQueries({ queryKey: queryKeys.projects(organizationId) }),
            client.invalidateQueries({ queryKey: queryKeys.projectDetails(organizationId) }),
            client.resetQueries({
              queryKey: queryKeys.tasks(organizationId),
              predicate: (query) =>
                !partialMatchKey(query.queryKey, queryKeys.projects(organizationId)) &&
                !partialMatchKey(query.queryKey, queryKeys.projectDetails(organizationId)),
            }),
          ]
        : [client.resetQueries({ queryKey: queryKeys.tasks(organizationId) })]),
      client.resetQueries({ queryKey: queryKeys.recordAttachments(organizationId) }),
      client.resetQueries({ queryKey: queryKeys.recordDiscussion(organizationId) }),
      client.resetQueries({ queryKey: queryKeys.messaging(organizationId) }),
      client.resetQueries({ queryKey: queryKeys.related(organizationId) }),
      client.resetQueries({ queryKey: queryKeys.activity(organizationId) }),
      client.resetQueries({ queryKey: queryKeys.messagePages(organizationId) }),
      client.resetQueries({ queryKey: queryKeys.messageTargets(organizationId) }),
      client.resetQueries({ queryKey: queryKeys.notifications(organizationId) }),
      ...queryKeys.searches(organizationId).map((queryKey) => client.resetQueries({ queryKey })),
    ]);
  if (input.action === "archiveProject" || input.action === "restoreProject")
    return Promise.all([
      client.invalidateQueries({ queryKey: queryKeys.tasks(organizationId) }),
      client.invalidateQueries({ queryKey: queryKeys.conversations(organizationId) }),
      client.invalidateQueries({ queryKey: queryKeys.related(organizationId) }),
      staleSearches(client, organizationId),
    ]);
  if (input.action === "addTaskLink" || input.action === "removeTaskLink")
    return Promise.all([
      client.invalidateQueries({ queryKey: queryKeys.projectDetails(organizationId) }),
      client.invalidateQueries({ queryKey: queryKeys.activity(organizationId) }),
      client.invalidateQueries({ queryKey: queryKeys.related(organizationId) }),
    ]);
  const projectId = "projectEntityId" in input ? input.projectEntityId : id;
  const access = input.action === "share" || input.action === "revoke";
  const detail = client.getQueryData<Awaited<ReturnType<typeof getProject>>>(
    queryKeys.project(organizationId, projectId),
  );
  const entityIds = access
    ? [projectId, ...(detail?.tasks.map((task) => task.entityId) ?? [])]
    : [id];
  const refreshes = [
    client.invalidateQueries({ queryKey: queryKeys.project(organizationId, projectId) }),
    staleSearches(client, organizationId),
  ];
  if (input.action === "createProject" || input.action === "updateProject" || access)
    refreshes.push(client.invalidateQueries({ queryKey: queryKeys.projects(organizationId) }));
  const archiveWrite = input.action === "archiveTask" || input.action === "restoreTask";
  if (input.action === "createTask" || input.action === "updateTask" || archiveWrite)
    refreshes.push(client.invalidateQueries({ queryKey: queryKeys.activity(organizationId, id) }));
  if (archiveWrite)
    refreshes.push(client.invalidateQueries({ queryKey: queryKeys.related(organizationId) }));
  if (input.action === "updateTask" || input.action === "updateProject" || access)
    refreshes.push(invalidateWorkLabels(client, organizationId, entityIds));
  if (input.action === "updateTask")
    refreshes.push(
      client.invalidateQueries(
        queryTargetFilter({
          queryKey: queryKeys.conversations(organizationId),
          discussesWork: { projectId, taskIds: [id] },
        }),
      ),
    );
  if (input.action !== "createProject")
    refreshes.push(client.invalidateQueries({ queryKey: queryKeys.notifications(organizationId) }));
  if (access)
    refreshes.push(
      client.resetQueries({ queryKey: queryKeys.messaging(organizationId) }),
      ...entityIds.flatMap((entityId) => [
        client.invalidateQueries({ queryKey: queryKeys.related(organizationId, entityId) }),
        client.invalidateQueries({ queryKey: queryKeys.activity(organizationId, entityId) }),
      ]),
    );
  return Promise.all(refreshes);
}
