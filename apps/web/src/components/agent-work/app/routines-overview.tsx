import { liveTurnStatuses } from "@substrate/contracts/agent-work";

import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";

import type { ComponentProps, ReactNode } from "react";

import { AttentionAgentAvatar } from "../work-ui";
import { workEntryRow } from "./activity/work-entry-row";
import { UpcomingRoutines } from "./upcoming-routines";
import { useAgentsSearch } from "./use-agents-search";
import { WorkList, type WorkListGroup } from "./work-list";
import { Pager, type PagerProps } from "@/components/data-table/pagination/table-pagination";
import { ContentNotice } from "@/components/feedback/content-notice";
import { FilterBar, type FilterValue } from "@/components/filters";
import { PageToolbar, PageBody } from "@/components/layout/page-layout";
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

export function RoutinesOverview({
  agents,
  catalog,
  onRetryCatalog,
  onSelect,
  onManage,
}: {
  agents: ComponentProps<typeof UpcomingRoutines>["agents"];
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
  const since = routineHistorySince(dateRange, minute);
  const realtimeLive = useRealtimeLive(organizationId);
  const selectedAgents = agents.filter((agent) => agentId === "all" || agent.id === agentId);
  const activity = useInfiniteQuery(
    routineOverviewOptions(
      userId,
      organizationId,
      selectedAgents.map((agent) => agent.id).sort(),
      since,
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
  const second = useNow(
    entries.some(
      ({ entry }) => entry.kind === "turn" && liveTurnStatuses.includes(entry.turn.status),
    ),
  );
  const now = Math.max(minute, second);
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
  const upcoming = groupRoutines(routines, { now, filter: "active" }).flatMap(
    (group) => group.routines,
  );
  const pending = routines.filter(
    (routine) => !routineEnded(routine, now) && needsApproval(routine),
  );
  const stats = {
    active: upcoming.length,
    running: current.filter(({ entry }) => entry.group === "Running").length,
    waiting: current.filter(({ entry }) => entry.group === "Waiting").length,
  };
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
    setFilters({
      query: undefined,
      agentFilter: undefined,
      dateRange: undefined,
      page: undefined,
    });
  const filterValue: FilterValue<"agent" | "date"> = {};
  if (agentId !== "all") filterValue.agent = { operator: "is", values: [agentId] };
  if (dateRange !== "all") filterValue.date = { operator: "is", values: [dateRange] };
  let manage: ReactNode;
  if (agents.length === 1)
    manage = (
      <Button variant="outline" size="sm" onClick={() => onManage(agents[0]!.id)}>
        Manage routines
      </Button>
    );
  else if (agents.length > 1)
    manage = (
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
  let emptyTitle = "No routines yet";
  let emptyDescription =
    "Give an agent a schedule for recurring work. Its progress and results will appear here.";
  let emptyAction: ReactNode;
  if (routines.length > 0) {
    emptyTitle = "No routine runs yet";
    emptyDescription =
      "Your schedules are set up. Runs and results will appear here when scheduled work starts.";
  }
  if (agents.length === 1)
    emptyAction = (
      <Button size="sm" onClick={() => onManage(agents[0]!.id)}>
        Manage routines
      </Button>
    );
  const filtered = !!needle || agentId !== "all" || dateRange !== "all";
  // With no routines and no runs, the summary and filters have nothing to act on.
  const nothingYet =
    !loading && !error && !filtered && routines.length === 0 && entries.length === 0;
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
    <section
      aria-label="Routines overview"
      className="@container/routine-overview flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <PageBody
        width="full"
        scroll="content"
        header={
          <div>
            <PageHeader
              title="Routines"
              leading={<PageMobileBackButton label="Back to agents" />}
              description={
                !nothingYet && (
                  <span
                    aria-label="Routine summary"
                    className="flex flex-wrap gap-x-4 gap-y-1 text-xs"
                  >
                    {Object.entries(stats).map(([label, value]) => (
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
              actions={nothingYet && emptyAction ? undefined : manage}
            />
          </div>
        }
      >
        <div
          className={`grid min-h-0 min-w-0 flex-1 gap-6 ${!loading && !error && routines.length > 0 ? "grid-rows-2 @3xl/routine-overview:grid-cols-3 @3xl/routine-overview:grid-rows-1" : "grid-rows-1"}`}
        >
          <div className="flex min-h-0 min-w-0 flex-col gap-4 @3xl/routine-overview:col-span-2">
            {!nothingYet && (
              <div className="shrink-0 space-y-2 border-b pb-4">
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
                          {
                            id: "agent",
                            label: "Agent",
                            icon: Bot,
                            kind: "option",
                            operators: ["is"],
                            options: agents.map((agent) => ({
                              value: agent.id,
                              label: agent.name,
                              icon: (
                                <span aria-hidden>
                                  <AttentionAgentAvatar name={agent.name} avatar={agent.avatar} />
                                </span>
                              ),
                            })),
                          },
                          {
                            id: "date",
                            label: "Date",
                            icon: CalendarDays,
                            kind: "option",
                            operators: ["is"],
                            options: routineDateRanges.filter((range) => range.value !== "all"),
                          },
                        ]}
                      />
                      {search.trim() && agentId === "all" && dateRange === "all" && (
                        <Button variant="ghost" size="sm" onClick={clearFilters}>
                          Clear filters
                        </Button>
                      )}
                    </>
                  }
                />
                <p className="text-xs text-muted-foreground">
                  Date filters apply to past runs only.
                </p>
              </div>
            )}
            <section
              aria-label="Routine runs"
              tabIndex={0}
              className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain"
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
            </section>
            {pagination && (
              <div className="shrink-0 border-t pt-4">
                <Pager {...pagination} />
              </div>
            )}
          </div>
          {!loading && !error && routines.length > 0 && (
            <div className="flex min-h-0 min-w-0 flex-col border-t pt-4 @3xl/routine-overview:border-t-0 @3xl/routine-overview:border-l @3xl/routine-overview:pt-0 @3xl/routine-overview:pl-6">
              <UpcomingRoutines
                upcoming={upcoming}
                pending={pending}
                agents={agents}
                onManage={onManage}
              />
            </div>
          )}
        </div>
      </PageBody>
    </section>
  );
}
