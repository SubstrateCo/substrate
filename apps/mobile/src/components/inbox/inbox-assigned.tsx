import { assignedWorkGroups } from "@substrate/contracts/notifications/inbox";
import { taskStatusLabels } from "@substrate/contracts/tasks";

import { useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";
import { RefreshControl, ScrollView, View } from "react-native";

import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Text } from "@/components/ui/text";
import { inboxQueries } from "@/features/inbox/queries";
import type { AssignedTask, OwnedDeal } from "@/features/inbox/requests";
import { recordIcons } from "@/features/messaging/references/record-icons";
import { formatDate, formatMoney } from "@/features/records/format";
import { TaskStatusIcon } from "@/features/records/ui/rows";
import { EmptyState, ErrorState, LoadingRows, Notice } from "@/features/records/ui/states";
import { useWorkspaceApps } from "@/features/workspace/use-workspace-apps";
import type { RecordTarget } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import type { QueryScope } from "@/queries/keys";
import { useTheme } from "@/theme/provider";
import { AlertTriangle, ArrowRight, CheckCheck } from "lucide-react-native";

type Filter = "all" | "task" | "deal";

const filters = [
  { value: "all", label: "All" },
  { value: "task", label: "Tasks" },
  { value: "deal", label: "Deals" },
] as const;

/** The viewer's open tasks and deals, grouped by when they are due. */
export function InboxAssigned({
  scope,
  today,
  onOpenRecord,
  onAllTasks,
  onAllDeals,
}: {
  scope: QueryScope;
  today: string;
  onOpenRecord: (target: RecordTarget) => void;
  onAllTasks: () => void;
  onAllDeals: () => void;
}) {
  const { colors } = useTheme();
  const apps = useWorkspaceApps(scope);
  const tasksEnabled = apps.enabled("tasks");
  const crmEnabled = apps.enabled("crm");
  const taskQuery = useQuery(inboxQueries.assignedTasks(scope, tasksEnabled));
  const dealQuery = useQuery(inboxQueries.ownedDeals(scope, crmEnabled));
  const [filter, setFilter] = useState<Filter>("all");
  const [pulling, setPulling] = useState(false);
  // Each list reads only while its app is on; an off app lists nothing and shows no filter.
  const reads = [tasksEnabled && taskQuery, crmEnabled && dealQuery].filter(
    (read) => read !== false,
  );
  const tasks = tasksEnabled ? (taskQuery.data?.items ?? []) : [];
  const deals = crmEnabled ? (dealQuery.data?.items ?? []) : [];
  const count = tasks.length + deals.length;
  const loading = apps.query.isPending || reads.some((read) => read.isPending);
  // A failed refresh over loaded work keeps it, so only work that never loaded counts.
  const error = reads.some((read) => read.isError && !read.data);
  const retry = () => Promise.all(reads.map((read) => read.refetch()));
  const groups = assignedWorkGroups(tasks, deals, filter, today);
  let body: ReactNode;
  if (loading) body = <LoadingRows label="Loading your assigned work" />;
  else if (!count && error)
    body = <ErrorState error={null} noun="your work" onRetry={() => void retry()} />;
  else
    body = (
      <View className="gap-4 py-3">
        {tasksEnabled && crmEnabled && count > 0 ? (
          <View className="px-4">
            <SegmentedControl<Filter>
              accessibilityLabel="Assigned work type"
              value={filter}
              options={filters}
              onValueChange={setFilter}
              className="self-start"
            />
          </View>
        ) : null}
        {groups.length ? (
          groups.map((group) => (
            <View key={group.label} className="gap-1">
              <Text className="px-4 text-xs font-medium text-muted-foreground" role="heading">
                {group.label}{" "}
                <Text className="text-xs text-muted-foreground">{group.items.length}</Text>
              </Text>
              <View className="gap-px px-1">
                {group.items.map((item) =>
                  item.kind === "task" ? (
                    <TaskRow
                      key={item.task.entityId}
                      task={item.task}
                      today={today}
                      onOpen={onOpenRecord}
                    />
                  ) : (
                    <DealRow
                      key={item.deal.entityId}
                      deal={item.deal}
                      today={today}
                      onOpen={onOpenRecord}
                    />
                  ),
                )}
              </View>
            </View>
          ))
        ) : (
          <EmptyState icon={CheckCheck} title="Nothing assigned to you" />
        )}
        <View className="flex-row flex-wrap gap-2 px-2">
          {tasksEnabled && taskQuery.data?.hasMore && filter !== "deal" ? (
            <Button variant="ghost" size="sm" onPress={onAllTasks}>
              <Text>All tasks</Text>
              <Icon as={ArrowRight} className="size-4 text-foreground" />
            </Button>
          ) : null}
          {crmEnabled && dealQuery.data?.hasMore && filter !== "task" ? (
            <Button variant="ghost" size="sm" onPress={onAllDeals}>
              <Text>All deals</Text>
              <Icon as={ArrowRight} className="size-4 text-foreground" />
            </Button>
          ) : null}
        </View>
      </View>
    );
  return (
    <ScrollView
      className="flex-1"
      contentContainerClassName="pb-6"
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          onRefresh={() => {
            setPulling(true);
            void retry().finally(() => setPulling(false));
          }}
          tintColor={colors["muted-foreground"]}
          colors={[colors.primary]}
          progressBackgroundColor={colors.card}
        />
      }
    >
      {error && count ? (
        <Notice icon={AlertTriangle}>Some assigned work may be missing.</Notice>
      ) : null}
      {body}
    </ScrollView>
  );
}

