import { useQuery } from "@tanstack/react-query";
import { Navigate, useNavigate } from "@tanstack/react-router";

import { useEffect, useState } from "react";

import { ProjectForm } from "../projects/editor/project-form";
import { ProjectPane } from "../projects/project-pane";
import type { ProjectTab } from "../projects/project-tabs";
import { useProjectRestore } from "../projects/use-project-restore";
import { TasksWorkspace as TasksWorkspaceView } from "@/components/tasks/workspace/tasks-workspace-view";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import { lastViewed, preferences, usePreference } from "@/lib/device-preferences";
import { workLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import {
  archivedProjectsQueryOptions,
  projectsQueryOptions,
  projectQueryOptions,
  taskLocationQueryOptions,
} from "@/queries/tasks/options";

// oxlint-disable-next-line react/only-export-components -- Keep the workspace query policy beside its consumer and unit test.
export function taskNeedsLocation(
  taskId: string | undefined,
  projectId: string | undefined,
  tasks: readonly { entityId: string }[] | undefined,
) {
  return !!taskId && (!projectId || !tasks?.some((task) => task.entityId === taskId));
}

export function TasksWorkspace({
  projectId,
  taskId,
  tab = "tasks",
}: {
  projectId?: string;
  taskId?: string;
  tab?: ProjectTab;
}) {
  const { organizationId, userId } = useWorkspaceScope();
  const desktop = useMediaQuery("(min-width: 768px)");
  const lastProjectId = usePreference(preferences.lastProject({ userId, organizationId }));
  const projects = useQuery(projectsQueryOptions(organizationId));
  const archived = useQuery(archivedProjectsQueryOptions(organizationId));
  const restore = useProjectRestore(organizationId);
  const navigate = useNavigate({ from: "/tasks/" });
  // Observe the pane's existing project without starting another project read.
  const project = useQuery({
    ...projectQueryOptions(organizationId, projectId),
    enabled: false,
  });
  const needsLocation = taskNeedsLocation(taskId, projectId, project.data?.tasks);
  const taskLocation = useQuery({
    ...taskLocationQueryOptions(organizationId, taskId),
    enabled: needsLocation,
  });
  const relocatedProjectId =
    needsLocation && !taskLocation.error && taskLocation.data?.projectEntityId !== projectId
      ? taskLocation.data?.projectEntityId
      : undefined;
  const [lastSelection, setLastSelection] = useState<{
    organizationId: string;
    projectId?: string;
  }>({ organizationId });
  const resource = resourceState(projects);
  const projectIds = resource.data?.map((project) => project.entityId) ?? [];
  const defaultProjectId = lastViewed(lastProjectId, projectIds);
  const fallbackProjectId =
    projects.isPending && lastSelection.organizationId === organizationId
      ? lastSelection.projectId
      : defaultProjectId;
  const selectedProjectId = projectId ?? (desktop ? fallbackProjectId : undefined);
  if (
    lastSelection.organizationId !== organizationId ||
    lastSelection.projectId !== selectedProjectId
  )
    setLastSelection({ organizationId, projectId: selectedProjectId });
  useEffect(() => {
    const defaultSelection = !projectId && !taskId && projects.isSuccess;
    if (defaultSelection && selectedProjectId)
      void navigate({
        to: "/tasks",
        search: (previous) => ({ ...previous, projectId: selectedProjectId }),
        replace: true,
        resetScroll: false,
      });
  }, [navigate, projectId, projects.isSuccess, selectedProjectId, taskId]);
  // Only an active project the person can see is reopened, so only that kind is remembered.
  const visibleProject = projectId && projectIds.includes(projectId) ? projectId : undefined;
  useEffect(() => {
    if (visibleProject) preferences.lastProject({ userId, organizationId }).write(visibleProject);
  }, [organizationId, userId, visibleProject]);
  return (
    <>
      {relocatedProjectId && (
        <Navigate
          to="/tasks"
          replace
          search={{ workspaceId: organizationId, projectId: relocatedProjectId, taskId }}
        />
      )}
      <TasksWorkspaceView
        state={resource.status}
        projects={resource.data ?? []}
        archivedProjects={resourceState(archived).data ?? []}
        onRestoreProject={restore.restore}
        restoringProjectId={restore.pendingId}
        selectedProjectId={selectedProjectId}
        projectLink={(id) => workLink(organizationId, id)}
        onSelectProject={(selected) =>
          void navigate({
            to: "/tasks",
            search: { workspaceId: organizationId, projectId: selected },
          })
        }
        loading={projects.isPending}
        error={projects.error}
        onRetry={() => void projects.refetch()}
        renderCreate={({ onSaved, renderCreate }) => (
          <ProjectForm onSaved={onSaved} renderCreate={renderCreate} />
        )}
        project={
          selectedProjectId && (
            <ProjectPane
              key={`${organizationId}:${selectedProjectId}`}
              projectEntityId={selectedProjectId}
              taskId={taskId}
              tab={taskId ? "tasks" : tab}
            />
          )
        }
      />
    </>
  );
}
