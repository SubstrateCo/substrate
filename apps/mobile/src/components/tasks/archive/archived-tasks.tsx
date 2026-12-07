import { formatShortDate } from "@substrate/contracts/format/date";
import { taskStatusLabels } from "@substrate/contracts/tasks";
import { archivedByName } from "@substrate/contracts/tasks/task-list";

import { useInfiniteQuery } from "@tanstack/react-query";

import { FlatList, RefreshControl, View } from "react-native";

import { TaskAssigneeAvatar } from "../cues/task-cues";
import { useTaskArchive } from "./use-task-archive";
import { SwipeableRow } from "@/components/gestures/swipeable-row";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { recordQueries } from "@/features/records/queries";
import type { ProjectDetail } from "@/features/records/requests";
import { ListButton, TaskStatusIcon } from "@/features/records/ui/rows";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { usePullRefresh } from "@/features/records/ui/use-pull-refresh";
import type { QueryScope } from "@/queries/keys";
import { Archive, RotateCcw } from "lucide-react-native";

type ArchivedTask = ProjectDetail["tasks"][number];

/** The project's archived tasks, newest first. They are read-only until someone restores them. */
export function ArchivedTasks({
  scope,
  detail,
  canEdit,
  onOpenTask,
}: {
  scope: QueryScope;
  detail: ProjectDetail;
  canEdit: boolean;
  onOpenTask: (id: string) => void;
}) {
  const archive = useTaskArchive(scope, detail.project.entityId);
  const archived = useInfiniteQuery(recordQueries.projectArchived(scope, detail.project.entityId));
  const pull = usePullRefresh(() => archived.refetch());
  const tasks: ArchivedTask[] = archived.data?.pages.flatMap((page) => page.items) ?? [];
  const actorsById = new Map(detail.actors.map((actor) => [actor.entityId, actor] as const));
  if (archived.isPending) return <LoadingRows label="Loading archived tasks" />;
  if (archived.isError && !archived.data)
    return (
      <ErrorState
        error={archived.error}
        noun="archived tasks"
        onRetry={() => void archived.refetch()}
      />
    );
  return (
    <FlatList
      data={tasks}
      keyExtractor={(task) => task.entityId}
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
      ListHeaderComponent={
        tasks.length ? (
          <View className="h-9 flex-row items-center gap-1.5 border-b border-border px-3">
            <View className="size-3" />
            <Icon as={Archive} className="size-3.5 text-muted-foreground" />
            <Text className="text-sm font-medium" accessibilityRole="header">
              Archived
            </Text>
            <Text className="flex-1 text-sm tabular-nums text-muted-foreground">
              {tasks.length}
            </Text>
            <Text className="text-xs text-muted-foreground">Read-only until restored</Text>
          </View>
        ) : null
      }
      ListEmptyComponent={
        <EmptyState
          icon={Archive}
          title="No archived tasks"
          description="Archived tasks leave the list and stay here, read-only, until someone restores them."
        />
      }
      ListFooterComponent={
        archived.hasNextPage ? (
          <Button
            variant="ghost"
            size="sm"
            className="m-2 self-start"
            disabled={archived.isFetchingNextPage}
            onPress={() => void archived.fetchNextPage()}
          >
            <Text>Show more archived tasks</Text>
          </Button>
        ) : null
      }
      renderItem={({ item: task }) => {
        const assignee = task.assigneeActorEntityId
          ? actorsById.get(task.assigneeActorEntityId)
          : undefined;
        const archivedBy = archivedByName(detail, task.archivedByActorEntityId);
        const restore = canEdit ? () => archive.restore(task) : undefined;
        const row = (
          <View className="min-h-11 flex-row items-center gap-1 bg-surface px-3">
            <View className="size-8 items-center justify-center">
              <TaskStatusIcon status={task.status} />
            </View>
            <ListButton
              accessibilityLabel={`${taskStatusLabels[task.status]}: ${task.title}`}
              onPress={() => onOpenTask(task.entityId)}
              className="min-h-11 flex-1 px-1 py-1"
            >
              <View className="min-w-0 flex-1">
                <Text numberOfLines={2} className="text-sm">
                  {task.title}
                </Text>
                {task.archivedAt ? (
                  <Text numberOfLines={1} className="text-xs text-muted-foreground">
                    {[archivedBy, formatShortDate(task.archivedAt)].filter(Boolean).join(" · ")}
                  </Text>
                ) : null}
              </View>
            </ListButton>
            {restore ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={archive.pendingId === task.entityId}
                accessibilityLabel={`Restore ${task.title}`}
                onPress={restore}
              >
                <Icon as={RotateCcw} className="size-4 text-foreground" />
                <Text>Restore</Text>
              </Button>
            ) : null}
            <View className="ml-2 w-6 items-center">
              <TaskAssigneeAvatar assignee={assignee} assigned={!!task.assigneeActorEntityId} />
            </View>
          </View>
        );
        if (!restore) return row;
        return (
          <SwipeableRow swipeRight={{ label: "Restore", icon: RotateCcw, onCommit: restore }}>
            {row}
          </SwipeableRow>
        );
      }}
    />
  );
}
