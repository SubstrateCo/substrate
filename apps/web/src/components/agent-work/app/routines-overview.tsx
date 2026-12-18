import { liveTurnStatuses } from "@substrate/contracts/agent-work";

import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";

import type { ComponentProps, ReactNode } from "react";

import { optionField, useAgentsSearch } from "../work-hooks";
import { AttentionAgentAvatar } from "../work-ui";
import { workEntryRow } from "./activity/work-entry-row";
import { UpcomingRoutines } from "./upcoming-routines";
import { WorkList, type WorkListGroup } from "./work-list";
import { Pager, type PagerProps } from "@/components/data-table/pagination/table-pagination";
import { ContentNotice } from "@/components/feedback/content-notice";
import { FilterBar, type FilterValue } from "@/components/filters";
import { PageToolbar, SplitOverviewLayout } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { PageMobileBackButton } from "@/components/layout/page-layout/page-mobile-back-button";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import { isOpenRequest } from "@/lib/agent-work/requests/requests";
import { routineActivity } from "@/lib/agent-work/routines/activity";
import {
  routineDateRanges,
  routineHistorySince,
  type RoutineDateRange,
} from "@/lib/agent-work/routines/date-range";
import { groupRoutines, needsApproval, routineEnded } from "@/lib/agent-work/routines/groups";
import type { WorkGroup } from "@/lib/agent-work/work-console";
import type { ResourceState } from "@/lib/resource-state";
import {
  needsYouOptions,
  routineOverviewOptions,
  routinesOptions,
} from "@/queries/agent-work/server";
import { useRealtimeLive } from "@/queries/realtime/health";
import { Bot, CalendarDays, Check, ChevronDown, Clock, Hand, ListTodo, Repeat } from "lucide-react";

const groupDefs: { group: WorkGroup; label: string; icon: WorkListGroup["icon"] }[] = [
  { group: "Needs you", label: "Needs you", icon: Hand },
  { group: "Running", label: "Running", icon: ListTodo },
  { group: "Waiting", label: "Waiting", icon: Clock },
  { group: "History", label: "Past runs", icon: Check },
];

type OverviewAgents = ComponentProps<typeof UpcomingRoutines>["agents"];

