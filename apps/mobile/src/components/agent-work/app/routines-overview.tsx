import { liveTurnStatuses } from "@substrate/contracts/agent-work";
import { isOpenRequest } from "@substrate/contracts/agent-work/presentation/requests/requests";
import {
  routineOverviewEntries,
  visibleRoutineEntries,
} from "@substrate/contracts/agent-work/presentation/routines/activity";
import {
  routineDateRanges,
  routineHistorySince,
  type RoutineDateRange,
} from "@substrate/contracts/agent-work/presentation/routines/date-range";
import { routineEnded } from "@substrate/contracts/agent-work/presentation/routines/groups";
import type { WorkGroup } from "@substrate/contracts/agent-work/presentation/work-console";

import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { workEntryRow } from "../activity/work-entry-row";
import { useAgentWorkEnv } from "../env";
import { usePullRefresh } from "../pull-refresh";
import { WorkList, type WorkListGroup } from "../work-list";
import { AttentionAgentAvatar } from "../work-ui";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { routineOverviewOptions, routinesOptions } from "@/features/agent-work/queries";
import { useNow } from "@/features/agent-work/use-now";
import { useAgentCatalog } from "@/features/agents/queries";
import { SearchBar } from "@/features/records/ui/layout";
import { ActionSheet, PickerSheet } from "@/features/records/ui/sheet";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { needsYouOptions } from "@/queries/workspace/options";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Hand,
  ListTodo,
  Repeat,
} from "lucide-react-native";

function FilterChip({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Button
      variant={active ? "secondary" : "outline"}
      size="sm"
      className="min-h-9 rounded-full px-3"
      onPress={onPress}
    >
      <Text numberOfLines={1}>{label}</Text>
      <Icon as={ChevronDown} className="size-3.5 text-muted-foreground" />
    </Button>
  );
}

/**
 * Routine runs across the owner's agents: what runs, waits and needs the owner, and past runs by
 * page, with search, an agent and a date filter, and each agent's routines to manage.
 */
