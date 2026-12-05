import type { TaskStatus } from "@substrate/contracts/tasks";
import type { ProjectExport } from "@substrate/contracts/tasks/export";

import { useNavigate } from "@tanstack/react-router";

import { useRef, useState, type ReactNode, type RefObject } from "react";

import { WorkDiscussions } from "../../context/discussions/work-discussions";
import { CopyLink } from "../../context/links/copy-link";
import { archivedByName, useProjectRestore } from "../archive/archive-actions";
import { ArchivedNotice } from "../archive/archived-notice";
import { ArchivedTaskList } from "../archive/archived-task-list";
import { TaskDetail, TaskSheet } from "../detail/task-detail";
import { UnavailableTask } from "../detail/task-record-sheet";
import { TaskCreateForm } from "../editor/task-form";
import { TaskList } from "../list/task-list";
import { isProjectTab, projectTabs, type ProjectDetail, type ProjectTab } from "../types";
import { ProjectDiscussionAgents } from "./editor/project-discussion-agents";
import {
  ProjectArchive,
  ProjectDelete,
  ProjectForm,
  ProjectPicture,
} from "./editor/project-settings";
import { ProjectIcon } from "./project-icon";
import { ProjectHeaderLayout, ProjectLoading, ProjectTabLayout } from "./project-layout";
import { ProjectSharing } from "./sharing/project-sharing";
import { projectExportUrl } from "@/api/exports";
import { DownloadMenu } from "@/components/exports/download-menu";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { useFocusReturn } from "@/components/feedback/dialogs/use-focus-return";
import { ErrorState } from "@/components/feedback/states/error-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { UnsavedDraftsProvider } from "@/components/feedback/unsaved/unsaved-drafts";
import { MobileSectionActions } from "@/components/layout/mobile-section-nav";
import { PageHeader } from "@/components/layout/page-header";
import { PageBody, PageContent, useMobileSectionActions } from "@/components/layout/page-layout";
import { SettingsContent } from "@/components/layout/settings-page";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMediaQuery } from "@/hooks/use-media-query";
import { workLink } from "@/lib/navigation/record-links";
import type { ResourceStatus } from "@/lib/resource-state";
import { useProject } from "@/queries/tasks/use-project";
import { Plus } from "lucide-react";
import { toast } from "sonner";

type ProjectPaneProps = { projectEntityId: string; taskId?: string; tab: ProjectTab };

export function ProjectPane(props: ProjectPaneProps) {
  return (
    <UnsavedDraftsProvider>
      <ProjectPaneContent {...props} />
    </UnsavedDraftsProvider>
  );
}

