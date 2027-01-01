import type { TaskStatus } from "@substrate/contracts/tasks";
import type { ProjectExport } from "@substrate/contracts/tasks/input";

import { useNavigate } from "@tanstack/react-router";

import { useRef, useState } from "react";

import { archivedByName, useProjectRestore } from "../archive/archive-actions";
import { ArchivedNotice, ArchivedTaskList } from "../archive/archived-task-list";
import { TaskDetailContent, TaskSheet } from "../detail/task-detail";
import { OpenedTaskState } from "../detail/task-record-sheet";
import { projectName } from "../display-names";
import { TaskCreateForm } from "../editor/task-form";
import { TaskList } from "../list/task-list";
import { isProjectTab, projectTabs, type ProjectTab } from "../types";
import { ProjectSettings } from "./configuration/project-settings";
import { ProjectArchive, ProjectDelete, ProjectForm } from "./editor/project-settings";
import { ProjectIcon } from "./project-icon";
import { ProjectSharing } from "./sharing/project-sharing";
import { projectExportUrl } from "@/api/exports";
import { WorkDiscussions } from "@/components/discussions/work-discussions";
import { DownloadMenuItems } from "@/components/exports/download-menu";
import { ResponsiveAction } from "@/components/feedback/actions/responsive-action";
import { useFocusReturn } from "@/components/feedback/dialogs/use-focus-return";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { UnsavedDraftsProvider } from "@/components/feedback/unsaved/unsaved-drafts";
import { PageBody, PageContent } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { PageMobileBackButton } from "@/components/layout/page-layout/page-mobile-back-button";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { RecordFieldValues } from "@/components/objects/record-field-values";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Pressable } from "@/components/ui/pressable";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { useFieldAvailability } from "@/queries/objects/availability";
import { useProject } from "@/queries/tasks/use-project";
import { useProjectTask } from "@/queries/tasks/use-project-task";
import { ChevronDown, Plus } from "lucide-react";
import { toast } from "sonner";

type ProjectPaneProps = { projectEntityId: string; taskId?: string; tab: ProjectTab };
type NewTask = { parentTaskEntityId?: string; status?: TaskStatus };

export function ProjectPane(props: ProjectPaneProps) {
  return (
    <UnsavedDraftsProvider>
      <ProjectPaneContent {...props} />
    </UnsavedDraftsProvider>
  );
}

