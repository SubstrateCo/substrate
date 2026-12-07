import { liveTurnStatuses, type AgentStatusView } from "@substrate/contracts/agent-work";
import {
  agentActivityEntries,
  selectedWorkEntry,
  workEntryDetails,
  type WorkEntry,
  type WorkGroup,
} from "@substrate/contracts/agent-work/presentation/work-console";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { useRef, useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";

import { AgentWorkEnvProvider, useAgentWorkEnv } from "../env";
import { usePullRefresh } from "../pull-refresh";
import { WorkList, type WorkListRow } from "../work-list";
import { WorkDetail, WorkDetailActions } from "./work-detail";
import { workEntryRow } from "./work-entry-row";
import {
  BottomSheet,
  BottomSheetHeader,
  BottomSheetScrollView,
  BottomSheetTitle,
  type BottomSheetHandle,
} from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import type { WorkLink } from "@/features/agent-work/links";
import { agentActivityOptions, turnOptions } from "@/features/agent-work/queries";
import { useNow } from "@/features/agent-work/use-now";
import { useConversations } from "@/features/messaging/queries/conversations/use-conversations";
import { useRealtimeLive } from "@/features/presence/use-presence";
import { isAccessError } from "@/features/records/format";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { needsYouOptions } from "@/queries/workspace/options";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Hand,
  History,
  Laptop,
  ListTodo,
  MessageSquare,
} from "lucide-react-native";

const groups: { group: WorkGroup; label: string; icon: typeof Check }[] = [
  { group: "Needs you", label: "Needs you", icon: Hand },
  { group: "Running", label: "In progress", icon: ListTodo },
  { group: "Waiting", label: "Waiting", icon: Clock },
  { group: "History", label: "Recent activity", icon: History },
];

const detailsTitle = "Work details";

export type WorkSelection = { turnId?: string; itemId?: string };

function Pager({
  pageIndex,
  canPrevious,
  canNext,
  disabled,
  onPageChange,
}: {
  pageIndex: number;
  canPrevious: boolean;
  canNext: boolean;
  disabled: boolean;
  onPageChange: (index: number) => void;
}) {
  return (
    <View
      accessibilityLabel="Work history pagination"
      className="flex-row items-center justify-end gap-1 px-3"
    >
      <Button
        variant="ghost"
        size="icon"
        accessibilityLabel="Previous page"
        disabled={disabled || !canPrevious}
        onPress={() => onPageChange(pageIndex - 1)}
      >
        <Icon as={ChevronLeft} className="size-4 text-foreground" />
      </Button>
      <Text className="text-xs text-muted-foreground">Page {pageIndex + 1}</Text>
      <Button
        variant="ghost"
        size="icon"
        accessibilityLabel="Next page"
        disabled={disabled || !canNext}
        onPress={() => onPageChange(pageIndex + 1)}
      >
        <Icon as={ChevronRight} className="size-4 text-foreground" />
      </Button>
    </View>
  );
}

/**
 * An agent's work: what needs the owner, what runs, what waits, and a page of history. A row opens
 * its details in a sheet.
 */