/** The due date, red once it has passed; the empty text when there is none. */
function DueText({ value, empty, today }: { value: string | null; empty: string; today: string }) {
  if (!value) return <Text className="text-xs text-muted-foreground">{empty}</Text>;
  return (
    <Text className={cn("text-xs", value < today ? "text-destructive" : "text-foreground")}>
      {formatDate(value)}
    </Text>
  );
}

function WorkRow({
  icon,
  title,
  summary,
  dueDate,
  onPress,
}: {
  icon: ReactNode;
  title: string;
  summary: string;
  dueDate: ReactNode;
  onPress: () => void;
}) {
  return (
    <Pressable
      role="link"
      pressScale={false}
      onPress={onPress}
      accessibilityLabel={`${title}, ${summary}`}
      className="min-h-12 flex-row items-center gap-2.5 rounded-lg px-3 py-2 active:bg-row-hover"
    >
      {icon}
      <View className="min-w-0 flex-1">
        <Text className="text-sm font-medium" numberOfLines={1}>
          {title}
        </Text>
        <Text className="text-xs text-muted-foreground" numberOfLines={1}>
          {summary}
        </Text>
      </View>
      <View className="shrink-0 items-end">{dueDate}</View>
    </Pressable>
  );
}

function TaskRow({
  task,
  today,
  onOpen,
}: {
  task: AssignedTask;
  today: string;
  onOpen: (target: RecordTarget) => void;
}) {
  return (
    <WorkRow
      icon={<TaskStatusIcon status={task.status} />}
      title={task.title}
      summary={`${task.projectName} · ${taskStatusLabels[task.status]}`}
      dueDate={<DueText value={task.dueDate} empty="No due date" today={today} />}
      onPress={() => onOpen({ kind: "task", id: task.entityId, projectId: task.projectEntityId })}
    />
  );
}

function DealRow({
  deal,
  today,
  onOpen,
}: {
  deal: OwnedDeal;
  today: string;
  onOpen: (target: RecordTarget) => void;
}) {
  const place = [
    deal.companyName ?? "No company",
    deal.amount === null ? null : formatMoney(deal.amount, deal.currency),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <WorkRow
      icon={<Icon as={recordIcons.deal} className="size-4 text-muted-foreground" />}
      title={deal.title}
      summary={`${place} · ${deal.stageName}`}
      dueDate={<DueText value={deal.expectedCloseDate} empty="No close date" today={today} />}
      onPress={() => onOpen({ kind: "deal", id: deal.entityId })}
    />
  );
}
