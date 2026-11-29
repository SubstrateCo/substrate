import { liveTurnStatuses, type AgentStatusView } from "@substrate/contracts/agent-work";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import { AgentActivityView, type ConsoleRow } from "./agent-activity-view";
import { WorkDetail } from "./work-detail";
import { isAccessFailure } from "@/api/access-failure";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/error-state";
import { LoadingState } from "@/components/feedback/loading-state";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/use-now";
import { hiddenConversation } from "@/lib/agent-work/hidden-records";
import { isOpenRequest } from "@/lib/agent-work/requests";
import { sessionKindLabels, turnLabel, turnTone } from "@/lib/agent-work/status";
import {
  entryTime,
  queueEntry,
  queueReasons,
  queueStatus,
  turnEntry,
} from "@/lib/agent-work/work-console";
import { conversationName } from "@/lib/messaging/conversations";
import { resourceState } from "@/lib/resource-state";
import { agentActivityOptions, needsYouOptions, turnOptions } from "@/queries/agent-work/server";
import { conversationsQueryOptions } from "@/queries/messaging/options";
import { Laptop } from "lucide-react";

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
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const [mode, setMode] = useState<"current" | "history">("current");
  const [pageIndex, setPageIndex] = useState(0);
  const activity = useInfiniteQuery({
    ...agentActivityOptions(userId, organizationId, agentId),
    refetchInterval: 30_000,
  });
  const needsYou = useQuery(needsYouOptions(userId, organizationId));
  const conversations = useQuery(conversationsQueryOptions(organizationId));
  const selectedTurn = useQuery({
    ...turnOptions(userId, organizationId, selectedTurnId ?? ""),
    enabled: !!selectedTurnId,
  });
  const now = useNow(true);
  const pages = resourceState(activity).data?.pages ?? [];
  const first = pages.at(0);
  const page = pages.at(Math.min(pageIndex, pages.length - 1));
  const sessions = new Map(
    pages.flatMap((entry) => entry.sessions).map((session) => [session.id, session]),
  );
  const requests = (resourceState(needsYou).data?.requests ?? []).filter(
    (request) => request.userAgentId === agentId,
  );
  const current = (first?.currentTurns ?? []).map((turn) =>
    turnEntry(turn, first?.subjects[turn.id], sessions.get(turn.sessionId), requests),
  );
  const waiting = (first?.queue ?? []).map((queue) =>
    queueEntry(queue, sessions.get(queue.sessionId)),
  );
  const history = (page?.turns ?? []).map((turn) =>
    turnEntry(turn, page?.subjects[turn.id], sessions.get(turn.sessionId), requests, true),
  );
  const entries = mode === "current" ? [...current, ...waiting] : history;
  const all = [
    ...current,
    ...waiting,
    ...pages.flatMap((page) =>
      page.turns.map((turn) =>
        turnEntry(turn, page.subjects[turn.id], sessions.get(turn.sessionId), requests, true),
      ),
    ),
  ];
  const selectedData = resourceState(selectedTurn).data;
  const selectedEntry = selectedItemId
    ? all.find((entry) =>
        entry.kind === "queue"
          ? entry.queue.items.some((item) => item.id === selectedItemId)
          : entry.turn.itemIds.includes(selectedItemId),
      )
    : (all.find((entry) => entry.id === selectedTurnId) ??
      (selectedData?.userAgentId === agentId
        ? turnEntry(selectedData, undefined, sessions.get(selectedData.sessionId), requests)
        : undefined));
  const selected =
    isAccessFailure(activity.error) || isAccessFailure(selectedTurn.error)
      ? undefined
      : selectedEntry;
  const onSelect = (id: string) => {
    const entry = all.find((entry) => entry.id === id);
    if (entry?.kind === "queue") {
      onSelectQueue(id);
    } else {
      onSelectTurn(id);
    }
  };
  const rows: ConsoleRow[] = entries.map((entry) => {
    const session = sessions.get(
      entry.kind === "turn" ? entry.turn.sessionId : entry.queue.sessionId,
    );
    const place = session?.origin ?? session?.destination;
    const conversation = conversations.data?.find(
      (conversation) => conversation.id === place?.conversationId,
    );
    let context = session ? sessionKindLabels[session.kind] : "";
    if (conversation) context = conversationName(conversation);
    if (session?.placeVisible === false) context = hiddenConversation;
    const request =
      entry.kind === "turn"
        ? requests.find((request) => request.turnId === entry.id && isOpenRequest(request))
        : undefined;
    return {
      id: entry.id,
      subject: entry.subject,
      group: entry.group,
      createdAt: entryTime(entry),
      selected: selected?.id === entry.id,
      context:
        entry.kind === "queue"
          ? `${context} · ${queueReasons[entry.queue.waitReason]}${entry.queue.items.length > 1 ? ` · ${entry.queue.items.length} inputs` : ""}`
          : context,
      status:
        entry.kind === "turn"
          ? { tone: turnTone(entry.turn, request), label: turnLabel(entry.turn, now, request) }
          : queueStatus(entry.queue),
    };
  });
  const activeCount = current.filter(
    (entry) => entry.kind === "turn" && liveTurnStatuses.includes(entry.turn.status),
  ).length;
  const selectedSession =
    selected &&
    sessions.get(selected.kind === "turn" ? selected.turn.sessionId : selected.queue.sessionId);
  let desktopLabel = "Loading desktop status";
  if (status) desktopLabel = "No desktop assigned";
  if (status?.device)
    desktopLabel = `${status.device.name} · ${status.device.online ? "online" : "offline"}`;
  let detail: ReactNode;
  if (selected) {
    detail = (
      <WorkDetail
        key={selected.id}
        entry={selected}
        session={selectedSession}
        name={name}
        status={status}
        requests={requests}
        helper={first?.helpers.find((helper) => helper.sessionId === selectedSession?.id)}
        sourcePreviews={Object.assign({}, ...pages.map((page) => page.subjects))}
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
      <div className="grid content-start gap-4 p-4">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="w-fit"
          onClick={onClearSelection}
        >
          Back to work
        </Button>
        {body}
      </div>
    );
  }
  return (
    <AgentActivityView
      name={name}
      summary={
        <>
          <Laptop aria-hidden="true" className="size-3.5 shrink-0" />
          <span>{desktopLabel}</span>
          <span>
            · {activeCount} active · {waiting.length} waiting
          </span>
        </>
      }
      mode={mode}
      onModeChange={(next) => {
        setMode(next);
        onClearSelection();
      }}
      rows={rows}
      loading={activity.isPending}
      error={activity.error ?? needsYou.error}
      onRetry={() => {
        void activity.refetch();
        void needsYou.refetch();
      }}
      onSelect={onSelect}
      detail={detail}
      pagination={
        mode === "history" && (pageIndex > 0 || !!page?.nextCursor)
          ? {
              name: "Work history",
              pageIndex,
              pageCount: -1,
              canPrevious: pageIndex > 0,
              canNext: !!page?.nextCursor,
              disabled: activity.isFetching,
              onPageChange: (index) => {
                if (index < pages.length) setPageIndex(index);
                else
                  void activity.fetchNextPage().then((result) => {
                    if (!result.isError) setPageIndex(index);
                  });
              },
            }
          : undefined
      }
    />
  );
}
