import type { ShouldBlockFn } from "@tanstack/react-router";

export function leavingProject(projectId: string, desktop: boolean): ShouldBlockFn {
  return ({ next, current }) => {
    const tasksRoute = "/_authenticated/_frame/_workspace/tasks/";
    if (next.routeId !== tasksRoute || current.routeId !== tasksRoute) return true;
    const nextId = next.search.projectId ?? (desktop ? current.search.projectId : undefined);
    return nextId !== projectId || next.search.workspaceId !== current.search.workspaceId;
  };
}
