import { useQuery } from "@tanstack/react-query";

import { useEffect, useEffectEvent, useState } from "react";

import { queryKeys } from "@/queries/keys";
import {
  useInvalidateLatestMessages,
  useSendingMessage,
} from "@/queries/messaging/messages/messages";
import { historyPageSize } from "@/queries/messaging/messages/new-messages";
import { messagesQueryOptions } from "@/queries/messaging/options";

type HistoryPosition = {
  target?: string;
  aroundMessageId?: string;
  beforeMessageId?: string;
  request?: { kind: "older" | "latest"; at: number };
  previous?: Pick<HistoryPosition, "aroundMessageId" | "beforeMessageId">;
  oldestId?: string;
};

type Rows = { id: string }[] | undefined;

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
  const invalidateLatest = useInvalidateLatestMessages(organizationId, conversationId, threadId);
  const [current, setPosition] = useState<HistoryPosition>({
    target: aroundMessageId,
    aroundMessageId,
  });
  const onOlderPage = isOlderPage(current);
  const messages = useQuery({
    ...messagesQueryOptions(organizationId, conversationId, threadId, {
      beforeMessageId: current.beforeMessageId,
      aroundMessageId: current.aroundMessageId,
    }),
    placeholderData: (previous, query) =>
      queryKeys
        .messages(organizationId, conversationId, threadId)
        .every((part, index) => query?.queryKey[index] === part)
        ? previous
        : undefined,
  });
  const latest = useQuery({
    ...messagesQueryOptions(organizationId, conversationId, threadId),
    enabled: onOlderPage,
  });
  const olderPageEmpty =
    messages.isSuccess && !messages.isPlaceholderData && messages.data.length === 0;
  const settled = settledPosition(current, {
    aroundMessageId,
    rows: messages.data,
    latestRows: latest.data,
    olderPageEmpty,
  });
  if (settled !== current) setPosition(settled);
  const pending = pendingMove(current, messages);
  const onLatest = () => {
    void invalidateLatest();
    setPosition({
      ...current,
      beforeMessageId: undefined,
      aroundMessageId: undefined,
      request: { kind: "latest", at: Date.now() },
    });
  };
  const sending = useSendingMessage(organizationId, conversationId, threadId);
  const followSend = useEffectEvent(() => {
    if (onOlderPage) onLatest();
  });
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- A send starts in the mutation cache. The latest page must be invalidated before the move so it refetches on mount.
    if (sending) followSend();
  }, [sending]);

  return {
    messages,
    history: {
      pending,
      sending,
      hasOlder: hasOlderPage(messages.data, current.oldestId),
      hasPrevious: pending === "latest" || newerThanShown(latest.data, messages.data),
      onLatest,
    },
    loadOlder: (messageId: string | undefined) =>
      setPosition({
        ...current,
        beforeMessageId: messageId,
        aroundMessageId: undefined,
        request: { kind: "older", at: Date.now() },
        previous: {
          beforeMessageId: current.beforeMessageId,
          aroundMessageId: current.aroundMessageId,
        },
      }),
  };
}

function isOlderPage(position: HistoryPosition) {
  return !!position.beforeMessageId || !!position.aroundMessageId;
}

function settledPosition(
  current: HistoryPosition,
  {
    aroundMessageId,
    rows,
    latestRows,
    olderPageEmpty,
  }: { aroundMessageId: string | undefined; rows: Rows; latestRows: Rows; olderPageEmpty: boolean },
) {
  let next = selectionPosition(current, aroundMessageId, rows) ?? current;
  if (latestHoldsTarget(next, latestRows)) next = { ...next, aroundMessageId: undefined };
  if (olderPageEmpty) next = returnPosition(next) ?? next;
  return next;
}

function selectionPosition(
  current: HistoryPosition,
  aroundMessageId: string | undefined,
  rows: Rows,
) {
  if (current.target === aroundMessageId) return undefined;
  const missingTarget = aroundMessageId && !rows?.some((row) => row.id === aroundMessageId);
  const next = { ...current, target: aroundMessageId };
  if (missingTarget) {
    next.aroundMessageId = aroundMessageId;
    next.beforeMessageId = undefined;
  }
  return next;
}

function latestHoldsTarget(current: HistoryPosition, latestRows: Rows) {
  return (
    !!current.aroundMessageId &&
    !current.beforeMessageId &&
    !!latestRows?.some((row) => row.id === current.aroundMessageId)
  );
}

function returnPosition(current: HistoryPosition): HistoryPosition | undefined {
  if (!current.beforeMessageId || !current.previous) return undefined;
  return {
    ...current,
    ...current.previous,
    previous: undefined,
    oldestId: current.beforeMessageId,
  };
}

function pendingMove(
  { request }: HistoryPosition,
  messages: { isFetching: boolean; dataUpdatedAt: number },
) {
  return request && messages.isFetching && messages.dataUpdatedAt < request.at
    ? request.kind
    : undefined;
}

function hasOlderPage(rows: Rows, oldestId: string | undefined) {
  return rows?.length === historyPageSize && !rows.some((message) => message.id === oldestId);
}

function newerThanShown(latestRows: Rows, rows: Rows) {
  return !!latestRows?.length && !!rows && latestRows.at(-1)?.id !== rows.at(-1)?.id;
}