function ManageRoutinesControl({
  agents,
  onManage,
}: {
  agents: OverviewAgents;
  onManage: (agentId: string) => void;
}) {
  if (!agents.length) return null;
  if (agents.length === 1)
    return (
      <Button variant="outline" size="sm" onClick={() => onManage(agents[0]!.id)}>
        Manage routines
      </Button>
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm">
          Manage routines <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {agents.map((agent) => (
          <DropdownMenuItem key={agent.id} onSelect={() => onManage(agent.id)}>
            <span aria-hidden>
              <AttentionAgentAvatar name={agent.name} avatar={agent.avatar} />
            </span>
            {agent.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function RoutinesOverview({
  agents,
  catalog,
  onRetryCatalog,
  onSelect,
  onManage,
}: {
  agents: OverviewAgents;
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
  // The date range and routine ends need minutes; only a running turn's label counts seconds.
  const minute = useNow(true, 60_000);
  const realtimeLive = useRealtimeLive(organizationId);
  const agentsById = new Map(agents.map((agent) => [agent.id, agent]));
  const selectedIds = agents
    .filter((agent) => agentId === "all" || agent.id === agentId)
    .map((agent) => agent.id)
    .sort();
  const activity = useInfiniteQuery(
    routineOverviewOptions(
      userId,
      organizationId,
      selectedIds,
      routineHistorySince(dateRange, minute),
      realtimeLive,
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
  const pageIndex = Math.min(filters.page ?? 0, Math.max(pages.length - 1, 0));
  const page = pages.at(pageIndex);
  const current = routineActivity(pages[0] ? [pages[0]] : [], requests).filter(
    ({ entry }) => entry.group !== "History",
  );
  const history = routineActivity(page ? [page] : [], requests).filter(
    ({ entry }) => entry.group === "History",
  );
  const entries = [...current, ...history];
  const second = useNow(
    entries.some(
      ({ entry }) => entry.kind === "turn" && liveTurnStatuses.includes(entry.turn.status),
    ),
  );
  const now = Math.max(minute, second);
  const needle = search.trim().toLowerCase();
  const visible = entries.filter(({ agentId: id, entry }) => {
    const agent = agentsById.get(id);
    return (
      (agentId === "all" || id === agentId) &&
      (!needle || `${entry.subject} ${agent?.name ?? ""}`.toLowerCase().includes(needle))
    );
  });
  const groups: WorkListGroup[] = groupDefs.map(({ group, label, icon }) => ({
    label,
    icon,
    listLabel: `${group} routine runs`,
    rows: visible.flatMap(({ agentId: id, entry }) => {
      if (entry.group !== group) return [];
      const agent = agentsById.get(id);
      const request = requests.find((item) => item.turnId === entry.id && isOpenRequest(item));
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
  const upcoming = groupRoutines(routines, { now, filter: "active" }).flatMap((g) => g.routines);
  const pending = routines.filter(
    (routine) => !routineEnded(routine, now) && needsApproval(routine),
  );
  const stats = [
    ["active", upcoming.length],
    ["running", current.filter(({ entry }) => entry.group === "Running").length],
    ["waiting", current.filter(({ entry }) => entry.group === "Waiting").length],
  ] as const;
  const canNext = !!page?.some(({ activity }) => !!activity.nextCursor);
  const pagination: PagerProps | undefined =
    pageIndex > 0 || canNext
      ? {
          name: "Routine history",
          summary: `${history.length} past runs on this page`,
          pageIndex,
          pageCount: -1,
          canPrevious: pageIndex > 0,
          canNext,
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
      : undefined;
  const clearFilters = () =>
    setFilters({ query: undefined, agentFilter: undefined, dateRange: undefined, page: undefined });
  const filterValue: FilterValue<"agent" | "date"> = {};
  if (agentId !== "all") filterValue.agent = { operator: "is", values: [agentId] };
  if (dateRange !== "all") filterValue.date = { operator: "is", values: [dateRange] };
  const filtered = !!needle || agentId !== "all" || dateRange !== "all";
  const nothingYet =
    !loading && !error && !filtered && routines.length === 0 && entries.length === 0;
  let emptyTitle = routines.length > 0 ? "No routine runs yet" : "No routines yet";
  let emptyDescription =
    routines.length > 0
      ? "Your schedules are set up. Runs and results will appear here when scheduled work starts."
      : "Give an agent a schedule for recurring work. Its progress and results will appear here.";
  let emptyAction: ReactNode =
    agents.length === 1 ? (
      <Button size="sm" onClick={() => onManage(agents[0]!.id)}>
        Manage routines
      </Button>
    ) : undefined;
  if (filtered) {
    emptyTitle = "No matching routine runs";
    emptyDescription =
      "Try another date range or agent, or clear your search. Search covers the current page.";
    emptyAction = (
      <Button variant="outline" size="sm" onClick={clearFilters}>
        Clear filters
      </Button>
    );
  }
  return (
    <SplitOverviewLayout
      label="Routines overview"
      resultsLabel="Routine runs"
      header={
        <PageHeader
          title="Routines"
          leading={<PageMobileBackButton label="Back to agents" />}
          description={
            !nothingYet && (
              <span aria-label="Routine summary" className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                {stats.map(([label, value]) => (
                  <span key={label} className="flex items-center gap-1">
                    <span className="font-medium text-foreground tabular-nums">
                      {loading || error ? "-" : value}
                    </span>
                    <span>{label}</span>
                  </span>
                ))}
              </span>
            )
          }
          actions={
            nothingYet && emptyAction ? undefined : (
              <ManageRoutinesControl agents={agents} onManage={onManage} />
            )
          }
        />
      }
      toolbar={
        !nothingYet && (
          <div className="space-y-2">
            <PageToolbar
              search={{
                label: "Search routine history",
                placeholder: "Search runs on this page…",
                value: search,
                onChange: (value) => setFilters({ query: value || undefined }),
              }}
              filters={
                <>
                  <FilterBar
                    aria-label="Routine filters"
                    value={filterValue}
                    onValueChange={(value) => {
                      const id = value.agent?.values[0] ?? "all";
                      const nextRange: RoutineDateRange =
                        routineDateRanges.find((range) => range.value === value.date?.values[0])
                          ?.value ?? "all";
                      setFilters({
                        agentFilter: id === "all" ? undefined : id,
                        dateRange: nextRange === "all" ? undefined : nextRange,
                        page: undefined,
                      });
                    }}
                    onClear={clearFilters}
                    fields={[
                      optionField(
                        "agent",
                        "Agent",
                        Bot,
                        agents.map((agent) => ({
                          value: agent.id,
                          label: agent.name,
                          icon: (
                            <span aria-hidden>
                              <AttentionAgentAvatar name={agent.name} avatar={agent.avatar} />
                            </span>
                          ),
                        })),
                      ),
                      optionField(
                        "date",
                        "Date",
                        CalendarDays,
                        routineDateRanges.filter((range) => range.value !== "all"),
                      ),
                    ]}
                  />
                  {needle && agentId === "all" && dateRange === "all" && (
                    <Button variant="ghost" size="sm" onClick={clearFilters}>
                      Clear filters
                    </Button>
                  )}
                </>
              }
            />
            <p className="text-xs text-muted-foreground">Date filters apply to past runs only.</p>
          </div>
        )
      }
      footer={pagination && <Pager {...pagination} />}
      aside={
        !loading &&
        !error &&
        routines.length > 0 && (
          <UpcomingRoutines
            upcoming={upcoming}
            pending={pending}
            agents={agents}
            onManage={onManage}
          />
        )
      }
    >
      <WorkList
        groups={groups}
        loading={loading}
        error={error}
        onRetry={() => {
          onRetryCatalog();
          void activity.refetch();
          void needsYou.refetch();
          schedules.forEach((query) => void query.refetch());
        }}
        onSelect={(id) => {
          const selected = entries.find(({ entry }) => entry.id === id);
          if (selected)
            onSelect(
              selected.agentId,
              selected.entry.kind === "turn" ? { turnId: id } : { itemId: id },
            );
        }}
        empty={
          <ContentNotice
            icon={Repeat}
            title={emptyTitle}
            description={emptyDescription}
            action={emptyAction}
          />
        }
      />
    </SplitOverviewLayout>
  );
}