function ProjectPaneContent({ projectEntityId, taskId, tab }: ProjectPaneProps) {
  const { userId, organizationId } = useWorkspaceScope();
  const { query: project, resource, capabilities } = useProject(organizationId, projectEntityId);
  const detail = resource.data;
  const projectFields = useFieldAvailability(
    { userId, organizationId, objectKey: "project" },
    !!detail?.project.archivedAt,
  );
  const [editor, setEditor] = useState({
    projectEntityId,
    opened: tab === "settings",
  });
  if (editor.projectEntityId !== projectEntityId || (tab === "settings" && !editor.opened)) {
    setEditor({ projectEntityId, opened: tab === "settings" });
  }
  const restore = useProjectRestore(organizationId);
  const navigate = useNavigate();
  const dismiss = usePanelReturn();
  const mobile = !useMinWidth("md");
  const [creating, setCreating] = useState<NewTask | null>(null);
  const newTaskButton = useRef<HTMLButtonElement>(null);
  const creationFocus = useFocusReturn(newTaskButton);
  const openTaskId = taskId ?? null;
  const opened = useProjectTask(organizationId, projectEntityId, detail, openTaskId);
  if (!detail) {
    return (
      <PageContent>
        {mobile && (
          <PageHeader
            variant="pane"
            title="Project"
            leading={<PageMobileBackButton label="Back to projects" />}
          />
        )}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <ResourceBoundary
            state={resource}
            name="project"
            loading={
              <div className="p-6">
                <LoadingState label="Loading project" rows={5} />
              </div>
            }
            onRetry={() => void project.refetch()}
          >
            {() => null}
          </ResourceBoundary>
        </div>
      </PageContent>
    );
  }
  const { canEdit } = capabilities;
  const taskState = opened?.state;
  const archivedAt = detail.project.archivedAt;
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
  const selectTask = (id: string) => {
    void navigate({
      to: "/tasks",
      search: (previous) => ({
        ...previous,
        workspaceId: organizationId,
        projectId: projectEntityId,
        taskId: id,
        tab: tab === "archived" ? tab : undefined,
      }),
      resetScroll: false,
    });
    setCreating(null);
  };
  const createTask = (options: NewTask = {}) => {
    creationFocus.remember();
    setCreating(options);
  };
  const listProps = { detail, canEdit, selectedId: openTaskId, onSelect: () => setCreating(null) };
  return (
    <>
      <PageContent>
        <PageBody
          variant="pane"
          scroll="content"
          header={
            <>
              <PageHeader
                leading={<PageMobileBackButton label="Back to projects" />}
                icon={<ProjectIcon image={detail.project.image} className="size-4" />}
                title={
                  <ProjectMenu
                    name={projectName(detail.project)}
                    organizationId={organizationId}
                    projectEntityId={projectEntityId}
                    tab={tab}
                    selectTab={selectTab}
                  />
                }
                actions={
                  <div
                    role="group"
                    aria-label="Project actions"
                    className="flex items-center gap-2"
                  >
                    <ProjectSharing projectEntityId={projectEntityId} />
                    {canEdit && (
                      <ResponsiveAction
                        ref={newTaskButton}
                        label="New task"
                        variant="default"
                        icon={<Plus aria-hidden="true" />}
                        onClick={() => createTask()}
                      />
                    )}
                  </div>
                }
              />
              {archivedAt && (
                <div className="px-6 pt-4">
                  <ArchivedNotice
                    kind="project"
                    archivedAt={archivedAt}
                    archivedBy={
                      projectFields.status === "ready" &&
                      projectFields.supports("archivedByActorEntityId")
                        ? archivedByName(detail, detail.project.archivedByActorEntityId)
                        : undefined
                    }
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
          <div className="flex min-h-0 flex-1 flex-col text-sm" hidden={tab !== "tasks"}>
            <TaskList
              key={detail.project.entityId}
              {...listProps}
              onShowArchived={() => selectTab("archived")}
              onCreate={canEdit ? (status) => createTask({ status }) : undefined}
            />
          </div>
          {tab === "archived" && <ArchivedTaskList {...listProps} />}
          {tab === "discussions" && (
            <PageBody scroll="body">
              <WorkDiscussions
                entityId={projectEntityId}
                label="Project discussions"
                variant="page"
              />
            </PageBody>
          )}
          <div className="flex min-h-0 flex-1 flex-col text-sm" hidden={tab !== "settings"}>
            <ProjectSettings
              key={projectEntityId}
              organizationId={organizationId}
              projectEntityId={projectEntityId}
            >
              {canEdit && editor.opened && editor.projectEntityId === projectEntityId && (
                <div className="@container/content">
                  <ProjectForm key={projectEntityId} project={detail.project} />
                </div>
              )}
              {tab === "settings" && (
                <RecordFieldValues
                  objectKey="project"
                  entityId={projectEntityId}
                  canEdit={canEdit}
                />
              )}
              {capabilities.canDelete && <ProjectDelete project={detail.project} />}
              {!archivedAt && capabilities.canArchive && (
                <ProjectArchive project={detail.project} />
              )}
            </ProjectSettings>
          </div>
        </PageBody>
      </PageContent>
      <TaskSheet
        open={Boolean(openTaskId && (tab === "tasks" || tab === "archived"))}
        onClose={() => dismiss({ taskId: undefined })}
      >
        {taskState?.status === "ready" ? (
          <TaskDetailContent
            detail={detail}
            task={taskState.task}
            visible
            key={taskState.task.entityId}
            projectEntityId={projectEntityId}
            taskId={taskState.task.entityId}
            onSubtask={() => createTask({ parentTaskEntityId: taskState.task.entityId })}
            onSelectTask={selectTask}
          />
        ) : (
          opened &&
          taskState && (
            <OpenedTaskState
              status={taskState.status}
              description="This task was removed or you no longer have access. Choose another task."
              onRetry={opened.refetch}
            />
          )
        )}
      </TaskSheet>
      {creating && canEdit && (
        <TaskCreateForm
          detail={detail}
          parentTaskEntityId={creating.parentTaskEntityId}
          initialStatus={creating.status}
          onSaved={(id) => {
            if (!mobile || creating.parentTaskEntityId) return selectTask(id);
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

function ProjectMenu({
  name,
  organizationId,
  projectEntityId,
  tab,
  selectTab,
}: {
  name: string;
  organizationId: string;
  projectEntityId: string;
  tab: ProjectTab;
  selectTab: (tab: ProjectTab) => void;
}) {
  const exportUrl = (format: NonNullable<ProjectExport["format"]>) =>
    projectExportUrl({ organizationId, projectEntityId, format });
  return (
    <DropdownMenu>
      <span className="grid w-fit max-w-full grid-cols-1">
        <DropdownMenuTrigger asChild>
          <Pressable variant="segment" focus="inset">
            <span className="flex h-8 items-center gap-1">
              <span className="flex min-w-0 items-baseline gap-1">
                <span className="truncate">{name}</span>
                {tab !== "tasks" && (
                  <span className="shrink-0 text-sm font-normal text-muted-foreground">
                    / {projectTabs.find((item) => item.value === tab)?.label}
                  </span>
                )}
              </span>
              <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            </span>
          </Pressable>
        </DropdownMenuTrigger>
      </span>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          value={tab}
          onValueChange={(next) => {
            if (isProjectTab(next) && next !== tab) selectTab(next);
          }}
        >
          {projectTabs.map(({ value, label }) => (
            <DropdownMenuRadioItem key={value} value={value}>
              {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DownloadMenuItems
          scope="Project details and all tasks"
          urls={{ csv: exportUrl("csv"), json: exportUrl("json") }}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
