import { projectCapabilities } from "@substrate/contracts/access/capabilities";
import type { TaskStatus } from "@substrate/contracts/tasks";
import { archivedByName } from "@substrate/contracts/tasks/task-list";

import { useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { ArchivedNotice } from "../archive/archived-notice";
import { ArchivedTasks } from "../archive/archived-tasks";
import { useProjectRestore } from "../archive/use-task-archive";
import { TaskCreate } from "../editor/task-create";
import { TaskList } from "../list/task-list";
import { ProjectDiscussions } from "./project-discussions";
import { ProjectIcon } from "./project-icon";
import { ProjectSettings } from "./project-settings";
import { ProjectSharing } from "./project-sharing";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Text } from "@/components/ui/text";
import { exportProject } from "@/features/records/export/export-records";
import { errorText } from "@/features/records/format";
import { recordQueries, useRecordScope } from "@/features/records/queries";
import { recordLinkActions } from "@/features/records/record-links/record-tools";
import type { OnOpenRecord } from "@/features/records/types";
import { ActionSheet } from "@/features/records/ui/sheet";
import { ErrorState, LoadingRows } from "@/features/records/ui/states";
import { usePullRefresh } from "@/features/records/ui/use-pull-refresh";
import { captureToast } from "@/lib/toast";
import { ArrowLeft, Copy, Download, Plus, UserPlus, Users } from "lucide-react-native";

const projectTabs = [
  { value: "tasks", label: "Tasks" },
  { value: "archived", label: "Archived" },
  { value: "discussions", label: "Discussions" },
  { value: "settings", label: "Settings" },
] as const;
type ProjectTab = (typeof projectTabs)[number]["value"];

