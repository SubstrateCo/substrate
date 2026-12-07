import { projectCapabilities } from "@substrate/contracts/access/capabilities";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";
import { FlatList, RefreshControl, View } from "react-native";

import { useProjectRestore } from "./archive/use-task-archive";
import { ProjectForm } from "./projects/project-form";
import { ProjectIcon } from "./projects/project-icon";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { recordQueries, useRecordScope, useTasksWrite } from "@/features/records/queries";
import type { ProjectSummary } from "@/features/records/requests";
import type { WorkspaceScreenProps } from "@/features/records/types";
import { ListToolbar } from "@/features/records/ui/layout";
import { ListButton } from "@/features/records/ui/rows";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { usePullRefresh } from "@/features/records/ui/use-pull-refresh";
import { useWorkspaceApps } from "@/features/workspace/use-workspace-apps";
import { cn } from "@/lib/utils";
import type { QueryScope } from "@/queries/keys";
import { ArrowRight, ChevronRight, FolderKanban, Plus, RotateCcw } from "lucide-react-native";

export function TasksScreen({ organizationId, onOpenRecord }: WorkspaceScreenProps) {
  const scope = useRecordScope(organizationId);
  const apps = useWorkspaceApps(scope);
  if (apps.query.isPending) return <LoadingRows label="Loading tasks" />;
  if (apps.query.isError)
    return (
      <ErrorState
        error={apps.query.error}
        noun="workspace apps"
        onRetry={() => void apps.query.refetch()}
      />
    );
  if (!apps.enabled("tasks"))
    return (
      <EmptyState
        icon={FolderKanban}
        title="Tasks is turned off"
        description="A workspace admin can turn on Tasks in workspace settings."
      />
    );
  return <EnabledTasks organizationId={organizationId} onOpenRecord={onOpenRecord} />;
}

function EnabledTasks({ organizationId, onOpenRecord }: WorkspaceScreenProps) {
  const scope = useRecordScope(organizationId);
  const [creating, setCreating] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const projects = useQuery(recordQueries.projects(scope, "active"));
  const archived = useQuery(recordQueries.projects(scope, "archived"));
  const restore = useProjectRestore(scope);
  const write = useTasksWrite(scope);
  const pull = usePullRefresh(() => Promise.all([projects.refetch(), archived.refetch()]));
  const archivedList = archived.data ?? [];
  const open = (project: ProjectSummary) => onOpenRecord({ kind: "project", id: project.entityId });

  return (
    <View className="flex-1 bg-surface" testID="tasks-screen">
      <ListToolbar title="Projects">
        <Button
          variant="ghost"
          size="icon"
          onPress={() => setCreating(true)}
          accessibilityLabel="New project"
          testID="new-project"
        >
          <Icon as={Plus} className="size-5 text-foreground" />
        </Button>
      </ListToolbar>
      {projects.isPending ? <LoadingRows label="Loading projects" /> : null}
      {projects.isError ? (
        <ErrorState
          error={projects.error}
          noun="projects"
          onRetry={() => void projects.refetch()}
        />
      ) : null}
      {projects.isSuccess ? (
        <FlatList
          data={projects.data}
          keyExtractor={(item) => item.entityId}
          contentContainerClassName="py-2"
          refreshControl={
            <RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />
          }
          ListEmptyComponent={
            <EmptyState
              icon={FolderKanban}
              title={archivedList.length ? "No active projects" : "No projects yet"}
              action={
                <Button onPress={() => setCreating(true)}>
                  <Icon as={Plus} className="size-4 text-primary-foreground" />
                  <Text>New project</Text>
                </Button>
              }
            />
          }
          renderItem={({ item }) => (
            <ProjectRow project={item} scope={scope} onPress={() => open(item)} />
          )}
          ListFooterComponent={
            archivedList.length ? (
              <Collapsible open={archivedOpen} onOpenChange={setArchivedOpen} className="mt-2">
                <CollapsibleTrigger
                  accessibilityLabel={`Archived, ${archivedList.length}`}
                  className="h-9 flex-row items-center gap-1 self-start px-4"
                >
                  <Text className="text-xs font-medium text-muted-foreground">Archived</Text>
                  <Text className="text-xs tabular-nums text-muted-foreground">
                    {archivedList.length}
                  </Text>
                  <Icon
                    as={ChevronRight}
                    className={cn("size-3.5 text-muted-foreground", archivedOpen && "rotate-90")}
                  />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  {archivedList.map((project) => (
                    <ProjectRow
                      key={project.entityId}
                      project={project}
                      scope={scope}
                      onPress={() => open(project)}
                      onRestore={
                        projectCapabilities({ level: project.level, archived: true }).canArchive
                          ? () => restore.restore(project.entityId)
                          : undefined
                      }
                    />
                  ))}
                </CollapsibleContent>
              </Collapsible>
            ) : null
          }
        />
      ) : null}
      {creating ? (
        <ProjectForm
          pending={write.isPending}
          error={write.error}
          onClose={() => {
            write.reset();
            setCreating(false);
          }}
          onSubmit={(value) =>
            write.mutate(
              { action: "createProject", ...value },
              {
                onSuccess: (result) => {
                  setCreating(false);
                  onOpenRecord({ kind: "project", id: result.id });
                },
              },
            )
          }
        />
      ) : null}
    </View>
  );
}

function ProjectRow({
  project,
  scope,
  onPress,
  onRestore,
}: {
  project: ProjectSummary;
  scope: QueryScope;
  onPress: () => void;
  onRestore?: () => void;
}) {
  return (
    <View className="flex-row items-center pr-2">
      <ListButton
        accessibilityLabel={project.name}
        onPress={onPress}
        testID={`project-${project.entityId}`}
        className="min-h-11 flex-1 gap-3 rounded-md px-4 py-2"
      >
        <ProjectIcon image={project.image} scope={scope} />
        <Text numberOfLines={1} className="flex-1 text-sm font-medium">
          {project.name}
        </Text>
        {onRestore ? null : <Icon as={ArrowRight} className="size-4 text-muted-foreground" />}
      </ListButton>
      {onRestore ? (
        <Button
          variant="ghost"
          size="icon"
          accessibilityLabel={`Restore ${project.name}`}
          onPress={onRestore}
        >
          <Icon as={RotateCcw} className="size-4 text-muted-foreground" />
        </Button>
      ) : null}
    </View>
  );
}
