import { keepPreviousData, queryOptions, replaceEqualDeep, skipToken } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import {
  getMessagePage,
  getRecordDiscussion,
  getRecordLabels,
  getRelatedContext,
  type MessagePageContext,
} from "@/api/context/links";
import { loadMessageTarget } from "@/api/context/message-targets";

export const messagePageOptions = (
  organizationId: string,
  conversationId: string,
  messageIds: string[],
  getPage = getMessagePage,
) =>
  queryOptions({
    queryKey: queryKeys.messagePage(organizationId, conversationId, messageIds),
    queryFn: async ({ signal, client, queryKey }) => {
      const refetch = client.getQueryData(queryKey) !== undefined;
      const pages = client
        .getQueryCache()
        .findAll({ queryKey: queryKeys.messagePages(organizationId, conversationId) })
        .sort((a, b) => a.state.dataUpdatedAt - b.state.dataUpdatedAt);
      const cached = new Map<string, MessagePageContext>();
      const previous = new Map<string, MessagePageContext>();
      for (const { state } of pages) {
        // SAFETY: message page queries cache message context rows.
        for (const row of (state.data as MessagePageContext[] | undefined) ?? []) {
          previous.set(row.messageId, row);
          if (!refetch && state.status === "success" && !state.isInvalidated)
            cached.set(row.messageId, row);
        }
      }
      const missing = messageIds.filter((id) => !cached.has(id));
      const fetched = new Map(
        (missing.length > 0
          ? await getPage({ data: { organizationId, messageIds: missing }, signal })
          : []
        ).map((row) => [row.messageId, replaceEqualDeep(previous.get(row.messageId), row)]),
      );
      return messageIds.flatMap((id) => {
        const row = cached.get(id) ?? fetched.get(id);
        return row ? [row] : [];
      });
    },
    placeholderData: keepPreviousData,
    enabled: messageIds.length > 0,
    retry: false,
  });

export const recordLabelsOptions = (organizationId: string, ids: readonly string[]) => {
  const sorted = [...new Set(ids)].sort();
  return queryOptions({
    queryKey: queryKeys.recordLabels(organizationId, sorted),
    queryFn: sorted.length
      ? ({ signal }) => getRecordLabels({ data: { organizationId, ids: sorted }, signal })
      : skipToken,
    retry: false,
  });
};

/** The newest 100 messages that reference or discuss a record, oldest first. */
export const relatedContextOptions = (organizationId: string, entityId: string) =>
  queryOptions({
    queryKey: queryKeys.related(organizationId, entityId),
    queryFn: async ({ signal }) => {
      const related = await getRelatedContext({
        data: { organizationId, entityId, group: "messages", limit: 100 },
        signal,
      });
      return (related.messages?.items ?? []).toReversed();
    },
    retry: false,
  });
/** The record's own discussion ID, or null while nobody has opened it. */
export const recordDiscussionOptions = (organizationId: string, entityId: string) =>
  queryOptions({
    queryKey: queryKeys.recordDiscussion(organizationId, entityId),
    queryFn: ({ signal }) => getRecordDiscussion({ data: { organizationId, entityId }, signal }),
    retry: false,
  });
export const messageTargetOptions = (
  organizationId: string,
  conversationId: string | undefined,
  messageId: string | undefined,
  load = loadMessageTarget,
) =>
  queryOptions({
    queryKey: [...queryKeys.messageTargets(organizationId, conversationId ?? ""), messageId ?? ""],
    queryFn:
      conversationId && messageId
        ? () => load(organizationId, conversationId, messageId)
        : skipToken,
    retry: false,
  });
