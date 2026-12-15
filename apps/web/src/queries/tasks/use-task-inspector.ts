import {
  queryOptions,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { taskInspectorOptions } from "./options";
import type { ProjectData, ProjectTask } from "./project-patch";
import { resourceState } from "@/lib/resource-state";

export function useTaskInspector(
  organizationId: string,
  projectEntityId: string,
  taskEntityId: string,
) {
  const client = useQueryClient();
  return useQuery(taskInspectorQueryOptions(client, organizationId, projectEntityId, taskEntityId));
}

export function taskInspectorQueryOptions(
  client: QueryClient,
  organizationId: string,
  projectEntityId: string,
  taskEntityId: string,
) {
  const projectKey = queryKeys.project(organizationId, projectEntityId);
  return queryOptions({
    ...taskInspectorOptions(organizationId, projectEntityId, taskEntityId),
    initialData: () => {
      const state = client.getQueryState<ProjectData>(projectKey);
      if (!state || state.isInvalidated) return undefined;
      const project = resourceState(state).data;
      if (!project) return undefined;
      const listed = project.tasks.find((task) => task.entityId === taskEntityId);
      const named = client.getQueryState<ProjectTask | null>(
        queryKeys.projectTask(organizationId, projectEntityId, taskEntityId),
      );
      const archive = client.getQueryState<InfiniteData<{ items: ProjectTask[] }>>(
        queryKeys.projectArchivedTasks(organizationId, projectEntityId),
      );
      const archived =
        archive && !archive.isInvalidated && !archive.error
          ? archive.data?.pages
              .flatMap((page) => page.items)
              .find((task) => task.entityId === taskEntityId)
          : undefined;
      const task =
        listed ??
        (named && !named.isInvalidated && !named.error ? named.data : undefined) ??
        archived;
      if (!task) return undefined;
      return { ...project, tasks: listed ? project.tasks : [...project.tasks, task] };
    },
    initialDataUpdatedAt: () =>
      Math.min(
        ...[
          projectKey,
          queryKeys.projectTask(organizationId, projectEntityId, taskEntityId),
          queryKeys.projectArchivedTasks(organizationId, projectEntityId),
        ].flatMap((key) => {
          const state = client.getQueryState(key);
          return state?.dataUpdatedAt ? [state.dataUpdatedAt] : [];
        }),
      ),
  });
}
