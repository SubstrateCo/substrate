import type { TaskStatus } from "@substrate/contracts/tasks";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { recordQueries } from "../queries";
import { recordRequests, type ProjectDetail } from "../requests";
import { captureToast } from "@/lib/toast";
import type { QueryScope } from "@/queries/keys";

type StatusChange = { taskEntityId: string; status: TaskStatus };

/**
 * Changes a task's status in the list or board at once, as the web does: the row moves before the
 * server answers, and goes back with a toast if the change fails. Only the project refreshes after.
 */
export function useTaskStatus(scope: QueryScope, projectEntityId: string) {
  const client = useQueryClient();
  const { queryKey } = recordQueries.project(scope, projectEntityId);
  return useMutation({
    mutationFn: ({ taskEntityId, status }: StatusChange) =>
      recordRequests.mutateTasks({
        action: "updateTask",
        organizationId: scope.organizationId,
        projectEntityId,
        taskEntityId,
        status,
      }),
    onMutate: async ({ taskEntityId, status }) => {
      await client.cancelQueries({ queryKey });
      const previous = client.getQueryData<ProjectDetail>(queryKey);
      client.setQueryData<ProjectDetail>(
        queryKey,
        (detail) =>
          detail && {
            ...detail,
            tasks: detail.tasks.map((task) =>
              task.entityId === taskEntityId ? { ...task, status } : task,
            ),
          },
      );
      return { previous };
    },
    onError: (_error, _change, context) => {
      if (context?.previous) client.setQueryData(queryKey, context.previous);
      captureToast().error("Couldn't change the status. It was set back.");
    },
    onSettled: () => client.invalidateQueries({ queryKey }),
  });
}
