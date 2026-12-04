import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";

import { workEntryRow } from "./activity/work-entry-row";
import type { AgentListItem } from "./agents-workspace-view";
import { AttentionAgentAvatar } from "./attention-agent-avatar";
import { RoutinesOverviewView } from "./routines-overview-view";
import { useAgentsSearch } from "./use-agents-search";
import type { WorkListGroup } from "./work-list";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import { isOpenRequest } from "@/lib/agent-work/requests/requests";
import { routineActivity } from "@/lib/agent-work/routines/activity";
import { routineHistorySince, type RoutineDateRange } from "@/lib/agent-work/routines/date-range";
import { routineEnded } from "@/lib/agent-work/routines/groups";
import type { WorkGroup } from "@/lib/agent-work/work-console";
import type { ResourceState } from "@/lib/resource-state";
import {
  needsYouOptions,
  routineOverviewOptions,
  routinesOptions,
} from "@/queries/agent-work/server";
import { Check, Clock, Hand, ListTodo } from "lucide-react";

export function RoutinesOverview({
  agents,
  catalog,
  onRetryCatalog,
  onSelect,
  onManage,
}: {
  agents: AgentListItem[];
  catalog: ResourceState<unknown>;
  onRetryCatalog: () => void;
  onSelect: (agentId: string, target: { turnId?: string; itemId?: string }) => void;
  onManage: (agentId: string) => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const [filters, setFilters] = useAgentsSearch();
  const search = filters.query ?? "";
  const agentId = filters.agentFilter ?? "all";
  const dateRange: RoutineDateRange = filters.dateRange ?? "all";
  const now = useNow(true);
  const since = routineHistorySince(dateRange, now);
  const selectedAgents = agents.filter((agent) => agentId === "all" || agent.id === agentId);
  const activity = useInfiniteQuery(
    routineOverviewOptions(
      userId,
      organizationId,
      selectedAgents.map((agent) => agent.id).sort(),
      since,
    ),
  );
  const schedules = useQueries({
    queries: agents.map((agent) => routinesOptions(userId, organizationId, agent.id)),
  });
  const routines = schedules
    .flatMap((query) => query.data ?? [])
    .filter((routine) => agentId === "all" || routine.userAgentId === agentId);
  const needsYou = useQuery(needsYouOptions(userId, organizationId));
  const requests = needsYou.data?.requests ?? [];
  const pages = activity.data?.pages ?? [];
  // History pages load by cursor, so a page index past the loaded pages starts over.
  const pageIndex = Math.min(filters.page ?? 0, Math.max(pages.length - 1, 0));
  const page = pages.at(pageIndex);
  const current = routineActivity(pages[0] ? [pages[0]] : [], requests).filter(
    ({ entry }) => entry.group !== "History",
  );
  const history = routineActivity(page ? [page] : [], requests).filter(
    ({ entry }) => entry.group === "History",
  );
  const entries = [...current, ...history];
  const needle = search.trim().toLowerCase();
  const visible = entries.filter(({ agentId: id, entry }) => {
    const agent = agents.find((agent) => agent.id === id);
    return (
      (agentId === "all" || id === agentId) &&
      (!needle || `${entry.subject} ${agent?.name ?? ""}`.toLowerCase().includes(needle))
    );
  });
  const labels: { label: WorkGroup; icon: WorkListGroup["icon"] }[] = [
    { label: "Needs you", icon: Hand },
    { label: "Running", icon: ListTodo },
    { label: "Waiting", icon: Clock },
    { label: "History", icon: Check },
  ];
  const groups: WorkListGroup[] = labels.map(({ label, icon }) => ({
    label: label === "History" ? "Past runs" : label,
    icon,
    listLabel: `${label} routine runs`,
    rows: visible.flatMap(({ agentId: id, entry }) => {
      if (entry.group !== label) return [];
      const agent = agents.find((agent) => agent.id === id);
      const request = requests.find(
        (request) => request.turnId === entry.id && isOpenRequest(request),
      );
      return [
        {
          ...workEntryRow(entry, organizationId, now, request),
          context: agent?.name ?? "Agent",
          selected: false,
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
    catalog.status === "loading" ||
    (agents.length > 0 &&
      (activity.isPending || needsYou.isPending || schedules.some((query) => query.isPending)));
  return (
    <RoutinesOverviewView
      agents={agents}
      agentId={agentId}
      onAgentChange={(id) =>
        setFilters({ agentFilter: id === "all" ? undefined : id, page: undefined })
      }
      search={search}
      onSearchChange={(query) => setFilters({ query: query || undefined })}
      dateRange={dateRange}
      onDateRangeChange={(range) =>
        setFilters({ dateRange: range === "all" ? undefined : range, page: undefined })
      }
      onClearFilters={() =>
        setFilters({
          query: undefined,
          agentFilter: undefined,
          dateRange: undefined,
          page: undefined,
        })
      }
      onManage={onManage}
      routineCount={routines.length}
      groups={groups}
      loading={loading}
      error={error}
      onRetry={() => {
        onRetryCatalog();
        void activity.refetch();
        void needsYou.refetch();
        schedules.forEach((query) => void query.refetch());
      }}
      stats={[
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
        {
          label: "Waiting",
          value: entries.filter(({ entry }) => entry.group === "Waiting").length,
        },
        {
          label: "Past runs",
          value: entries.filter(({ entry }) => entry.group === "History").length,
        },
      ]}
      onSelect={(id) => {
        const selected = entries.find(({ entry }) => entry.id === id);
        if (selected)
          onSelect(
            selected.agentId,
            selected.entry.kind === "turn" ? { turnId: id } : { itemId: id },
          );
      }}
      pagination={
        pageIndex > 0 || page?.some(({ activity }) => !!activity.nextCursor)
          ? {
              name: "Routine history",
              summary: `${history.length} past runs on this page`,
              pageIndex,
              pageCount: -1,
              canPrevious: pageIndex > 0,
              canNext: !!page?.some(({ activity }) => !!activity.nextCursor),
              disabled: activity.isFetching,
              onPageChange: (index) => {
                const next = index || undefined;
                if (index < pages.length) setFilters({ query: undefined, page: next });
                else {
                  setFilters({ query: undefined });
                  void activity.fetchNextPage().then((result) => {
                    if (!result.isError) setFilters({ page: next });
                  });
                }
              },
            }
          : undefined
      }
      filtered={!!needle || agentId !== "all" || dateRange !== "all"}
    />
  );
}
