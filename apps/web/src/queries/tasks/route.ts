import type { QueryClient } from "@tanstack/react-query";

import { projectQueryOptions, projectsQueryOptions, taskQueryOptions } from "./options";

/** Query owns freshness; Router preloading and navigation warm the same detail cache. */
export async function loadTasksRoute(
  context: { queryClient: QueryClient; organizationId: string },
  taskId?: string,
  projectId?: string,
) {
  const { queryClient, organizationId } = context;
  await Promise.all([
    queryClient.query(projectsQueryOptions(organizationId)).catch(() => {}),
    projectId
      ? queryClient.query(projectQueryOptions(organizationId, projectId)).catch(() => {})
      : undefined,
    taskId
      ? queryClient.query(taskQueryOptions(organizationId, taskId)).catch(() => {})
      : undefined,
  ]);
}
