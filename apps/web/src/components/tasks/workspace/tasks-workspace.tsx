import { useQuery } from "@tanstack/react-query";
import { Navigate, useNavigate } from "@tanstack/react-router";

import { useEffect, useRef, useState } from "react";

import { ProjectForm } from "../projects/editor/project-settings";
import { ProjectPane } from "../projects/project-pane";
import type { ProjectTab } from "../types";
import { ProjectSidebar } from "./project-sidebar";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { ContentNotice } from "@/components/feedback/content-notice";
import { useFocusReturn } from "@/components/feedback/dialogs/use-focus-return";
import { ErrorState } from "@/components/feedback/states/error-state";
import { PageBody, PageContent, PageLayout } from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { RestoreSelection } from "@/components/workspace/restore-selection";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { lastViewed, preferences, usePreference } from "@/lib/device-preferences";
import { listPhase, resourceState } from "@/lib/resource-state";
import {
  projectQueryOptions,
  projectsQueryOptions,
  taskLocationQueryOptions,
} from "@/queries/tasks/options";
import { FolderKanban, Plus, Unlink } from "lucide-react";

function useRelocatedProjectId(organizationId: string, projectId?: string, taskId?: string) {
  const projectHasTask = useQuery({
    ...projectQueryOptions(organizationId, projectId),
    enabled: false,
    select: (data) => (taskId ? data.tasks.some((task) => task.entityId === taskId) : false),
  });
  const needsLocation = !!taskId && (!projectId || !projectHasTask.data);
  const taskLocation = useQuery({
    ...taskLocationQueryOptions(organizationId, taskId),
    enabled: needsLocation,
  });
  if (!needsLocation || taskLocation.error) return;
  const destination = taskLocation.data?.projectEntityId;
  return destination !== projectId ? destination : undefined;
}

function useProjectSelection(projectId?: string) {
  const { organizationId, userId } = useWorkspaceScope();
  const desktop = useMinWidth("md");
  const lastProjectId = usePreference(preferences.lastProject({ userId, organizationId }));
  const projects = useQuery(projectsQueryOptions(organizationId));
  const [lastSelection, setLastSelection] = useState<{
    organizationId: string;
    projectId?: string;
  }>({ organizationId });
  const resource = resourceState(projects);
  const projectList = resource.data ?? [];
  const projectIds = projectList.map((project) => project.entityId);
  const fallbackProjectId =
    projects.isPending && lastSelection.organizationId === organizationId
      ? lastSelection.projectId
      : lastViewed(lastProjectId, projectIds);
  const selectedProjectId = projectId ?? (desktop ? fallbackProjectId : undefined);
  if (
    lastSelection.organizationId !== organizationId ||
    lastSelection.projectId !== selectedProjectId
  )
    setLastSelection({ organizationId, projectId: selectedProjectId });
  const visibleProject = projectId && projectIds.includes(projectId) ? projectId : undefined;
  useEffect(() => {
    if (visibleProject) preferences.lastProject({ userId, organizationId }).write(visibleProject);
  }, [organizationId, userId, visibleProject]);
  return {
    organizationId,
    projects,
    projectList,
    selectedProjectId,
    unavailable: resource.status === "unavailable",
  };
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
  const { organizationId, projects, projectList, selectedProjectId, unavailable } =
    useProjectSelection(projectId);
  const navigate = useNavigate({ from: "/tasks/" });
  const relocatedProjectId = useRelocatedProjectId(organizationId, projectId, taskId);
  const [creating, setCreating] = useState(false);
  const createProjectButton = useRef<HTMLButtonElement>(null);
  const focusReturn = useFocusReturn(createProjectButton);
  const askAgent = useAgentAction();
  const openCreate = () =>
    askAgent({ app: "tasks", body: "Create a project for me. Name and goals: " }, () => {
      focusReturn.remember();
      setCreating(true);
    });
  const phase = listPhase({
    items: projectList,
    loading: projects.isPending,
    error: projects.error,
  });
  const retry = unavailable ? undefined : () => void projects.refetch();
  const defaultSelection = !projectId && !taskId && projects.isSuccess;
  if (defaultSelection && selectedProjectId && !creating)
    return <RestoreSelection to="/tasks" id={selectedProjectId} />;
  return (
    <PageLayout
      id="tasks"
      aria-label="Tasks application"
      mobileNavigation
      mobileView={selectedProjectId || taskId ? "content" : "sidebar"}
      onMobileBack={() =>
        void navigate({
          to: "/tasks",
          search: { workspaceId: organizationId },
          resetScroll: false,
        })
      }
    >
      {relocatedProjectId && (
        <Navigate
          to="/tasks"
          replace
          search={{ workspaceId: organizationId, projectId: relocatedProjectId, taskId }}
        />
      )}
      <ProjectSidebar
        projects={projectList}
        selectedId={selectedProjectId}
        loading={projects.isPending}
        error={projects.error}
        onRetry={retry}
        onCreate={openCreate}
        createButtonRef={createProjectButton}
        onSelect={() => setCreating(false)}
      />
      {selectedProjectId ? (
        <ProjectPane
          key={`${organizationId}:${selectedProjectId}`}
          projectEntityId={selectedProjectId}
          taskId={taskId}
          tab={taskId && tab !== "archived" ? "tasks" : tab}
        />
      ) : (
        <PageContent>
          <PageBody>
            <div className="flex flex-1 flex-col">
              {phase.status === "error" && (
                <ErrorState
                  title={unavailable ? "Projects unavailable" : "Couldn’t load projects"}
                  description={
                    unavailable ? "Check that you still have access to this workspace." : undefined
                  }
                  onRetry={retry}
                />
              )}
              {phase.status === "empty" && (
                <ContentNotice
                  icon={FolderKanban}
                  title="No projects yet"
                  action={
                    <Button onClick={openCreate}>
                      <Plus aria-hidden />
                      New project
                    </Button>
                  }
                />
              )}
              {phase.status === "ready" && (
                <ContentNotice
                  icon={Unlink}
                  title="Project unavailable"
                  description="This project was removed or you no longer have access. Choose another project."
                />
              )}
            </div>
          </PageBody>
        </PageContent>
      )}
      {creating && (
        <ProjectForm
          key={organizationId}
          onSaved={(id) => {
            void navigate({
              to: "/tasks",
              search: { workspaceId: organizationId, projectId: id },
            });
            setCreating(false);
          }}
          onClose={() => setCreating(false)}
          onRestoreFocus={focusReturn.restore}
        />
      )}
    </PageLayout>
  );
}
