import { useQuery } from "@tanstack/react-query";
import { Navigate, useNavigate } from "@tanstack/react-router";

import { useEffect, useRef, useState } from "react";

import { ContentNotice } from "../../feedback/content-notice";
import { ErrorState } from "../../feedback/states/error-state";
import { ProjectForm } from "../projects/editor/project-settings";
import { ProjectIcon } from "../projects/project-icon";
import { ProjectPane } from "../projects/project-pane";
import type { Project, ProjectTab } from "../types";
import { ProjectSidebar } from "./project-sidebar";
import { useAgentAction } from "@/components/agents/prompts/use-agent-action";
import { useFocusReturn } from "@/components/feedback/dialogs/use-focus-return";
import { PageBody, PageContent, PageLayout } from "@/components/layout/page-layout";
import { IntentLink } from "@/components/links/intent-link";
import { Button } from "@/components/ui/button";
import { Item, ItemActions, ItemContent, ItemMedia, ItemTitle } from "@/components/ui/item";
import { useRestoreSelection } from "@/components/workspace/use-restore-selection";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { lastViewed, preferences, usePreference } from "@/lib/device-preferences";
import { workLink } from "@/lib/navigation/record-links";
import { listPhase, resourceState, type ListPhase } from "@/lib/resource-state";
import {
  projectsQueryOptions,
  projectQueryOptions,
  taskLocationQueryOptions,
} from "@/queries/tasks/options";
import { cn } from "cn";
import { ArrowRight, FolderKanban, Plus, Unlink } from "lucide-react";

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
  const desktop = useMinWidth("md");
  const lastProjectId = usePreference(preferences.lastProject({ userId, organizationId }));
  const projects = useQuery(projectsQueryOptions(organizationId));
  const navigate = useNavigate({ from: "/tasks/" });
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
  const defaultSelection = !projectId && !taskId && projects.isSuccess;
  useRestoreSelection("/tasks", defaultSelection ? selectedProjectId : undefined);
  const visibleProject = projectId && projectIds.includes(projectId) ? projectId : undefined;
  useEffect(() => {
    if (visibleProject) preferences.lastProject({ userId, organizationId }).write(visibleProject);
  }, [organizationId, userId, visibleProject]);
  const [creating, setCreating] = useState(false);
  const createProjectButton = useRef<HTMLButtonElement>(null);
  const focusReturn = useFocusReturn(createProjectButton);
  const askAgent = useAgentAction();
  const openCreate = () => {
    askAgent({ app: "tasks", body: "Create a project for me. Name and goals: " }, () => {
      focusReturn.remember();
      setCreating(true);
    });
  };
  const projectList = resource.data ?? [];
  const onRetry = () => void projects.refetch();
  return (
    <>
      {relocatedProjectId && (
        <Navigate
          to="/tasks"
          replace
          search={{ workspaceId: organizationId, projectId: relocatedProjectId, taskId }}
        />
      )}
      <PageLayout id="tasks" aria-label="Tasks application" mobileNavigation>
        <ProjectSidebar
          projects={projectList}
          selectedId={selectedProjectId}
          loading={projects.isPending}
          error={projects.error}
          onCreate={openCreate}
          createButtonRef={createProjectButton}
          onSelect={() => setCreating(false)}
        />
        {selectedProjectId && (
          <ProjectPane
            key={`${organizationId}:${selectedProjectId}`}
            projectEntityId={selectedProjectId}
            taskId={taskId}
            tab={taskId ? "tasks" : tab}
          />
        )}
        {!selectedProjectId && (
          <PageContent>
            <PageBody>
              {projectList.length > 0 && (
                <section aria-label="Choose a project" className="flex flex-col gap-6 md:hidden">
                  <ul>
                    {projectList.map((project) => (
                      <li key={project.entityId}>
                        <Item asChild>
                          <IntentLink
                            {...workLink(organizationId, project.entityId)}
                            intent={{
                              organizationId,
                              kind: "project",
                              id: project.entityId,
                              enabled: !!project.level,
                            }}
                          >
                            <ItemMedia variant="icon">
                              <ProjectIcon image={project.image} />
                            </ItemMedia>
                            <ItemContent>
                              <ItemTitle>{project.name}</ItemTitle>
                            </ItemContent>
                            <ItemActions>
                              <ArrowRight
                                aria-hidden="true"
                                className="size-4 text-muted-foreground"
                              />
                            </ItemActions>
                          </IntentLink>
                        </Item>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              <div
                className={cn("flex flex-1 flex-col", projectList.length > 0 && "max-md:hidden")}
              >
                <NoProjectSelected
                  phase={listPhase({
                    items: projectList,
                    loading: projects.isPending,
                    error: projects.error,
                  })}
                  unavailable={resource.status === "unavailable"}
                  onRetry={onRetry}
                  onCreate={openCreate}
                />
              </div>
            </PageBody>
          </PageContent>
        )}
        {creating && (
          <ProjectForm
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
    </>
  );
}

function NoProjectSelected({
  phase,
  unavailable,
  onRetry,
  onCreate,
}: {
  phase: ListPhase<Project>;
  unavailable: boolean;
  onRetry: () => void;
  onCreate: () => void;
}) {
  if (phase.status === "loading") return null;
  if (phase.status === "error")
    return (
      <ErrorState
        title={unavailable ? "Projects unavailable" : "Couldn’t load projects"}
        description={
          unavailable ? "Check that you still have access to this workspace." : undefined
        }
        onRetry={unavailable ? undefined : onRetry}
      />
    );
  if (phase.status === "empty")
    return (
      <ContentNotice
        icon={FolderKanban}
        title="No projects yet"
        action={
          <Button onClick={onCreate}>
            <Plus aria-hidden />
            New project
          </Button>
        }
      />
    );
  return (
    <ContentNotice
      icon={Unlink}
      title="Project unavailable"
      description="This project was removed or you no longer have access. Choose another project."
    />
  );
}