function ProjectPaneContent({ projectEntityId, taskId, tab }: ProjectPaneProps) {
  const { organizationId } = useWorkspaceScope();
  const { query: project, resource, capabilities } = useProject(organizationId, projectEntityId);
  const detail = resource.data;
  const restore = useProjectRestore(organizationId);
  const navigate = useNavigate();
  const dismiss = usePanelReturn();
  const mobile = useMediaQuery("(max-width: 767px)");
  const [creating, setCreating] = useState<{
    parentTaskEntityId?: string;
    status?: TaskStatus;
  } | null>(null);
  const newTaskButton = useRef<HTMLButtonElement>(null);
  const creationFocus = useFocusReturn(newTaskButton);
  if (!detail)
    return <ProjectPaneState state={resource.status} onRetry={() => void project.refetch()} />;
  const { canEdit } = capabilities;
  const openTaskId = taskId ?? null;
  const selected = detail.tasks.find((task) => task.entityId === openTaskId);
  const archivedAt = detail.project.archivedAt;
  const exportUrl = (format: NonNullable<ProjectExport["format"]>) =>
    projectExportUrl({ organizationId, projectEntityId, format });
  const selectTab = (next: ProjectTab) =>
    void navigate({
      to: "/tasks",
      search: (previous) => ({
        ...previous,
        tab: next === "tasks" ? undefined : next,
        taskId: undefined,
      }),
      resetScroll: false,
    });
  // The form saves with `mutate` callbacks, which skip an unmounted pane.
  const selectTask = (id: string) => {
    void navigate({
      to: "/tasks",
      search: (previous) => ({
        ...previous,
        workspaceId: organizationId,
        projectId: projectEntityId,
        taskId: id,
        // An archived task opens over the Archived tab, so closing it returns there.
        tab: tab === "archived" ? tab : undefined,
      }),
      resetScroll: false,
    });
    setCreating(null);
  };
  const createTask = (status?: TaskStatus) => {
    creationFocus.remember();
    setCreating({ status });
  };
  return (
    <>
      <PageContent>
        <Tabs
          value={tab}
          onValueChange={(next) => {
            if (isProjectTab(next)) selectTab(next);
          }}
          className="min-h-0 min-w-0 flex-1"
        >
          <PageBody
            variant="pane"
            scroll="content"
            header={
              <>
                <ProjectHeaderLayout>
                  <ProjectPaneHeader
                    project={detail.project}
                    actions={
                      <>
                        <CopyLink
                          grouped
                          label="Copy project link"
                          link={workLink(organizationId, projectEntityId)}
                        />
                        <DownloadMenu
                          label="Download project"
                          scope="Project details and all tasks"
                          urls={{ csv: exportUrl("csv"), json: exportUrl("json") }}
                        />
                      </>
                    }
                    newTaskButton={newTaskButton}
                    onCreateTask={canEdit ? createTask : undefined}
                  />
                  <ProjectTabLayout>
                    <TabsList variant="line">
                      {projectTabs.map(({ value, label }) => (
                        <TabsTrigger key={value} value={value} className="flex-none">
                          {label}
                        </TabsTrigger>
                      ))}
                    </TabsList>
                  </ProjectTabLayout>
                </ProjectHeaderLayout>
                {resource.status === "stale" && (
                  <StaleNotice
                    className="border-b px-6 py-2"
                    title="This project may be out of date."
                  />
                )}
                {archivedAt && (
                  <div className="px-6 pt-4">
                    <ArchivedNotice
                      kind="project"
                      archivedAt={archivedAt}
                      archivedBy={archivedByName(detail, detail.project.archivedByActorEntityId)}
                      restorePending={restore.pendingId === projectEntityId}
                      onRestore={
                        capabilities.canArchive ? () => restore.restore(projectEntityId) : undefined
                      }
                    />
                  </div>
                )}
              </>
            }
          >
            <TabsContent
              value="tasks"
              forceMount
              hidden={tab !== "tasks"}
              className="flex min-h-0 flex-col"
            >
              <TaskList
                key={detail.project.entityId}
                detail={detail}
                canEdit={canEdit}
                selectedId={openTaskId}
                onSelect={selectTask}
                onShowArchived={() => selectTab("archived")}
                onCreate={canEdit ? createTask : undefined}
              />
            </TabsContent>
            <TabsContent value="archived" className="flex min-h-0 flex-col">
              <ArchivedTaskList
                detail={detail}
                canEdit={canEdit}
                selectedId={openTaskId}
                onSelect={selectTask}
              />
            </TabsContent>
            <TabsContent value="discussions" className="flex min-h-0 flex-col">
              <PageBody scroll="body">
                <WorkDiscussions
                  entityId={projectEntityId}
                  label="Project discussions"
                  variant="page"
                />
              </PageBody>
            </TabsContent>
            <TabsContent
              value="settings"
              forceMount
              hidden={tab !== "settings"}
              className="min-h-0"
            >
              <PageBody width="reading">
                <SettingsContent>
                  {capabilities.canEdit && (
                    <>
                      <ProjectPicture project={detail.project} />
                      <ProjectForm project={detail.project} />
                    </>
                  )}
                  <ProjectSharing projectEntityId={projectEntityId} />
                  <ProjectDiscussionAgents projectEntityId={projectEntityId} />
                  {capabilities.canArchive &&
                    (detail.project.archivedAt ? (
                      <ProjectDelete project={detail.project} />
                    ) : (
                      <ProjectArchive project={detail.project} />
                    ))}
                </SettingsContent>
              </PageBody>
            </TabsContent>
          </PageBody>
        </Tabs>
      </PageContent>
      <TaskSheet
        open={Boolean(openTaskId && (tab === "tasks" || tab === "archived"))}
        onClose={() => dismiss({ taskId: undefined })}
      >
        {selected ? (
          <TaskDetail
            visible
            key={selected.entityId}
            projectEntityId={projectEntityId}
            taskId={selected.entityId}
            onSubtask={() => {
              creationFocus.remember();
              setCreating({ parentTaskEntityId: selected.entityId });
            }}
            onSelectTask={selectTask}
          />
        ) : (
          <UnavailableTask description="This task was removed or you no longer have access. Choose another task." />
        )}
      </TaskSheet>
      {creating && canEdit && (
        <TaskCreateForm
          detail={detail}
          parentTaskEntityId={creating.parentTaskEntityId}
          initialStatus={creating.status}
          onSaved={(id) => {
            // The task sheet covers a phone's list, so a new top-level task stays in the list.
            if (!mobile || creating.parentTaskEntityId) return selectTask(id);
            // A phone stays on the list after a new task, so the next one is one tap away.
            setCreating(null);
            creationFocus.restore();
            toast.success("Task created", {
              action: { label: "Open", onClick: () => selectTask(id) },
            });
          }}
          onCancel={() => setCreating(null)}
          onRestoreFocus={creationFocus.restore}
        />
      )}
    </>
  );
}

