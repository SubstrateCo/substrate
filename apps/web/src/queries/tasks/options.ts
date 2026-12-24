import { infiniteQueryOptions, queryOptions, skipToken } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import {
  getProject,
  getProjectArchived,
  getProjectTasks,
  getTask,
  getTaskLocation,
  getTaskInspector,
  listProjects,
  listTaskDestinations,
} from "@/api/tasks/requests";

export const taskDestinationsOptions = (organizationId: string) =>
  queryOptions({
    queryKey: [...queryKeys.projects(organizationId), "task-destinations"],
    queryFn: ({ signal }) => listTaskDestinations({ data: { organizationId }, signal }),
    refetchOnMount: "always",
    retry: false,
  });
export const projectsQueryOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.projects(organizationId),
    meta: { refreshError: "Couldn’t refresh projects" },
    queryFn: ({ signal }) => listProjects({ data: { organizationId }, signal }),
    retry: false,
  });
export const archivedProjectsQueryOptions = (organizationId: string) =>
  queryOptions({
    queryKey: queryKeys.archivedProjects(organizationId),
    queryFn: ({ signal }) =>
      listProjects({ data: { organizationId, archived: "archived" }, signal }),
    retry: false,
  });
export function taskNeedsLocation(
  taskId: string | undefined,
  projectId: string | undefined,
  tasks: readonly { entityId: string }[] | undefined,
) {
  return !!taskId && (!projectId || !tasks?.some((task) => task.entityId === taskId));
}

export const taskLocationQueryOptions = (organizationId: string, taskEntityId?: string) =>
  queryOptions({
    queryKey: queryKeys.taskLocation(organizationId, taskEntityId ?? ""),
    queryFn: taskEntityId
      ? ({ signal }) => getTaskLocation({ data: { organizationId, taskEntityId }, signal })
      : skipToken,
    retry: false,
  });
export const taskQueryOptions = (organizationId: string, taskEntityId: string) =>
  queryOptions({
    queryKey: queryKeys.task(organizationId, taskEntityId),
    queryFn: ({ signal }) => getTask({ data: { organizationId, taskEntityId }, signal }),
    retry: false,
  });
export const taskInspectorOptions = (
  organizationId: string,
  projectEntityId: string,
  taskEntityId: string,
) =>
  queryOptions({
    queryKey: queryKeys.taskInspector(organizationId, projectEntityId, taskEntityId),
    queryFn: ({ signal }) =>
      getTaskInspector({ data: { organizationId, projectEntityId, taskEntityId }, signal }),
    retry: false,
  });
/** The project's archived tasks, a page at a time, for the Archived tab. */
export const projectArchivedOptions = (organizationId: string, projectEntityId: string) =>
  infiniteQueryOptions({
    queryKey: queryKeys.projectArchivedTasks(organizationId, projectEntityId),
    meta: { refreshError: "Couldn’t refresh archived tasks" },
    // SAFETY: the first page has no cursor; later pages use the server's opaque cursor.
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      getProjectArchived({
        data: { organizationId, projectEntityId, cursor: pageParam },
        signal,
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    retry: false,
  });
/** One task that the project detail does not list, such as an archived task opened by a link. */
export const projectTaskOptions = (
  organizationId: string,
  projectEntityId: string,
  taskEntityId: string,
) =>
  queryOptions({
    queryKey: queryKeys.projectTask(organizationId, projectEntityId, taskEntityId),
    queryFn: async ({ signal }) =>
      (
        await getProjectTasks({
          data: { organizationId, projectEntityId, taskEntityIds: [taskEntityId] },
          signal,
        })
      ).tasks[0] ?? null,
    retry: false,
  });
export const projectQueryOptions = (organizationId: string, projectEntityId?: string) =>
  queryOptions({
    queryKey: queryKeys.project(organizationId, projectEntityId ?? ""),
    meta: { refreshError: "Couldn't refresh project" },
    queryFn: projectEntityId
      ? ({ signal }) => getProject({ data: { organizationId, projectEntityId }, signal })
      : skipToken,
    retry: false,
  });