export function ProjectDetailView({
  organizationId,
  projectId,
  onOpenRecord,
  onClose,
  onOpenConversation,
}: {
  organizationId: string;
  projectId: string;
  onOpenRecord: OnOpenRecord;
  onClose?: () => void;
  onOpenConversation?: (conversationId: string, messageId?: string) => void;
}) {
  const scope = useRecordScope(organizationId);
  const query = useQuery(recordQueries.project(scope, projectId));
  const pull = usePullRefresh(() => query.refetch());
  const restore = useProjectRestore(scope);
  const [tab, setTab] = useState<ProjectTab>("tasks");
  const [creating, setCreating] = useState<{ status?: TaskStatus } | null>(null);
  const [sheet, setSheet] = useState<"share" | "download" | null>(null);
  const detail = query.data;

  if (!detail)
    return (
      <View className="flex-1 bg-surface">
        <ProjectHeader title="Project" onClose={onClose} />
        {query.isPending ? (
          <LoadingRows label="Loading project" />
        ) : (
          <ErrorState
            error={query.error}
            noun="this project"
            onRetry={() => void query.refetch()}
          />
        )}
      </View>
    );

  const { project, level } = detail;
  const archived = !!project.archivedAt;
  const capabilities = projectCapabilities({ level, archived });
  const openTask = (id: string) => onOpenRecord({ kind: "task", id, projectId });
  const createTask = capabilities.canEdit
    ? (status?: TaskStatus) => setCreating({ status })
    : undefined;
  const link = recordLinkActions(organizationId, { kind: "project", id: projectId });

  return (
    <View className="flex-1 bg-surface" testID="project-detail">
      <ProjectHeader
        title={project.name}
        icon={<ProjectIcon image={project.image ?? null} scope={scope} />}
        onClose={onClose}
      >
        <Button
          variant="ghost"
          size="icon"
          accessibilityLabel="Copy project link"
          onPress={() => link[0]?.onPress()}
        >
          <Icon as={Copy} className="size-4 text-foreground" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          accessibilityLabel="Download project"
          onPress={() => setSheet("download")}
        >
          <Icon as={Download} className="size-4 text-foreground" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          accessibilityLabel={capabilities.canManageAccess ? "Share" : "View access"}
          onPress={() => setSheet("share")}
        >
          <Icon
            as={capabilities.canManageAccess ? UserPlus : Users}
            className="size-4 text-foreground"
          />
        </Button>
        {createTask ? (
          <Button
            variant="ghost"
            size="icon"
            accessibilityLabel="New task"
            testID="new-task"
            onPress={() => createTask()}
          >
            <Icon as={Plus} className="size-5 text-foreground" />
          </Button>
        ) : null}
      </ProjectHeader>
      <SegmentedControl
        variant="line"
        accessibilityLabel="Project sections"
        value={tab}
        options={projectTabs}
        onValueChange={setTab}
      />
      {archived && project.archivedAt ? (
        <View className="px-4 pt-3">
          <ArchivedNotice
            kind="project"
            archivedAt={project.archivedAt}
            archivedBy={archivedByName(detail, project.archivedByActorEntityId)}
            restorePending={restore.pending}
            onRestore={capabilities.canArchive ? () => restore.restore(projectId) : undefined}
          />
        </View>
      ) : null}
      {tab === "tasks" ? (
        <TaskList
          key={projectId}
          scope={scope}
          detail={detail}
          canEdit={capabilities.canEdit}
          refreshing={pull.refreshing}
          onRefresh={pull.onRefresh}
          onOpenTask={openTask}
          onCreate={createTask}
          onShowArchived={() => setTab("archived")}
        />
      ) : null}
      {tab === "archived" ? (
        <ArchivedTasks
          scope={scope}
          detail={detail}
          canEdit={capabilities.canEdit}
          onOpenTask={openTask}
        />
      ) : null}
      {tab === "discussions" ? (
        <ProjectDiscussions
          scope={scope}
          entityId={projectId}
          onOpenConversation={onOpenConversation}
        />
      ) : null}
      {tab === "settings" ? (
        <ProjectSettings
          scope={scope}
          detail={detail}
          canEdit={capabilities.canEdit}
          canArchive={capabilities.canArchive}
          onDeleted={() => onClose?.()}
        />
      ) : null}
      {creating && createTask ? (
        <TaskCreate
          scope={scope}
          detail={detail}
          initialStatus={creating.status}
          onClose={() => setCreating(null)}
          onCreated={(id) => {
            setCreating(null);
            // A phone stays on the list after a new task, so the next one is one tap away.
            captureToast().success("Task created", {
              action: { label: "Open", onClick: () => openTask(id) },
            });
          }}
        />
      ) : null}
      {sheet === "share" ? (
        <ProjectSharing scope={scope} detail={detail} onClose={() => setSheet(null)} />
      ) : null}
      {sheet === "download" ? (
        <ActionSheet
          title="Download project"
          onClose={() => setSheet(null)}
          actions={(["csv", "json"] as const).map((format) => ({
            label: format === "csv" ? "CSV" : "JSON",
            hint: "Project details and all tasks",
            onPress: () => {
              const feedback = captureToast();
              exportProject(scope, { organizationId, projectEntityId: projectId, format }).catch(
                (error: Error) =>
                  feedback.error(errorText(error, "Couldn't download this project. Try again.")),
              );
            },
          }))}
        />
      ) : null}
    </View>
  );
}

function ProjectHeader({
  title,
  icon,
  onClose,
  children,
}: {
  title: string;
  icon?: ReactNode;
  onClose?: () => void;
  children?: ReactNode;
}) {
  return (
    <View className="h-12 flex-row items-center gap-1 pr-1">
      {onClose ? (
        <Button variant="ghost" size="icon" onPress={onClose} accessibilityLabel="Back">
          <Icon as={ArrowLeft} className="size-5 text-foreground" />
        </Button>
      ) : (
        <View className="w-3" />
      )}
      {icon}
      <Text
        className="min-w-0 flex-1 text-[15px] font-semibold"
        numberOfLines={1}
        accessibilityRole="header"
      >
        {title}
      </Text>
      {children}
    </View>
  );
}
