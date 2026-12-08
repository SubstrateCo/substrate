import {
  hiddenConversation,
  liveTurnStatuses,
  type AgentActivityView,
  type AgentStatusView,
} from "@substrate/contracts/agent-work";
import { conversationName } from "@substrate/contracts/messaging/conversations";

import { useInfiniteQuery, useQuery, type InfiniteData } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import { WorkList, type WorkListRow } from "../work-list";
import { WorkDetail } from "./work-detail";
import { workEntryRow } from "./work-entry-row";
import { isAccessFailure } from "@/api/access-failure";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PageHeader } from "@/components/layout/page-header";
import { PageBody } from "@/components/layout/page-layout";
import { PageSheet, PageSheetBody, PageSheetHeader } from "@/components/layout/sheet/page-sheet";
import { Pager, type PagerProps } from "@/components/table/pagination/table-pagination";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import { useMediaQuery } from "@/hooks/use-media-query";
import { isOpenRequest } from "@/lib/agent-work/requests/requests";
import { sessionKindLabels } from "@/lib/agent-work/status";
import { queueEntry, queueReasons, turnEntry, type WorkGroup } from "@/lib/agent-work/work-console";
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
import { Check, Clock, Hand, History, Laptop, ListTodo, MessageSquare } from "lucide-react";

const groups: { group: WorkGroup; label: string; icon: typeof Check }[] = [
  { group: "Needs you", label: "Needs you", icon: Hand },
  { group: "Running", label: "In progress", icon: ListTodo },
  { group: "Waiting", label: "Waiting", icon: Clock },
  { group: "History", label: "Recent activity", icon: History },
];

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
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const desktop = useMediaQuery("(min-width: 768px)");
  const description = `What ${name} is working on and what’s ready for you.`;
  const [pageIndex, setPageIndex] = useState(0);
  const realtimeLive = useRealtimeLive(organizationId);
  const activityOptions = agentActivityOptions(userId, organizationId, agentId);
  const activity = useInfiniteQuery({
    ...activityOptions,
    refetchInterval: agentWorkRefetch(
      realtimeLive,
      (data: InfiniteData<AgentActivityView>) => data.pages[0]?.refreshInMs ?? null,
    ),
  });
  // The page opens at its first history page, so later pages need not be read again on return.
  useFirstPageOnLeave(activityOptions.queryKey);
  const needsYou = useQuery(needsYouOptions(userId, organizationId));
  const conversations = useQuery(conversationsQueryOptions(organizationId));
  const selectedTurn = useQuery({
    ...turnOptions(userId, organizationId, selectedTurnId ?? ""),
    enabled: !!selectedTurnId,
  });
  const pages = resourceState(activity).data?.pages ?? [];
  const first = pages.at(0);
  // Only a running turn's label counts seconds. Without one, the page renders once a minute,
  // not every second.
  const counting = [
    ...(first?.currentTurns ?? []),
    ...(selectedTurn.data ? [selectedTurn.data] : []),
  ].some((turn) => liveTurnStatuses.includes(turn.status));
  const now = useNow(true, counting ? 1000 : 60_000);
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
  const entries = [...current, ...waiting, ...history];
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
  const rows: (WorkListRow & { group: WorkGroup })[] = entries.map((entry) => {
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
    let summary =
      entry.kind === "turn"
        ? (entry.turn.activity ?? undefined)
        : queueReasons[entry.queue.waitReason];
    const prompt = request?.payload;
    if (prompt?.type === "questions")
      summary = prompt.questions.map((question) => question.question).join(" · ");
    else if (prompt?.type === "proposal") summary = prompt.summary;
    else if (prompt) summary = prompt.title;
    return {
      ...workEntryRow(entry, organizationId, now, request),
      group: entry.group,
      selected: selected?.id === entry.id,
      summary,
      context:
        entry.kind === "queue"
          ? `${context}${entry.queue.items.length > 1 ? ` · ${entry.queue.items.length} inputs` : ""}`
          : context,
    };
  });
  const activeCount = current.filter(
    (entry) => entry.kind === "turn" && liveTurnStatuses.includes(entry.turn.status),
  ).length;
  const selectedSession =
    selected &&
    sessions.get(selected.kind === "turn" ? selected.turn.sessionId : selected.queue.sessionId);
  let desktopLabel: string | undefined;
  if (status) desktopLabel = "No desktop assigned";
  if (status?.device)
    desktopLabel = `${status.device.name} · ${status.device.online ? "online" : "offline"}`;
  const summary =
    desktopLabel || activeCount > 0 || waiting.length > 0 ? (
      <>
        {desktopLabel && (
          <span className="flex items-center gap-2">
            <Laptop aria-hidden="true" className="size-3.5 shrink-0" />
            {desktopLabel}
          </span>
        )}
        {(activeCount > 0 || waiting.length > 0) && (
          <span>
            {activeCount} active · {waiting.length} waiting
          </span>
        )}
      </>
    ) : null;
  const pagination: PagerProps | undefined =
    pageIndex > 0 || !!page?.nextCursor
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
      : undefined;
  const idle = rows.length > 0 && rows.every((row) => row.group === "History");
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
      <>
        <PageSheetHeader title="Work details" />
        <PageSheetBody className="flex flex-col">{body}</PageSheetBody>
      </>
    );
  }
  return (
    <section aria-label="Agent work" className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <PageBody width="reading">
        {/* Phones name this view in the agent's tabs, which also lead to its messages. */}
        {desktop ? (
          <PageHeader
            title="Work"
            description={description}
            actions={
              <Button variant="outline" size="sm" className="max-w-full" onClick={onMessage}>
                <MessageSquare aria-hidden />
                <span className="truncate">Message {name}</span>
              </Button>
            }
          />
        ) : (
          <p className="text-sm wrap-anywhere text-muted-foreground">{description}</p>
        )}
        {(summary || idle) && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <div className="flex flex-wrap items-center gap-2">{summary}</div>
            {idle && (
              <span className="flex items-center gap-2">
                <Check aria-hidden className="size-3.5" />
                No active work
              </span>
            )}
          </div>
        )}
        <WorkList
          collapsible
          groups={groups.map(({ group, label, icon }) => ({
            label,
            listLabel: group === "History" ? "Work history" : `${group} work`,
            icon,
            rows: rows.filter((row) => row.group === group),
            footer: group === "History" && pagination ? <Pager {...pagination} /> : undefined,
          }))}
          loading={activity.isPending}
          error={activity.error ?? needsYou.error}
          onRetry={() => {
            void activity.refetch();
            void needsYou.refetch();
          }}
          onSelect={onSelect}
          empty={
            <ContentNotice
              icon={ListTodo}
              title="Ready for the first task"
              description={`Send ${name} a message to get started. Progress and results will appear here.`}
              action={
                <Button size="sm" className="max-w-full" onClick={onMessage}>
                  <span className="truncate">Message {name}</span>
                </Button>
              }
            />
          }
        />
      </PageBody>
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
