import { useQueries, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { useMemo, useState } from "react";

import type { Message } from "@/api/messaging/requests";
import { resourceState } from "@/lib/resource-state";
import {
  hasOlder,
  joinHistory,
  seedHistoryPage,
  withNewer,
  withOlder,
  type HistoryCursor,
} from "@/queries/messaging/messages/history-window";
import { useSendingMessage } from "@/queries/messaging/messages/messages";
import { messagesQueryOptions } from "@/queries/messaging/options";
import { useConversationRead } from "@/queries/messaging/unread/read-state";

/** An edge of the shown history: more to load, loading, failed, or the end. */
export type HistoryEdge = {
  status: "more" | "loading" | "error" | "end";
  onLoad: () => void;
};

export type MessageHistory = {
  sending: boolean;
  hasPrevious: boolean;
  onLatest: () => void;
  older: HistoryEdge;
  newer: HistoryEdge;
};

type HistoryWindow = {
  sending: boolean;
  target?: string;
  pages: HistoryCursor[];
  /** The window shown until a page of `pages` loads. */
  previous?: HistoryCursor[];
};

type PageQuery = {
  data: Message[] | undefined;
  error: Error | null;
  refetch: () => void;
};

const ended: HistoryEdge = { status: "end", onLoad: () => {} };

function pagesForTarget(
  target: string | undefined,
  latest: Message[] | undefined,
): HistoryCursor[] {
  return target && !latest?.some((row) => row.id === target) ? [{ aroundMessageId: target }] : [];
}

function nextWindow(
  current: HistoryWindow,
  target: string | undefined,
  sending: boolean,
  latest: Message[] | undefined,
  { rows, live, placeholder }: { rows?: Message[]; live: boolean; placeholder: boolean },
) {
  const previous = placeholder ? current.previous : undefined;
  if (current.target === target && current.sending === sending && current.previous === previous)
    return current;
  if (sending && !current.sending && !live)
    return { target, sending, pages: [], previous: current.pages };
  if (target && current.target !== target && !rows?.some((row) => row.id === target))
    return { target, sending, pages: pagesForTarget(target, latest), previous: current.pages };
  return { ...current, target, sending, previous };
}

function useVisibleHistory(current: HistoryWindow, loaded: PageQuery[], latest: PageQuery) {
  const count = current.pages.length;
  const { pages, shown } = useMemo(() => {
    const pages = loaded.slice(0, count);
    return {
      pages,
      shown: joinHistory(
        pages.map((page) => page.data),
        latest.data,
      ),
    };
  }, [loaded, count, latest.data]);
  const opening = count ? pages : [latest];
  const first = opening[0]!;
  if (!shown.rows && current.previous && !opening.some((page) => page.error)) {
    const previous = joinHistory(
      loaded.slice(count).map((page) => page.data),
      latest.data,
    );
    if (previous.rows) return { ...previous, pages, first, placeholder: true };
  }
  return { ...shown, pages, first, placeholder: false };
}

type HistoryScope = {
  organizationId: string;
  conversationId: string;
  threadId?: string;
  aroundMessageId?: string;
};

/**
 * The shown history of a conversation or thread: fixed pages joined to the live latest page.
 * `older` and `newer` load the next page at each edge.
 */
function useMessageHistory({
  organizationId,
  conversationId,
  threadId,
  aroundMessageId,
}: HistoryScope) {
  const client = useQueryClient();
  const latestOptions = messagesQueryOptions(organizationId, conversationId, threadId);
  const [current, setWindow] = useState<HistoryWindow>(() => {
    const cachedLatest = aroundMessageId
      ? client.getQueryData<Message[]>(latestOptions.queryKey)
      : undefined;
    return {
      sending: false,
      target: aroundMessageId,
      pages: pagesForTarget(aroundMessageId, cachedLatest),
    };
  });
  const options = (cursor: HistoryCursor) =>
    messagesQueryOptions(organizationId, conversationId, threadId, cursor);
  const latest = useQuery(latestOptions);
  const loaded = useQueries({
    queries: [...current.pages, ...(current.previous ?? [])].map(options),
    combine: pageQueries,
  });
  const visible = useVisibleHistory(current, loaded, latest);
  const { rows, live, placeholder, pages, first } = visible;
  const sending = useSendingMessage(organizationId, conversationId, threadId);
  const next = nextWindow(current, aroundMessageId, sending, latest.data, visible);
  if (next !== current) setWindow(next);

  const move = (pages: HistoryCursor[]) => setWindow({ ...current, pages, previous: undefined });
  const onLatest = () => setWindow({ ...current, pages: [], previous: current.pages });

  const settled = rows !== undefined && !placeholder;
  const last = pages.at(-1);
  const older = settled
    ? edge(first, hasOlder(current.pages[0], first.data ?? []), () => {
        const data = first.data;
        if (!data) return;
        const fixed = withOlder(current.pages, data);
        if (!current.pages.length)
          client.setQueryData<Message[]>(options(fixed[1]!).queryKey, (cached) =>
            seedHistoryPage(data, cached),
          );
        move(fixed);
      })
    : ended;
  const newer =
    settled && !live && last
      ? edge(latest.data === undefined ? latest : last, !!last.data?.length, () =>
          move(withNewer(current.pages, rows.at(-1))),
        )
      : ended;

  return {
    messages: historyMessages(visible, latest),
    history: { sending, hasPrevious: !live, onLatest, older, newer } satisfies MessageHistory,
  };
}

function historyMessages(
  { pages, live, rows, placeholder }: ReturnType<typeof useVisibleHistory>,
  latest: PageQuery,
) {
  const failed = (live ? [...pages, latest] : pages).filter((page) => page.error);
  const failure = rows === undefined ? failed[0] : failed.find((page) => page.data !== undefined);
  return {
    data: rows,
    error: failure?.error ?? null,
    isPlaceholderData: placeholder,
    refetch: () => failed.forEach((page) => page.refetch()),
  };
}

/** Shared history, resource phase, and read-marker wiring for conversation and thread streams. */
export function useMessageStream({
  readReady = true,
  markEmptyAsRead = false,
  ...scope
}: HistoryScope & {
  readReady?: boolean;
  markEmptyAsRead?: boolean;
}) {
  const { messages, history } = useMessageHistory(scope);
  const rows = messages.data ?? [];
  const resource = resourceState(messages);
  const empty =
    !!resource.data && !history.hasPrevious && rows.every((row) => row.id === scope.threadId);
  const canMarkRead =
    readReady && !messages.error && !messages.isPlaceholderData && !history.hasPrevious;
  const onLatestVisibleChange = useStreamRead(
    scope,
    canMarkRead ? rows.at(-1)?.id : undefined,
    markEmptyAsRead && empty,
  );
  return { messages, rows, resource, history, empty, onLatestVisibleChange };
}

function useStreamRead(
  { organizationId, conversationId, threadId }: HistoryScope,
  lastId: string | undefined,
  markEmpty: boolean,
) {
  const scopeKey = `${conversationId}:${threadId ?? ""}`;
  const [latestVisibleIn, setLatestVisibleIn] = useState<string>();
  const visible = latestVisibleIn === scopeKey || markEmpty;
  useConversationRead(organizationId, conversationId, visible ? lastId : undefined, threadId);
  return (showing: boolean) => setLatestVisibleIn(showing ? scopeKey : undefined);
}

function pageQueries(results: UseQueryResult<Message[]>[]): PageQuery[] {
  return results.map(({ data, error, refetch }) => ({ data, error, refetch }));
}

function edge(page: PageQuery, more: boolean, onLoad: () => void): HistoryEdge {
  if (page.error && !page.data) return { status: "error", onLoad: () => page.refetch() };
  if (!page.data) return { status: "loading", onLoad };
  return more ? { status: "more", onLoad } : ended;
}
