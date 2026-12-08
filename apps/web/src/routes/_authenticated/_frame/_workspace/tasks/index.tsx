import { createFileRoute } from "@tanstack/react-router";

import { TasksWorkspace } from "@/components/tasks/workspace/tasks-workspace";
import { AppAvailability } from "@/components/workspace/apps/app-availability";
import { projectsQueryOptions } from "@/queries/tasks/options";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/tasks/")({
  validateSearch: z.object({
    projectId: z.uuid().optional(),
    taskId: z.uuid().optional(),
    tab: z.enum(["tasks", "archived", "discussions", "settings"]).optional(),
    // Task list view and filters. Names such as `view` and `sort` have other types on other
    // routes, and shared names break `(previous) => ...` search updates across routes.
    layout: z.enum(["list", "board"]).optional(),
    search: z.string().max(200).optional(),
    assignee: z.string().max(100).optional(),
    taskLabelIds: z.array(z.string().max(100)).max(100).optional(),
    show: z.enum(["active", "blocked"]).optional(),
    order: z.enum(["priority", "dueDate", "title"]).optional(),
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
