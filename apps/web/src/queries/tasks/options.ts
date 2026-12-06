import { queryOptions, skipToken } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { getProject, getTaskLocation, getTaskAttention, listProjects } from "@/api/tasks/requests";

export const taskAttentionOptions = (organizationId: string, today: string) =>
  queryOptions({
    queryKey: queryKeys.taskAttention(organizationId, today),
    queryFn: ({ signal }) => getTaskAttention({ data: { organizationId, today }, signal }),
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
export const taskLocationQueryOptions = (organizationId: string, taskEntityId?: string) =>
  queryOptions({
    queryKey: queryKeys.taskLocation(organizationId, taskEntityId ?? ""),
    queryFn: taskEntityId
      ? ({ signal }) => getTaskLocation({ data: { organizationId, taskEntityId }, signal })
      : skipToken,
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
