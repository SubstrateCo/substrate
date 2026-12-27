import type { QueryClient } from "@tanstack/react-query";

import { projectQueryOptions, projectsQueryOptions, taskQueryOptions } from "./options";

/** Query owns freshness; Router preloading and navigation warm the same detail cache. */
export async function loadTasksRoute(
  context: { queryClient: QueryClient; organizationId: string },
  taskId?: string,
  projectId?: string,
) {
  const { queryClient, organizationId } = context;
  await Promise.allSettled([
    queryClient.query(projectsQueryOptions(organizationId)),
    projectId ? queryClient.query(projectQueryOptions(organizationId, projectId)) : undefined,
    taskId ? queryClient.query(taskQueryOptions(organizationId, taskId)) : undefined,
  ]);
}
