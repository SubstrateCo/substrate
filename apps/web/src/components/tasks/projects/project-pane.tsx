import { useNavigate } from "@tanstack/react-router";

import { WorkDiscussions } from "../../context/discussions/work-discussions";
import { CopyLink } from "../../context/links/copy-link";
import { archivedByName } from "../archive/archived-by";
import { ArchivedNotice } from "../archive/archived-notice";
import { useTaskArchive } from "../archive/use-task-archive";
import { TaskDetail } from "../detail/task-detail";
import { TaskForm } from "../editor/task-form";
import { useTaskListSearch } from "../list/use-task-list-search";
import { ProjectArchive } from "./editor/project-archive";
import { ProjectDelete } from "./editor/project-delete";
import { ProjectForm } from "./editor/project-form";
import { ProjectPicture } from "./editor/project-picture";
import type { ProjectTab } from "./project-tabs";
import { ProjectSharing } from "./sharing/project-sharing";
import { useProjectRestore } from "./use-project-restore";
import { projectExportUrl } from "@/api/exports";
import { DownloadMenu } from "@/components/exports/download-menu";
import { usePanelReturn } from "@/components/layout/sheet/use-panel-return";
import { ProjectPane as ProjectPaneView } from "@/components/tasks/projects/project-pane-view";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { workLink } from "@/lib/navigation/record-links";
import { useTaskUpdate } from "@/queries/tasks/mutations";
import { useProject } from "@/queries/tasks/use-project";
import { toast } from "sonner";

export function ProjectPane({
  projectEntityId,
  taskId,
  tab,
}: {
  projectEntityId: string;
  taskId?: string;
  tab: ProjectTab;
}) {
  const { organizationId } = useWorkspaceScope();
  const { query: project, resource, capabilities } = useProject(organizationId, projectEntityId);
  const archivedAt = resource.data?.project.archivedAt;
  const update = useTaskUpdate(organizationId, projectEntityId);
  const restore = useProjectRestore(organizationId);
  const navigate = useNavigate();
  const dismiss = usePanelReturn();
  const taskListSearch = useTaskListSearch();
  const taskArchive = useTaskArchive(organizationId);
  const archivedBy = archivedByName(resource.data, resource.data?.project.archivedByActorEntityId);
  const exportUrl = (format: NonNullable<ProjectExport["format"]>) =>
    projectExportUrl({ organizationId, projectEntityId, format });
  return (
    <ProjectPaneView
      data={resource.data}
      state={resource.status}
      capabilities={capabilities}
      statusPending={update.isPending}
      onRestoreTask={taskArchive.restore}
      restorePendingTaskId={taskArchive.pendingId}
      selectedTaskId={taskId ?? null}
      tab={tab}
      {...taskListSearch}
      onSelectTab={(next) =>
        void navigate({
          to: "/tasks",
          search: (previous) => ({
            ...previous,
            tab: next === "tasks" ? undefined : next,
            taskId: undefined,
          }),
          resetScroll: false,
        })
      }
      onSelectTask={(selected) => {
        if (!selected) return dismiss({ taskId: undefined });
        void navigate({
          to: "/tasks",
          search: (previous) => ({
            ...previous,
            workspaceId: organizationId,
            projectId: projectEntityId,
            taskId: selected,
            // An archived task opens over the Archived tab, so closing it returns there.
            tab: tab === "archived" ? tab : undefined,
          }),
          resetScroll: false,
        });
      }}
      onTaskStatusChange={(task, status) =>
        update.mutate(
          {
            taskEntityId: task.entityId,
            status,
          },
          { onError: () => toast.error("Couldn't change the status. It was set back.") },
        )
      }
      headerActions={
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
      renderContext={() => (
        <WorkDiscussions entityId={projectEntityId} label="Project discussions" variant="page" />
      )}
      onRetry={() => void project.refetch()}
      notice={
        archivedAt && (
          <ArchivedNotice
            kind="project"
            archivedAt={archivedAt}
            archivedBy={archivedBy}
            restorePending={restore.pendingId === projectEntityId}
            onRestore={capabilities.canArchive ? () => restore.restore(projectEntityId) : undefined}
          />
        )
      }
      renderSettings={(detail) => (
        <>
          {capabilities.canEdit && (
            <>
              <ProjectPicture project={detail.project} />
              <ProjectForm project={detail.project} />
            </>
          )}
          <ProjectSharing projectEntityId={projectEntityId} />
          {capabilities.canArchive &&
            (detail.project.archivedAt ? (
              <ProjectDelete project={detail.project} />
            ) : (
              <ProjectArchive project={detail.project} />
            ))}
        </>
      )}
      renderTaskForm={({
        parentTaskEntityId,
        onSaved,
        onCancel,
        status: initialStatus,
        renderCreate,
      }) => (
        <TaskForm
          projectEntityId={projectEntityId}
          parentTaskEntityId={parentTaskEntityId}
          onSaved={onSaved}
          onCancel={onCancel}
          initialStatus={initialStatus}
          renderCreate={renderCreate}
        />
      )}
      renderTaskDetail={({ taskId: selected, onSubtask, onSelectTask }) => (
        <TaskDetail
          visible
          key={selected}
          projectEntityId={projectEntityId}
          taskId={selected}
          onSubtask={onSubtask}
          onSelectTask={onSelectTask}
        />
      )}
    />
  );
}
import type { ProjectExport } from "@substrate/contracts/tasks/export";
