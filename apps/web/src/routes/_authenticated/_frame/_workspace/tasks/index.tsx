import { createFileRoute } from "@tanstack/react-router";

import { TasksWorkspace } from "@/components/tasks/workspace/tasks-workspace";
import { AppAvailability } from "@/components/workspace/app-availability";
import { projectsQueryOptions } from "@/queries/tasks/options";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/tasks/")({
  validateSearch: z.object({
    projectId: z.uuid().optional(),
    taskId: z.uuid().optional(),
    tab: z.enum(["tasks", "discussions", "settings"]).optional(),
  }),
  component: TasksRoute,
  loader: async ({ context }) => {
    await context.queryClient.query(projectsQueryOptions(context.organizationId)).catch(() => {
      // Keep directory failures in the task workspace's existing error and retry view.
    });
  },
});

function TasksRoute() {
  const { projectId, taskId, tab } = Route.useSearch();
  return (
    <AppAvailability app="tasks">
      <TasksWorkspace projectId={projectId} taskId={taskId} tab={tab} />
    </AppAvailability>
  );
}