export function AgentActivity({
  agentId,
  name,
  status,
  selection,
  onSelect,
  onTranscript,
  onMessage,
}: {
  agentId: string;
  name: string;
  status?: AgentStatusView;
  selection: WorkSelection;
  onSelect: (selection: WorkSelection) => void;
  onTranscript: (turnId: string) => void;
  onMessage: () => void;
}) {
  const env = useAgentWorkEnv();
  const { scope, openLink, openAgentSettings } = env;
  const [pageIndex, setPageIndex] = useState(0);
  const sheet = useRef<BottomSheetHandle>(null);
  // The sheet sits above every screen, so it slides away before anything else opens.
  const away = (next: () => void) => () => sheet.current?.close(next);
  const sheetEnv = {
    ...env,
    openLink: (link: WorkLink) => away(() => openLink(link))(),
    openAgent: (id: string, target?: Parameters<typeof env.openAgent>[1]) =>
      away(() => env.openAgent(id, target))(),
    openAgentSettings: (id: string, settingsPage: "running") =>
      away(() => openAgentSettings(id, settingsPage))(),
    openNeedsYou: (id?: string) => away(() => env.openNeedsYou(id))(),
  };
  const activity = useInfiniteQuery(agentActivityOptions(scope, agentId, useRealtimeLive()));
  const needsYou = useQuery(needsYouOptions(scope));
  const conversations = useConversations(scope.organizationId);
  const selectedTurn = useQuery({
    ...turnOptions(scope, selection.turnId ?? ""),
    enabled: !!selection.turnId,
  });
  const pages = activity.data?.pages ?? [];
  const first = pages.at(0);
  // Only a running turn's label counts seconds. Without one, the page renders once a minute.
  const counting = [
    ...(first?.currentTurns ?? []),
    ...(selectedTurn.data ? [selectedTurn.data] : []),
  ].some((turn) => liveTurnStatuses.includes(turn.status));
  const now = useNow(true, counting ? 1000 : 60_000);
  const refresh = usePullRefresh(() => Promise.all([activity.refetch(), needsYou.refetch()]));
  const requests = (needsYou.data?.requests ?? []).filter(
    (request) => request.userAgentId === agentId,
  );
  const work = agentActivityEntries(pages, pageIndex, requests);
  const { page, sessions, current, waiting, all } = work;
  const selectedEntry = selectedWorkEntry(work, selection, selectedTurn.data, agentId, requests);
  const selected =
    isAccessError(activity.error) || isAccessError(selectedTurn.error) ? undefined : selectedEntry;
  const select = (id: string) => {
    const entry = all.find((item) => item.id === id);
    onSelect(entry?.kind === "queue" ? { itemId: id } : { turnId: id });
  };
  const row = (entry: WorkEntry): WorkListRow & { group: WorkGroup } => {
    const { request, summary, context } = workEntryDetails(
      entry,
      sessions,
      conversations.data,
      requests,
    );
    return {
      ...workEntryRow(entry, now, request, openLink),
      group: entry.group,
      summary,
      context,
    };
  };
  const rows = work.entries.map(row);
  const activeCount = current.filter(
    (entry) => entry.kind === "turn" && liveTurnStatuses.includes(entry.turn.status),
  ).length;
  let desktopLabel: string | undefined;
  if (status) desktopLabel = "No desktop assigned";
  if (status?.device)
    desktopLabel = `${status.device.name} · ${status.device.online ? "online" : "offline"}`;
  const idle = rows.length > 0 && rows.every((item) => item.group === "History");
  const paging = pageIndex > 0 || !!page?.nextCursor;
  const pager = paging ? (
    <Pager
      pageIndex={pageIndex}
      canPrevious={pageIndex > 0}
      canNext={!!page?.nextCursor}
      disabled={activity.isFetching}
      onPageChange={(index) => {
        if (index < pages.length) setPageIndex(index);
        else
          void activity.fetchNextPage().then((result) => {
            if (!result.isError) setPageIndex(index);
          });
      }}
    />
  ) : undefined;
  const error = activity.error ?? needsYou.error;
  let body: ReactNode;
  if (activity.isPending) body = <LoadingRows rows={4} label="Loading work" />;
  else if (error)
    body = isAccessError(error) ? (
      <EmptyState
        title="This work is unavailable"
        description="You may no longer have access to it."
      />
    ) : (
      <ErrorState
        error={error}
        noun="work"
        onRetry={() => {
          void activity.refetch();
          void needsYou.refetch();
        }}
      />
    );
  else if (!rows.length)
    body = (
      <EmptyState
        icon={ListTodo}
        title="Ready for the first task"
        description={`Send ${name} a message to get started. Progress and results will appear here.`}
        action={
          <Button size="sm" className="mt-2" onPress={onMessage}>
            <Text>Message {name}</Text>
          </Button>
        }
      />
    );
  else
    body = (
      <WorkList
        collapsible
        now={now}
        onSelect={select}
        groups={groups.map(({ group, label, icon }) => ({
          label,
          accessibilityLabel: group === "History" ? "Work history" : `${group} work`,
          icon,
          rows: rows.filter((item) => item.group === group),
          footer: group === "History" ? pager : undefined,
        }))}
      />
    );
  const open = !!(selection.turnId || selection.itemId);
  let detail: ReactNode = null;
  if (selected) {
    const session = sessions.get(
      selected.kind === "turn" ? selected.turn.sessionId : selected.queue.sessionId,
    );
    detail = (
      <WorkDetail
        key={selected.id}
        entry={selected}
        session={session}
        name={name}
        status={status}
        requests={requests}
        sourcePreviews={Object.assign({}, ...pages.map((item) => item.subjects))}
        now={now}
        onSelectTurn={(turnId) => onSelect({ turnId })}
        onOpenLink={sheetEnv.openLink}
        onSettings={() => sheetEnv.openAgentSettings(agentId, "running")}
      />
    );
  } else if (open) {
    if (activity.isPending || (selection.turnId && selectedTurn.isPending))
      detail = <LoadingRows rows={3} label="Loading work details" />;
    else if (selectedTurn.error && !isAccessError(selectedTurn.error))
      detail = (
        <ErrorState
          error={selectedTurn.error}
          noun="work details"
          onRetry={() => void selectedTurn.refetch()}
        />
      );
    else detail = <EmptyState title="This work is no longer available" />;
  }
  return (
    <View className="flex-1">
      <ScrollView refreshControl={refresh} contentContainerClassName="gap-4 pb-12 pt-4">
        <View className="gap-3 px-4">
          <View className="flex-row items-start gap-3">
            <View className="min-w-0 flex-1 gap-1">
              <Text className="text-lg font-semibold" accessibilityRole="header">
                Work
              </Text>
              <Text className="text-sm text-muted-foreground">
                What {name} is working on and what’s ready for you.
              </Text>
            </View>
            <Button
              variant="outline"
              size="sm"
              onPress={onMessage}
              accessibilityLabel={`Message ${name}`}
            >
              <Icon as={MessageSquare} className="size-4 text-foreground" />
              <Text>Message</Text>
            </Button>
          </View>
          {desktopLabel || activeCount > 0 || waiting.length > 0 || idle ? (
            <View className="flex-row flex-wrap items-center justify-between gap-2">
              <View className="flex-row flex-wrap items-center gap-2">
                {desktopLabel ? (
                  <View className="flex-row items-center gap-2">
                    <Icon as={Laptop} className="size-3.5 text-muted-foreground" />
                    <Text className="text-xs text-muted-foreground">{desktopLabel}</Text>
                  </View>
                ) : null}
                {activeCount > 0 || waiting.length > 0 ? (
                  <Text className="text-xs text-muted-foreground">
                    {activeCount} active · {waiting.length} waiting
                  </Text>
                ) : null}
              </View>
              {idle ? (
                <View className="flex-row items-center gap-2">
                  <Icon as={Check} className="size-3.5 text-muted-foreground" />
                  <Text className="text-xs text-muted-foreground">No active work</Text>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
        <View className="px-1">{body}</View>
      </ScrollView>
      {open ? (
        <BottomSheet ref={sheet} snapPoints={["88%"]} onClose={() => onSelect({})}>
          <AgentWorkEnvProvider value={sheetEnv}>
            <BottomSheetHeader className="flex-row items-center gap-2 border-b border-border">
              <BottomSheetTitle className="flex-1">{detailsTitle}</BottomSheetTitle>
              {selected ? (
                <WorkDetailActions
                  entry={selected}
                  onTranscript={(turnId) => away(() => onTranscript(turnId))()}
                  onRemoved={() => sheet.current?.close()}
                />
              ) : null}
            </BottomSheetHeader>
            <BottomSheetScrollView className="flex-1" contentContainerClassName="p-5 pb-10">
              {detail}
            </BottomSheetScrollView>
          </AgentWorkEnvProvider>
        </BottomSheet>
      ) : null}
    </View>
  );
}
