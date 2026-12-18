import { createFileRoute } from "@tanstack/react-router";

import { taskViews } from "@/components/tasks/list/task-filters";
import { TasksWorkspace } from "@/components/tasks/workspace/tasks-workspace";
import { AppAvailability } from "@/components/workspace/apps/app-availability";
import { loadTasksRoute } from "@/queries/tasks/route";
import { z } from "zod";

export const Route = createFileRoute("/_authenticated/_frame/_workspace/tasks/")({
  validateSearch: z.object({
    projectId: z.uuid().optional(),
    taskId: z.uuid().optional(),
    tab: z.enum(["tasks", "archived", "discussions", "settings"]).optional(),
    // Task list view and filters. Names such as `view` and `sort` have other types on other
    // routes, and shared names break `(previous) => ...` search updates across routes.
    layout: z.enum(taskViews).optional(),
    search: z.string().max(200).optional(),
    assignee: z.string().max(100).optional(),
    taskLabelIds: z.array(z.string().max(100)).max(100).optional(),
    show: z.enum(["active", "blocked"]).optional(),
    order: z.enum(["priority", "dueDate", "title"]).optional(),
  }),
  component: TasksRoute,
  loaderDeps: ({ search }) => ({
    projectId: search.projectId,
    taskId: search.taskId,
    workspaceId: search.workspaceId,
  }),
  // Router must not hide Query invalidation behind a second freshness cache.
  preloadStaleTime: 0,
  loader: ({ context, deps }) => loadTasksRoute(context, deps.taskId, deps.projectId),
});

function TasksRoute() {
  const { projectId, taskId, tab } = Route.useSearch({
    select: (search) => ({
      projectId: search.projectId,
      taskId: search.taskId,
      tab: search.tab,
    }),
  });
  return (
    <AppAvailability app="tasks">
      <TasksWorkspace projectId={projectId} taskId={taskId} tab={tab} />
    </AppAvailability>
  );
}
