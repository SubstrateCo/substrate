import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";

import { useState } from "react";

import type { AgentListItem } from "./agents-workspace-view";
import { AttentionAgentAvatar } from "./attention-agent-avatar";
import { RoutinesOverviewView } from "./routines-overview-view";
import type { WorkListGroup } from "./work-list";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/use-now";
import { isOpenRequest } from "@/lib/agent-work/requests";
import { routineActivity } from "@/lib/agent-work/routine-activity";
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
}: {
  agents: AgentListItem[];
  catalog: ResourceState<unknown>;
  onRetryCatalog: () => void;
  onSelect: (agentId: string, target: { turnId?: string; itemId?: string }) => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const [search, setSearch] = useState("");
  const [agentId, setAgentId] = useState("all");
  const now = useNow(true);
  const activity = useInfiniteQuery(
    routineOverviewOptions(userId, organizationId, agents.map((agent) => agent.id).sort()),
  );
  const schedules = useQueries({
    queries: agents.map((agent) => routinesOptions(userId, organizationId, agent.id)),
  });
  const needsYou = useQuery(needsYouOptions(userId, organizationId));
  const requests = needsYou.data?.requests ?? [];
  const entries = routineActivity(activity.data?.pages ?? [], requests);
  const needle = search.trim().toLowerCase();
  const visible = entries.filter(({ agentId: id, entry }) => {
    const agent = agents.find((agent) => agent.id === id);
    return (
      (agentId === "all" || id === agentId) &&
      (!needle || `${entry.subject} ${agent?.name ?? ""}`.toLowerCase().includes(needle))
    );
  });
  const labels: { label: WorkGroup; icon: WorkListGroup["icon"] }[] = [
    { label: "Running", icon: ListTodo },
    { label: "Needs you", icon: Hand },
    { label: "Waiting", icon: Clock },
    { label: "History", icon: Check },
  ];
  const groups: WorkListGroup[] = labels.map(({ label, icon }) => ({
    label,
    icon,
    listLabel: `${label} routine runs`,
    rows: visible
      .filter(({ entry }) => entry.group === label)
      .map(({ agentId: id, entry }) => {
        const agent = agents.find((agent) => agent.id === id);
        const request = requests.find(
          (request) => request.turnId === entry.id && isOpenRequest(request),
        );
        return {
          id: entry.id,
          subject: entry.subject,
          context: agent?.name ?? "Agent",
          createdAt: entryTime(entry),
          selected: false,
          media: (
            <AttentionAgentAvatar name={agent?.name ?? "Agent"} avatar={agent?.avatar ?? null} />
          ),
          status:
            entry.kind === "turn"
              ? { tone: turnTone(entry.turn, request), label: turnLabel(entry.turn, now, request) }
              : queueStatus(entry.queue),
        };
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
      onAgentChange={setAgentId}
      search={search}
      onSearchChange={setSearch}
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
            .filter((routine) => routine.enabled && routine.revision === routine.approvedRevision)
            .length,
          description: "Approved and enabled",
        },
        {
          label: "Running now",
          value: entries.filter(({ entry }) => entry.group === "Running").length,
          description: "Across all your agents",
        },
        {
          label: "Waiting",
          value: entries.filter(({ entry }) => entry.group === "Waiting").length,
          description: "Queued for a desktop",
        },
        {
          label: "Past runs",
          value: entries.filter(({ entry }) => entry.group === "History").length,
          description: activity.hasNextPage ? "In loaded history" : "All history loaded",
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
      hasMore={!!activity.hasNextPage}
      fetchingMore={activity.isFetchingNextPage}
      onLoadMore={() => void activity.fetchNextPage()}
      filtered={!!needle || agentId !== "all"}
    />
  );
}
