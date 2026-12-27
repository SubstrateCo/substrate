import { useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { projectTaskOptions } from "./options";
import type { ProjectData, ProjectTask } from "./project-patch";
import { resourceState } from "@/lib/resource-state";

export type ProjectTaskState =
  | { status: "ready"; task: ProjectTask }
  | { status: "loading" }
  | { status: "unavailable" }
  | { status: "error"; error: Error };

/**
 * Where an opened task comes from. The project detail lists open tasks only; any other task, such
 * as an archived one, comes from its own read. It is unavailable only when that read finds no such
 * task in the project, or the reader may not open it.
 */
export function projectTaskState(
  detail: Pick<ProjectData, "tasks">,
  taskId: string,
  read: { data?: ProjectTask | null; error: Error | null },
): ProjectTaskState {
  const listed = detail.tasks.find((task) => task.entityId === taskId);
  if (listed) return { status: "ready", task: listed };
  const state = resourceState({ data: read.data, error: read.error });
  if (state.status === "unavailable") return { status: "unavailable" };
  if (state.data) return { status: "ready", task: state.data };
  if (state.error) return { status: "error", error: state.error };
  if (state.data === null) return { status: "unavailable" };
  return { status: "loading" };
}

export function useProjectTask(
  organizationId: string,
  projectEntityId: string,
  detail: Pick<ProjectData, "tasks"> | undefined,
  taskId: string | null,
) {
  const client = useQueryClient();
  const listed = !!taskId && !!detail?.tasks.some((task) => task.entityId === taskId);
  const archiveKey = queryKeys.projectArchivedTasks(organizationId, projectEntityId);
  const read = useQuery({
    ...projectTaskOptions(organizationId, projectEntityId, taskId ?? ""),
    enabled: !!detail && !!taskId && !listed,
    initialData: () => {
      const archive = client.getQueryState<InfiniteData<{ items: ProjectTask[] }>>(archiveKey);
      if (archive?.status !== "success" || archive.isInvalidated) return undefined;
      return archive.data?.pages
        .flatMap((page) => page.items)
        .find((task) => task.entityId === taskId);
    },
    initialDataUpdatedAt: () => client.getQueryState(archiveKey)?.dataUpdatedAt,
  });
  if (!detail || !taskId) return undefined;
  return { state: projectTaskState(detail, taskId, read), refetch: () => void read.refetch() };
}
