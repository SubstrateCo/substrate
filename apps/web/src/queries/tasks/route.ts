import type { QueryClient } from "@tanstack/react-query";

import { projectsQueryOptions, taskQueryOptions } from "./options";

/** Query owns freshness; Router preloading and navigation warm the same detail cache. */
export async function loadTasksRoute(
  context: { queryClient: QueryClient; organizationId: string },
  taskId?: string,
) {
  const { queryClient, organizationId } = context;
  await Promise.all([
    queryClient.query(projectsQueryOptions(organizationId)).catch(() => {}),
    taskId
      ? queryClient.query(taskQueryOptions(organizationId, taskId)).catch(() => {})
      : undefined,
  ]);
}
