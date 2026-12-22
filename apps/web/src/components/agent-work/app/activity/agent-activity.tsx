import {
  hiddenConversation,
  liveTurnStatuses,
  type AgentActivityView,
  type AgentRequestView,
  type AgentStatusView,
} from "@substrate/contracts/agent-work";
import { conversationName } from "@substrate/contracts/messaging/conversations";

import { useInfiniteQuery, useQuery, type InfiniteData } from "@tanstack/react-query";

import { useMemo, type ReactNode } from "react";

import type { WorkListRow } from "../work-list";
import { WorkDetail } from "./work-detail";
import { workEntryRow } from "./work-entry-row";
import { WorkOverview } from "./work-overview";
import { isAccessFailure } from "@/api/access-failure";
import { useInfinitePager } from "@/components/data-table";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PageSheet, PageSheetBody, PageSheetHeader } from "@/components/layout/sheet/page-sheet";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import { isOpenRequest } from "@/lib/agent-work/requests/requests";
import { sessionKindLabels } from "@/lib/agent-work/status";
import {
  queueEntry,
  queueReasons,
  turnEntry,
  type WorkEntry,
  type WorkGroup,
} from "@/lib/agent-work/work-console";
import { resourceState } from "@/lib/resource-state";
import {
  agentActivityOptions,
  agentWorkRefetch,
  needsYouOptions,
  turnOptions,
} from "@/queries/agent-work/server";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { useFirstPageOnLeave } from "@/queries/pagination/first-page";
import { useRealtimeLive } from "@/queries/realtime/health";
import { Clock, Hand, ListTodo } from "lucide-react";

const groups: { group: WorkGroup; label: string; icon: typeof Hand }[] = [
  { group: "Needs you", label: "Needs you", icon: Hand },
  { group: "Running", label: "In progress", icon: ListTodo },
  { group: "Waiting", label: "Waiting", icon: Clock },
];

function rowSummary(entry: WorkEntry, request?: AgentRequestView) {
  const prompt = request?.payload;
  if (prompt?.type === "questions")
    return prompt.questions.map((question) => question.question).join(" · ");
  if (prompt?.type === "proposal") return prompt.summary;
  if (prompt) return prompt.title;
  return entry.kind === "turn"
    ? (entry.turn.activity ?? (entry.turn.wakeReasons.join(" · ") || undefined))
    : queueReasons[entry.queue.waitReason];
}

