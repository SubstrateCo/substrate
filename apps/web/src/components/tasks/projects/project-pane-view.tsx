import type { ProjectCapabilities } from "@substrate/contracts/access/capabilities";
import type { TaskStatus } from "@substrate/contracts/tasks";

import type { ComponentProps, ReactNode, RefObject } from "react";

import { ArchivedTaskList } from "../archive/archived-task-list";
import { TaskSheet, UnavailableTask } from "../detail/task-sheet";
import type { TaskFilters, TaskView } from "../list/task-filters";
import { TaskList } from "../list/task-list";
import type { ProjectDetail, Task } from "../types";
import { useTaskPanel } from "./pane/use-task-panel";
import { ProjectIcon } from "./project-icon";
import { ProjectHeaderLayout, ProjectTabLayout } from "./project-layout";
import { isProjectTab, projectTabs, type ProjectTab } from "./project-tabs";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { FormDialog, type FormDialogEditor } from "@/components/feedback/dialogs/form-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { UnsavedDraftsProvider } from "@/components/feedback/unsaved/unsaved-drafts";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { MobileSectionActions } from "@/components/layout/mobile-section-nav";
import { PageHeader } from "@/components/layout/page-header";
import { PageBody, PageContent, useMobileSectionActions } from "@/components/layout/page-layout";
import { SettingsContent } from "@/components/layout/settings-page";
import { ProjectLoading } from "@/components/tasks/projects/project-loading";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/heading";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMediaQuery } from "@/hooks/use-media-query";
import type { ResourceStatus } from "@/lib/resource-state";
import { hiddenTaskInline } from "@/lib/tasks/task-status";
import { Columns3, ListTodo, Plus } from "lucide-react";
import { toast } from "sonner";

const viewOptions = [
  { value: "list", label: "List", icon: ListTodo },
  { value: "board", label: "Board", icon: Columns3 },
] as const;

export function ProjectPane(props: ComponentProps<typeof ProjectPaneContent>) {
  return (
    <UnsavedDraftsProvider>
      <ProjectPaneContent {...props} />
    </UnsavedDraftsProvider>
  );
}

