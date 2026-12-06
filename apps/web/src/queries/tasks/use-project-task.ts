import { useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { projectTaskOptions } from "./options";
import type { ProjectData, ProjectTask } from "./project-patch";
import { isAccessFailure } from "@/api/access-failure";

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
  read: { data?: ProjectTask | null; isPending: boolean; error: Error | null },
): ProjectTaskState {
  const listed = detail.tasks.find((task) => task.entityId === taskId);
  if (listed) return { status: "ready", task: listed };
  if (read.data) return { status: "ready", task: read.data };
  if (read.error)
    return isAccessFailure(read.error)
      ? { status: "unavailable" }
      : { status: "error", error: read.error };
  if (read.data === null) return { status: "unavailable" };
  return { status: "loading" };
}

/** An opened task of a loaded project detail, listed or read on its own. */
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
    // A task opened from the Archived tab is already on its loaded page.
    initialData: () =>
      client
        .getQueryData<InfiniteData<{ items: ProjectTask[] }>>(archiveKey)
        ?.pages.flatMap((page) => page.items)
        .find((task) => task.entityId === taskId),
    initialDataUpdatedAt: () => client.getQueryState(archiveKey)?.dataUpdatedAt,
  });
  if (!detail || !taskId) return undefined;
  return { state: projectTaskState(detail, taskId, read), refetch: () => void read.refetch() };
}
