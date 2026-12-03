import { useQueries, useQuery } from "@tanstack/react-query";

import type { MobileShortcut } from "./mobile-shortcuts";
import { projectQueryOptions, projectsQueryOptions } from "@/queries/tasks/options";

export function useMobileTaskShortcuts(
  organizationId: string,
  enabled: boolean,
  candidates: MobileShortcut[],
) {
  const selections = candidates.filter(
    (entry) => entry.kind === "page" && entry.pathname === "/tasks" && entry.search.projectId,
  );
  const projects = useQuery({
    ...projectsQueryOptions(organizationId),
    enabled: !!organizationId && enabled && selections.length > 0,
  });
  // A task's title needs its project detail. Project-only shortcuts share the directory read.
  const taskProjectIds = [
    ...new Set(
      selections.flatMap((entry) =>
        entry.kind === "page" && entry.search.taskId ? [String(entry.search.projectId)] : [],
      ),
    ),
  ];
  const details = useQueries({
    queries: taskProjectIds.map((id) => ({
      ...projectQueryOptions(organizationId, id),
      enabled: !!organizationId && enabled,
    })),
  });
  return (entry: Extract<MobileShortcut, { kind: "page" }>) => {
    if (projects.error) return;
    const project = projects.data?.find((item) => item.entityId === entry.search.projectId);
    if (!project) return;
    if (entry.search.taskId) {
      const index = taskProjectIds.indexOf(String(entry.search.projectId));
      const detail = details[index];
      if (detail.error) return;
      const task = detail.data?.tasks.find((item) => item.entityId === entry.search.taskId);
      return task ? { label: task.title, kind: "task" } : undefined;
    }
    const tab = entry.search.tab;
    let suffix = "";
    if (tab === "settings") suffix = " · Settings";
    if (tab === "discussions") suffix = " · Discussions";
    return { label: `${project.name}${suffix}`, kind: "project" };
  };
}