function ProjectPaneContent({
  data: detail,
  state,
  capabilities,
  onRetry,
  renderSettings,
  notice,
  renderTaskForm,
  renderTaskDetail,
  selectedTaskId,
  tab,
  onSelectTab,
  view,
  onViewChange,
  filters,
  onFiltersChange,
  onSelectTask,
  onTaskStatusChange,
  headerActions,
  renderContext,
  statusPending = false,
  onRestoreTask,
  restorePendingTaskId,
}: {
  /** Restores an archived task; left out when the reader cannot edit the project. */
  onRestoreTask?: (task: Task) => void;
  restorePendingTaskId?: string;
  data?: ProjectDetail;
  state: ResourceStatus;
  capabilities: ProjectCapabilities;
  onRetry: () => void;
  renderSettings: (detail: ProjectDetail) => ReactNode;
  notice?: ReactNode;
  renderTaskForm: (props: {
    parentTaskEntityId: string | undefined;
    onSaved: (id: string) => void;
    onCancel: () => void;
    status?: TaskStatus;
    renderCreate: (editor: FormDialogEditor) => ReactNode;
  }) => ReactNode;
  renderTaskDetail: (props: {
    taskId: string;
    onSubtask: () => void;
    onSelectTask: (id: string) => void;
  }) => ReactNode;
  selectedTaskId: string | null;
  tab: ProjectTab;
  onSelectTab: (tab: ProjectTab) => void;
  view: TaskView;
  onViewChange: (view: TaskView) => void;
  filters: TaskFilters;
  onFiltersChange: (filters: TaskFilters) => void;
  onSelectTask: (id: string | null) => void;
  onTaskStatusChange: (task: Task, status: TaskStatus) => void;
  headerActions?: ReactNode;
  renderContext: (detail: ProjectDetail) => ReactNode;
  statusPending?: boolean;
}) {
  const mobile = useMediaQuery("(max-width: 767px)");
  const { panel, inspector, newTaskButton, restoreFocus } = useTaskPanel({
    selectedTaskId,
    onSelectTask,
  });
  if (!detail) return <ProjectPaneState state={state} onRetry={onRetry} />;
  const { canEdit } = capabilities;
  const { selectedTaskId: openTaskId } = panel;
  const selected = detail.tasks.find((task) => task.entityId === openTaskId);
  const tasksById = new Map(detail.tasks.map((task) => [task.entityId, task] as const));
  return (
    <>
      <PageContent>
        <Tabs
          value={tab}
          onValueChange={(next) => {
            if (isProjectTab(next)) onSelectTab(next);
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
                    actions={headerActions}
                    newTaskButton={newTaskButton}
                    onCreateTask={canEdit ? panel.create : undefined}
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
                {state === "stale" && (
                  <StaleNotice
                    className="border-b px-6 py-2"
                    title="This project may be out of date."
                  />
                )}
                {notice && <div className="px-6 pt-4">{notice}</div>}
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
                view={view}
                viewControl={
                  <SegmentedControl
                    aria-label="Task view"
                    value={view}
                    options={viewOptions}
                    iconOnly={mobile}
                    onValueChange={onViewChange}
                  />
                }
                filters={filters}
                onFiltersChange={onFiltersChange}
                statusPending={statusPending}
                selectedId={openTaskId}
                onSelect={panel.select}
                onShowArchived={() => onSelectTab("archived")}
                onCreate={canEdit ? panel.create : undefined}
                onStatusChange={
                  canEdit
                    ? (taskId, status) => {
                        const task = tasksById.get(taskId);
                        if (task) onTaskStatusChange(task, status);
                      }
                    : undefined
                }
              />
            </TabsContent>
            <TabsContent value="archived" className="flex min-h-0 flex-col">
              <ArchivedTaskList
                detail={detail}
                selectedId={openTaskId}
                onSelect={panel.select}
                onRestore={canEdit ? onRestoreTask : undefined}
                restorePendingId={restorePendingTaskId}
              />
            </TabsContent>
            <TabsContent value="discussions" className="flex min-h-0 flex-col">
              <PageBody scroll="body">{renderContext(detail)}</PageBody>
            </TabsContent>
            <TabsContent
              value="settings"
              forceMount
              hidden={tab !== "settings"}
              className="min-h-0"
            >
              <PageBody width="reading">
                <SettingsContent>{renderSettings(detail)}</SettingsContent>
              </PageBody>
            </TabsContent>
          </PageBody>
        </Tabs>
      </PageContent>
      <TaskSheet
        open={Boolean(openTaskId && (tab === "tasks" || tab === "archived"))}
        inspector={inspector}
        onClose={panel.close}
      >
        {selected ? (
          renderTaskDetail({
            taskId: selected.entityId,
            onSubtask: () => panel.createSubtask(selected.entityId),
            onSelectTask: panel.select,
          })
        ) : (
          <UnavailableTask description="This task was removed or you no longer have access. Choose another task." />
        )}
      </TaskSheet>
      {panel.creating && canEdit && (
        <CreateTaskForm
          detail={detail}
          creating={panel.creating}
          renderTaskForm={renderTaskForm}
          onSaved={(id) => {
            // The task sheet covers a phone's list, so a new top-level task stays in the list.
            if (!mobile || panel.creating?.parentTaskEntityId) return panel.saved(id);
            panel.added();
            restoreFocus();
            toast.success("Task created", {
              action: { label: "Open", onClick: () => panel.select(id) },
            });
          }}
          onCancel={panel.cancel}
          onRestoreFocus={restoreFocus}
        />
      )}
    </>
  );
}

function CreateTaskForm({
  detail,
  creating,
  renderTaskForm,
  onSaved,
  onCancel,
  onRestoreFocus,
}: {
  detail: ProjectDetail;
  creating: { parentTaskEntityId?: string; status?: TaskStatus };
  renderTaskForm: ComponentProps<typeof ProjectPaneContent>["renderTaskForm"];
  onSaved: (id: string) => void;
  onCancel: () => void;
  onRestoreFocus: () => void;
}) {
  const creatingParent = creating.parentTaskEntityId;
  const parentTitle = detail.tasks.find((task) => task.entityId === creatingParent)?.title;
  const creationPlace = creatingParent
    ? `In ${detail.project.name}, under ${parentTitle ?? hiddenTaskInline}`
    : `In ${detail.project.name}`;
  return renderTaskForm({
    parentTaskEntityId: creatingParent,
    onSaved,
    onCancel,
    status: creating.status,
    renderCreate: ({ fields, ...editor }) => (
      <FormDialog
        {...editor}
        title={creatingParent ? "New subtask" : "New task"}
        description={<span title={creationPlace}>{creationPlace}</span>}
        saveLabel={creatingParent ? "Create subtask" : "Create task"}
        size="lg"
        onClose={onCancel}
        onRestoreFocus={onRestoreFocus}
      >
        {fields}
      </FormDialog>
    ),
  });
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
