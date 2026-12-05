import { useQueries, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";

import { useEffect, useEffectEvent, useMemo, useState } from "react";

import type { Message } from "@/api/messaging/requests";
import type { HistoryEdge } from "@/components/messaging/messages/message-history";
import {
  hasOlder,
  joinHistory,
  withNewer,
  withOlder,
  type HistoryCursor,
} from "@/queries/messaging/messages/history-window";
import { useSendingMessage } from "@/queries/messaging/messages/messages";
import { messagesQueryOptions } from "@/queries/messaging/options";

type HistoryWindow = {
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

/**
 * The shown history of a conversation or thread: fixed pages joined to the live latest page.
 * `older` and `newer` load the next page at each edge.
 */
export function useMessageHistory({
  organizationId,
  conversationId,
  threadId,
  aroundMessageId,
}: {
  organizationId: string;
  conversationId: string;
  threadId?: string;
  aroundMessageId?: string;
}) {
  const client = useQueryClient();
  const [current, setWindow] = useState<HistoryWindow>(() => ({
    target: aroundMessageId,
    pages: aroundMessageId ? [{ aroundMessageId }] : [],
  }));
  const options = (cursor: HistoryCursor) =>
    messagesQueryOptions(organizationId, conversationId, threadId, cursor);
  const latest = useQuery(messagesQueryOptions(organizationId, conversationId, threadId));
  const loaded = useQueries({
    queries: [...current.pages, ...(current.previous ?? [])].map(options),
    combine: pageQueries,
  });
  const pages: PageQuery[] = loaded.slice(0, current.pages.length);
  // The joined rows keep their identity until a page changes, so unchanged rows skip rendering.
  const shown = useMemo(
    () =>
      joinHistory(
        loaded.slice(0, current.pages.length).map((page) => page.data),
        latest.data,
      ),
    [loaded, current.pages.length, latest.data],
  );
  // Until the new window loads, keep the previous one in place instead of a loading state.
  const opening: PageQuery[] = current.pages.length ? pages : [latest];
  const previous =
    !shown.rows && current.previous && !opening.some((page) => page.error)
      ? joinHistory(
          loaded.slice(current.pages.length).map((page) => page.data),
          latest.data,
        )
      : undefined;
  const placeholder = previous?.rows ? previous : undefined;
  const { rows, live } = placeholder ?? shown;

  let next = current;
  if (current.previous && (shown.rows || !placeholder)) next = { ...next, previous: undefined };
  if (current.target !== aroundMessageId) {
    next = { ...next, target: aroundMessageId };
    if (aroundMessageId && !rows?.some((row) => row.id === aroundMessageId))
      next = {
        ...next,
        pages: latest.data?.some((row) => row.id === aroundMessageId) ? [] : [{ aroundMessageId }],
        previous: current.pages,
      };
  }
  if (next !== current) setWindow(next);

  const move = (pages: HistoryCursor[]) => setWindow({ ...current, pages, previous: undefined });
  const onLatest = () => setWindow({ ...current, pages: [], previous: current.pages });
  const sending = useSendingMessage(organizationId, conversationId, threadId);
  const followSend = useEffectEvent(() => {
    if (!live) onLatest();
  });
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- A send starts in the mutation cache; the history follows it to the latest page.
    if (sending) followSend();
  }, [sending]);

  const settled = rows !== undefined && !placeholder;
  const first = opening[0]!;
  const last = pages.at(-1);
  const older = settled
    ? edge(first, hasOlder(current.pages[0], first.data ?? []), () => {
        if (!first.data) return;
        if (current.pages.length) return move(withOlder(current.pages, first.data));
        // The latest page becomes a fixed page that ends at its newest message: reuse its rows.
        const fixed = withOlder([], first.data);
        client.setQueryData(options(fixed[1]!).queryKey, first.data);
        move(fixed);
      })
    : ended;
  const newer =
    settled && !live && last
      ? // An empty last page reached the newest message; the latest page joins it.
        edge(last, !!last.data?.length, () => move(withNewer(current.pages, rows.at(-1))))
      : ended;

  const failed = [...pages, ...(live ? [latest] : [])].filter((page) => page.error);
  return {
    messages: {
      data: rows,
      error:
        (rows === undefined ? failed[0] : failed.find((page) => page.data !== undefined))?.error ??
        null,
      isPlaceholderData: !!placeholder,
      refetch: () => failed.forEach((page) => page.refetch()),
    },
    history: { sending, hasPrevious: !live, onLatest, older, newer },
  };
}

/** The page fields the history reads. `combine` keeps the list's identity until one changes. */
function pageQueries(results: UseQueryResult<Message[]>[]): PageQuery[] {
  return results.map(({ data, error, refetch }) => ({ data, error, refetch }));
}

/** The state of an edge page: an edge without data is still loading or has failed. */
function edge(page: PageQuery, more: boolean, onLoad: () => void): HistoryEdge {
  if (page.error && !page.data) return { status: "error", onLoad: () => page.refetch() };
  if (!page.data) return { status: "loading", onLoad };
  return more ? { status: "more", onLoad } : ended;
}
