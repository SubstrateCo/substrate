import { liveTurnStatuses } from "@substrate/contracts/agent-work";

import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";

import { useState } from "react";
import type { ReactNode } from "react";

import type { AgentListItem } from "./agents-workspace-view";
import { AttentionAgentAvatar } from "./attention-agent-avatar";
import { RemoveQueuedWork } from "./remove-queued-work";
import { RoutinesOverviewView } from "./routines-overview-view";
import { StopWorkButton } from "./stop-work-button";
import type { WorkListGroup } from "./work-list";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/use-now";
import { outputLabel, outputLink } from "@/lib/agent-work/links";
import { isOpenRequest } from "@/lib/agent-work/requests";
import { routineActivity } from "@/lib/agent-work/routine-activity";
import { routineHistorySince, type RoutineDateRange } from "@/lib/agent-work/routine-date-range";
import { routineEnded } from "@/lib/agent-work/routine-groups";
import { turnLabel, turnTone } from "@/lib/agent-work/status";
import { entryTime, queueStatus, type WorkGroup } from "@/lib/agent-work/work-console";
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
  const [search, setSearch] = useState("");
  const [agentId, setAgentId] = useState("all");
  const [dateRange, setDateRange] = useState<RoutineDateRange>("all");
  const [pageIndex, setPageIndex] = useState(0);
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
  const needsYou = useQuery(needsYouOptions(userId, organizationId));
  const requests = needsYou.data?.requests ?? [];
  const pages = activity.data?.pages ?? [];
  const page = pages.at(Math.min(pageIndex, pages.length - 1));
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
      const output =
        entry.kind === "turn"
          ? entry.turn.outputs.find((output) => outputLink(organizationId, output))
          : undefined;
      const link = output && outputLink(organizationId, output);
      let actions: ReactNode;
      if (entry.kind === "queue") actions = <RemoveQueuedWork items={entry.queue.items} />;
      else if (liveTurnStatuses.includes(entry.turn.status))
        actions = <StopWorkButton turn={entry.turn} />;
      return [
        {
          id: entry.id,
          subject: entry.subject,
          context: agent?.name ?? "Agent",
          createdAt: entryTime(entry),
          selected: false,
          result: output && link ? { label: outputLabel(output), link } : undefined,
          actions,
          media: (
            <AttentionAgentAvatar name={agent?.name ?? "Agent"} avatar={agent?.avatar ?? null} />
          ),
          status:
            entry.kind === "turn"
              ? {
                  tone: turnTone(entry.turn, request),
                  label:
                    entry.group === "History" &&
                    entry.turn.status === "completed" &&
                    entry.turn.outcome !== "silent"
                      ? "Completed"
                      : turnLabel(entry.turn, now, request),
                }
              : queueStatus(entry.queue),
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
      onAgentChange={(id) => {
        setAgentId(id);
        setPageIndex(0);
      }}
      search={search}
      onSearchChange={setSearch}
      dateRange={dateRange}
      onDateRangeChange={(range) => {
        setDateRange(range);
        setPageIndex(0);
      }}
      onClearFilters={() => {
        setSearch("");
        setAgentId("all");
        setDateRange("all");
        setPageIndex(0);
      }}
      onManage={onManage}
      routineCount={
        schedules
          .flatMap((query) => query.data ?? [])
          .filter((routine) => agentId === "all" || routine.userAgentId === agentId).length
      }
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
          value: schedules
            .flatMap((query) => query.data ?? [])
            .filter(
              (routine) =>
                (agentId === "all" || routine.userAgentId === agentId) &&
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
                setSearch("");
                if (index < pages.length) setPageIndex(index);
                else
                  void activity.fetchNextPage().then((result) => {
                    if (!result.isError) setPageIndex(index);
                  });
              },
            }
          : undefined
      }
      filtered={!!needle || agentId !== "all" || dateRange !== "all"}
    />
  );
}
