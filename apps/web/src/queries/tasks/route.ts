import type { QueryClient } from "@tanstack/react-query";

import { loadQueryBeforeRealtime } from "../realtime/sync/query-loader";
import { projectQueryOptions, projectsQueryOptions, taskQueryOptions } from "./options";

/** Query owns freshness; Router preloading and navigation warm the same detail cache. */
export async function loadTasksRoute(
  context: { queryClient: QueryClient; organizationId: string },
  taskId?: string,
  projectId?: string,
) {
  const { queryClient, organizationId } = context;
  await Promise.allSettled([
    loadQueryBeforeRealtime(queryClient, projectsQueryOptions(organizationId)),
    projectId
      ? loadQueryBeforeRealtime(queryClient, projectQueryOptions(organizationId, projectId))
      : undefined,
    taskId ? queryClient.query(taskQueryOptions(organizationId, taskId)) : undefined,
  ]);
}