function ProjectPaneState({ state, onRetry }: { state: ResourceStatus; onRetry: () => void }) {
  if (state === "loading")
    return (
      <PageContent>
        <ProjectLoading />
      </PageContent>
    );
  return (
    <PageContent>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {state === "unavailable" ? (
          <ErrorState
            title="Project unavailable"
            description="This project was removed or you no longer have access."
          />
        ) : (
          <ErrorState title="Couldn’t load project" onRetry={onRetry} />
        )}
      </div>
    </PageContent>
  );
}

function ProjectPaneHeader({
  project,
  actions,
  newTaskButton,
  onCreateTask,
}: {
  project: ProjectDetail["project"];
  actions: ReactNode;
  newTaskButton: RefObject<HTMLButtonElement | null>;
  onCreateTask?: () => void;
}) {
  const mobile = useMediaQuery("(max-width: 767px)");
  const inSectionBar = useMobileSectionActions();
  const tools = (
    <div role="group" aria-label="Project actions" className="flex items-center gap-2">
      <div className="flex items-center gap-0.5">{actions}</div>
      {onCreateTask &&
        (mobile ? (
          <IconAction label="New task" ref={newTaskButton} onClick={() => onCreateTask()}>
            <Plus aria-hidden="true" />
          </IconAction>
        ) : (
          <Button ref={newTaskButton} size="sm" onClick={() => onCreateTask()}>
            <Plus aria-hidden="true" />
            New task
          </Button>
        ))}
    </div>
  );
  // On phones the project switcher already names the project, so its tools join that bar.
  if (mobile && inSectionBar)
    return (
      <>
        <Heading level={1} variant="page" className="sr-only">
          {project.name}
        </Heading>
        <MobileSectionActions>{tools}</MobileSectionActions>
      </>
    );
  return (
    <PageHeader
      variant={mobile ? "pane" : "page"}
      bordered={false}
      icon={<ProjectIcon image={project.image} className={mobile ? "size-4" : "size-6"} />}
      title={project.name}
      description={
        project.description && (
          <span
            className="line-clamp-2 wrap-break-word whitespace-pre-wrap"
            title={project.description}
          >
            {project.description}
          </span>
        )
      }
      actions={tools}
    />
  );
}