export function RoutinesOverview({
  onSelect,
  onManage,
}: {
  onSelect: (agentId: string, target: { turnId?: string; itemId?: string }) => void;
  onManage: (agentId: string) => void;
}) {
  const { scope, openLink } = useAgentWorkEnv();
  const catalog = useAgentCatalog(scope);
  const agents = catalog.data?.agents ?? [];
  const [search, setSearch] = useState("");
  const [agentId, setAgentId] = useState("all");
  const [dateRange, setDateRange] = useState<RoutineDateRange>("all");
  const [pageIndex, setPageIndex] = useState(0);
  const [picking, setPicking] = useState<"agent" | "date" | "manage">();
  const minute = useNow(true, 60_000);
  const since = routineHistorySince(dateRange, minute);
  const selectedAgents = agents.filter((agent) => agentId === "all" || agent.id === agentId);
  const activity = useInfiniteQuery(
    routineOverviewOptions(
      scope,
      selectedAgents.map((agent) => agent.id),
      since,
    ),
  );
  const schedules = useQueries({
    queries: agents.map((agent) => routinesOptions(scope, agent.id)),
  });
  const routines = schedules
    .flatMap((query) => query.data ?? [])
    .filter((routine) => agentId === "all" || routine.userAgentId === agentId);
  const needsYou = useQuery(needsYouOptions(scope));
  const requests = needsYou.data?.requests ?? [];
  const pages = activity.data?.pages ?? [];
  const {
    pageIndex: index,
    page,
    history,
    entries,
  } = routineOverviewEntries(pages, pageIndex, requests);
  const second = useNow(
    entries.some(
      ({ entry }) => entry.kind === "turn" && liveTurnStatuses.includes(entry.turn.status),
    ),
  );
  const now = Math.max(minute, second);
  const refresh = usePullRefresh(() =>
    Promise.all([
      catalog.refetch(),
      activity.refetch(),
      needsYou.refetch(),
      ...schedules.map((query) => query.refetch()),
    ]),
  );
  const needle = search.trim().toLowerCase();
  const visible = visibleRoutineEntries(entries, agents, agentId, search);
  const labels: { label: WorkGroup; icon: WorkListGroup["icon"] }[] = [
    { label: "Needs you", icon: Hand },
    { label: "Running", icon: ListTodo },
    { label: "Waiting", icon: Clock },
    { label: "History", icon: Check },
  ];
  const canNext = !!page?.some(({ activity: item }) => !!item.nextCursor);
  const pager =
    index > 0 || canNext ? (
      <View
        accessibilityLabel="Routine history pagination"
        className="flex-row items-center justify-between gap-2 px-3"
      >
        <Text className="text-xs text-muted-foreground">
          {history.length} past runs on this page
        </Text>
        <View className="flex-row items-center">
          <Button
            variant="ghost"
            size="icon"
            className="size-10"
            accessibilityLabel="Previous page"
            disabled={activity.isFetching || index === 0}
            onPress={() => setPageIndex(index - 1)}
          >
            <Icon as={ChevronLeft} className="size-4 text-foreground" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="size-10"
            accessibilityLabel="Next page"
            disabled={activity.isFetching || !canNext}
            onPress={() => {
              setSearch("");
              if (index + 1 < pages.length) setPageIndex(index + 1);
              else
                void activity.fetchNextPage().then((result) => {
                  if (!result.isError) setPageIndex(index + 1);
                });
            }}
          >
            <Icon as={ChevronRight} className="size-4 text-foreground" />
          </Button>
        </View>
      </View>
    ) : undefined;
  const groups: WorkListGroup[] = labels.map(({ label, icon }) => ({
    label: label === "History" ? "Past runs" : label,
    icon,
    accessibilityLabel: `${label} routine runs`,
    footer: label === "History" ? pager : undefined,
    rows: visible.flatMap(({ agentId: id, entry }) => {
      if (entry.group !== label) return [];
      const agent = agents.find((item) => item.id === id);
      const request = requests.find((item) => item.turnId === entry.id && isOpenRequest(item));
      return [
        {
          ...workEntryRow(entry, now, request, openLink),
          context: agent?.name ?? "Agent",
          media: (
            <AttentionAgentAvatar name={agent?.name ?? "Agent"} avatar={agent?.avatar ?? null} />
          ),
        },
      ];
    }),
  }));
  const error =
    catalog.error ??
    activity.error ??
    needsYou.error ??
    schedules.find((query) => query.error)?.error ??
    null;
  const loading =
    catalog.isPending ||
    (agents.length > 0 &&
      (activity.isPending || needsYou.isPending || schedules.some((query) => query.isPending)));
  const stats = [
    {
      label: "Active routines",
      value: routines.filter(
        (routine) =>
          routine.enabled &&
          routine.revision === routine.approvedRevision &&
          !routineEnded(routine, now),
      ).length,
    },
    {
      label: "Running now",
      value: entries.filter(({ entry }) => entry.group === "Running").length,
    },
    { label: "Waiting", value: entries.filter(({ entry }) => entry.group === "Waiting").length },
    { label: "Past runs", value: entries.filter(({ entry }) => entry.group === "History").length },
  ];
  const filtered = !!needle || agentId !== "all" || dateRange !== "all";
  const clearFilters = () => {
    setSearch("");
    setAgentId("all");
    setDateRange("all");
    setPageIndex(0);
  };
  const manage = () => (agents.length === 1 ? onManage(agents[0]!.id) : setPicking("manage"));
  let emptyTitle = routines.length ? "No routine runs yet" : "No routines yet";
  let emptyDescription = routines.length
    ? "Your schedules are set up. Runs and results will appear here when scheduled work starts."
    : "Give an agent a schedule for recurring work. Its progress and results will appear here.";
  let emptyAction: ReactNode =
    agents.length === 1 ? (
      <Button size="sm" className="mt-2" onPress={manage}>
        <Text>Manage routines</Text>
      </Button>
    ) : null;
  if (filtered) {
    emptyTitle = "No matching routine runs";
    emptyDescription =
      "Try another date range or agent, or clear your search. Search covers the current page.";
    emptyAction = (
      <Button variant="outline" size="sm" className="mt-2" onPress={clearFilters}>
        <Text>Clear filters</Text>
      </Button>
    );
  }
  let body: ReactNode;
  if (loading) body = <LoadingRows rows={4} label="Loading work" />;
  else if (error)
    body = (
      <ErrorState
        error={error}
        noun="work"
        onRetry={() => {
          void catalog.refetch();
          void activity.refetch();
          void needsYou.refetch();
          schedules.forEach((query) => void query.refetch());
        }}
      />
    );
  else if (!visible.length)
    body = (
      <EmptyState
        icon={Repeat}
        title={emptyTitle}
        description={emptyDescription}
        action={emptyAction}
      />
    );
  else
    body = (
      <WorkList
        collapsible
        groups={groups}
        now={now}
        onSelect={(id) => {
          const selected = entries.find(({ entry }) => entry.id === id);
          if (selected)
            onSelect(
              selected.agentId,
              selected.entry.kind === "turn" ? { turnId: id } : { itemId: id },
            );
        }}
      />
    );
  return (
    <View className="flex-1">
      <ScrollView
        refreshControl={refresh}
        contentContainerClassName="gap-4 pb-12"
        keyboardShouldPersistTaps="handled"
      >
        <View className="gap-3 px-4 pt-3">
          <View className="flex-row items-start gap-3">
            <Text className="flex-1 text-sm text-muted-foreground">
              Scheduled work and results across your agents.
            </Text>
            {agents.length ? (
              <Button variant="outline" size="sm" onPress={manage}>
                <Text>Manage routines</Text>
                {agents.length > 1 ? (
                  <Icon as={ChevronDown} className="size-4 text-foreground" />
                ) : null}
              </Button>
            ) : null}
          </View>
          <View accessibilityLabel="Routine summary" className="flex-row flex-wrap gap-x-6 gap-y-2">
            {stats.map((stat) => (
              <View key={stat.label} className="flex-row items-center gap-2">
                <Text className="text-sm text-muted-foreground">{stat.label}</Text>
                <Text className="text-sm font-medium" style={{ fontVariant: ["tabular-nums"] }}>
                  {loading || error ? "—" : stat.value}
                </Text>
              </View>
            ))}
          </View>
        </View>
        <View className="gap-2">
          <SearchBar value={search} onChange={setSearch} placeholder="Search this page…" />
          <View className="flex-row flex-wrap items-center gap-2 px-4">
            <FilterChip
              label={agents.find((agent) => agent.id === agentId)?.name ?? "Agent"}
              active={agentId !== "all"}
              onPress={() => setPicking("agent")}
            />
            <FilterChip
              label={
                routineDateRanges.find(
                  (range) => range.value === dateRange && range.value !== "all",
                )?.label ?? "Date"
              }
              active={dateRange !== "all"}
              onPress={() => setPicking("date")}
            />
            {filtered ? (
              <Button variant="ghost" size="sm" className="min-h-9" onPress={clearFilters}>
                <Text>Clear filters</Text>
              </Button>
            ) : null}
          </View>
          <Text className="px-4 text-xs text-muted-foreground">
            {dateRange === "all" ? "All time. " : ""}Date filters apply to past runs. Current work
            stays visible.
          </Text>
        </View>
        <View className="px-1">{body}</View>
      </ScrollView>
      {picking === "agent" ? (
        <PickerSheet
          title="Agent"
          value={agentId}
          choices={[
            { value: "all", label: "All agents" },
            ...agents.map((agent) => ({ value: agent.id, label: agent.name })),
          ]}
          onSelect={(id) => {
            setAgentId(id);
            setPageIndex(0);
          }}
          onClose={() => setPicking(undefined)}
        />
      ) : null}
      {picking === "date" ? (
        <PickerSheet
          title="Date"
          value={dateRange}
          choices={[...routineDateRanges]}
          onSelect={(range) => {
            setDateRange(range);
            setPageIndex(0);
          }}
          onClose={() => setPicking(undefined)}
        />
      ) : null}
      {picking === "manage" ? (
        <ActionSheet
          title="Manage routines"
          onClose={() => setPicking(undefined)}
          actions={agents.map((agent) => ({
            label: agent.name,
            onPress: () => onManage(agent.id),
          }))}
        />
      ) : null}
    </View>
  );
}