export function AgentActivity({
  agentId,
  name,
  status,
  selectedTurnId,
  selectedItemId,
  onSelectTurn,
  onSelectQueue,
  onClearSelection,
  onTranscript,
  onMessage,
  notes,
}: {
  agentId: string;
  name: string;
  status?: AgentStatusView;
  selectedTurnId?: string;
  selectedItemId?: string;
  onSelectTurn: (turnId: string) => void;
  onSelectQueue: (itemId: string) => void;
  onClearSelection: () => void;
  onTranscript: (turnId: string) => void;
  onMessage: () => void;
  notes?: ReactNode;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const realtimeLive = useRealtimeLive(organizationId);
  const activityOptions = agentActivityOptions(userId, organizationId, agentId);
  const activity = useInfiniteQuery({
    ...activityOptions,
    refetchInterval: agentWorkRefetch(
      realtimeLive,
      (data: InfiniteData<AgentActivityView>) => data.pages[0]?.refreshInMs ?? null,
    ),
  });
  const pager = useInfinitePager(activity);
  // The page opens at its first history page, so later pages need not be read again on return.
  useFirstPageOnLeave(activityOptions.queryKey);
  const needsYou = useQuery(needsYouOptions(userId, organizationId));
  const conversations = useQuery(conversationsQueryOptions(organizationId));
  const data = resourceState(activity).data;
  const pages = useMemo(() => data?.pages ?? [], [data]);
  const first = pages.at(0);
  const selectedTurnInPages =
    !!selectedTurnId &&
    ((first?.currentTurns ?? []).some((turn) => turn.id === selectedTurnId) ||
      pages.some((candidate) => candidate.turns.some((turn) => turn.id === selectedTurnId)));
  const selectedTurn = useQuery({
    ...turnOptions(userId, organizationId, selectedTurnId ?? ""),
    enabled: !!selectedTurnId && !selectedTurnInPages,
  });
  // Only a running turn's label counts seconds.
  const counting = [
    ...(first?.currentTurns ?? []),
    ...(selectedTurn.data ? [selectedTurn.data] : []),
  ].some((turn) => liveTurnStatuses.includes(turn.status));
  const now = useNow(true, counting ? 1000 : 60_000);
  const page = pages.at(Math.min(pager.pageIndex, pages.length - 1));
  const sessions = useMemo(
    () => new Map(pages.flatMap((entry) => entry.sessions).map((session) => [session.id, session])),
    [pages],
  );
  const allRequests = resourceState(needsYou).data?.requests;
  const requests = useMemo(
    () => allRequests?.filter((request) => request.userAgentId === agentId) ?? [],
    [allRequests, agentId],
  );
  const current = (first?.currentTurns ?? []).map((turn) =>
    turnEntry(turn, first?.subjects[turn.id], sessions.get(turn.sessionId), requests),
  );
  const waiting = (first?.queue ?? []).map((queue) =>
    queueEntry(queue, sessions.get(queue.sessionId)),
  );
  const history = useMemo(
    () =>
      page?.turns.map((turn) =>
        turnEntry(turn, page.subjects[turn.id], sessions.get(turn.sessionId), requests, true),
      ) ?? [],
    [page, sessions, requests],
  );
  const entries = [...current, ...waiting, ...history];
  const selectedData = resourceState(selectedTurn).data;
  function findSelection() {
    if (!selectedItemId && !selectedTurnId) return;
    const live = [...current, ...waiting].find((entry) => {
      if (!selectedItemId) return entry.id === selectedTurnId;
      return entry.kind === "queue"
        ? entry.queue.items.some((item) => item.id === selectedItemId)
        : entry.turn.itemIds.includes(selectedItemId);
    });
    if (live) return live;
    for (const candidate of pages) {
      const index = candidate.turns.findIndex((turn) =>
        selectedItemId ? turn.itemIds.includes(selectedItemId) : turn.id === selectedTurnId,
      );
      if (index < 0) continue;
      if (candidate === page) return history[index];
      const turn = candidate.turns[index]!;
      return turnEntry(
        turn,
        candidate.subjects[turn.id],
        sessions.get(turn.sessionId),
        requests,
        true,
      );
    }
    if (!selectedItemId && selectedData?.userAgentId === agentId)
      return turnEntry(selectedData, undefined, sessions.get(selectedData.sessionId), requests);
  }
  const selected =
    isAccessFailure(activity.error) || isAccessFailure(selectedTurn.error)
      ? undefined
      : findSelection();
  const conversationsById = useMemo(
    () => new Map((conversations.data ?? []).map((conv) => [conv.id, conv])),
    [conversations.data],
  );
  const rows: (WorkListRow & { group: WorkGroup })[] = entries.map((entry) => {
    const session = sessions.get(
      entry.kind === "turn" ? entry.turn.sessionId : entry.queue.sessionId,
    );
    const place = session?.origin ?? session?.destination;
    const conversation = place?.conversationId ? conversationsById.get(place.conversationId) : null;
    let context = conversation ? conversationName(conversation) : "";
    if (!context && session) context = sessionKindLabels[session.kind];
    if (session?.placeVisible === false || (entry.kind === "turn" && !entry.turn.placeVisible))
      context = hiddenConversation;
    const request =
      entry.kind === "turn" && entry.turn.placeVisible
        ? requests.find((item) => item.turnId === entry.id && isOpenRequest(item))
        : undefined;
    return {
      ...workEntryRow(entry, organizationId, now, request),
      group: entry.group,
      selected: selected?.id === entry.id,
      summary: rowSummary(entry, request),
      context:
        entry.kind === "queue" && entry.queue.items.length > 1
          ? `${context} · ${entry.queue.items.length} inputs`
          : context,
    };
  });
  const selectedSession =
    selected &&
    sessions.get(selected.kind === "turn" ? selected.turn.sessionId : selected.queue.sessionId);
  let desktopLabel: string | undefined;
  if (status?.device)
    desktopLabel = `${status.device.name} · ${status.device.online ? "online" : "offline"}`;
  else if (status) desktopLabel = "No desktop assigned";
  let detail: ReactNode;
  if (selected) {
    detail = (
      <WorkDetail
        key={selected.id}
        entry={selected}
        currentTurns={first?.currentTurns ?? []}
        session={selectedSession}
        name={name}
        status={status}
        requests={requests}
        sourcePreviews={Object.assign({}, ...pages.map((candidate) => candidate.subjects))}
        now={now}
        onBack={onClearSelection}
        onSelectTurn={onSelectTurn}
        onTranscript={onTranscript}
      />
    );
  } else if (selectedTurnId || selectedItemId) {
    let body: ReactNode = <ContentNotice title="This work is no longer available" />;
    if (activity.isPending || (selectedTurnId && selectedTurn.isPending))
      body = <LoadingState label="Loading work details" variant="compact" />;
    else if (selectedTurn.error && !isAccessFailure(selectedTurn.error))
      body = (
        <ErrorState
          title="Couldn’t load work details"
          onRetry={() => void selectedTurn.refetch()}
        />
      );
    detail = (
      <>
        <PageSheetHeader title="Work details" />
        <PageSheetBody>{body}</PageSheetBody>
      </>
    );
  }
  return (
    <section aria-label="Agent work" className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <WorkOverview
        notes={notes}
        name={name}
        desktopLabel={desktopLabel}
        current={groups.map(({ group, label, icon }) => ({
          label,
          listLabel: `${group} work`,
          icon,
          rows: rows.filter((row) => row.group === group),
        }))}
        history={rows.filter((row) => row.group === "History")}
        pagination={pager.pager("Work history")}
        loading={activity.isPending}
        error={activity.error ?? needsYou.error}
        onRetry={() => {
          void activity.refetch();
          void needsYou.refetch();
        }}
        onSelect={(id) => {
          const found = entries.find((entry) => entry.id === id);
          if (found?.kind === "queue") onSelectQueue(id);
          else onSelectTurn(id);
        }}
        onMessage={onMessage}
      />
      <PageSheet
        open={!!detail}
        onOpenChange={(open) => !open && onClearSelection()}
        label="Work details"
      >
        {detail}
      </PageSheet>
    </section>
  );
}
