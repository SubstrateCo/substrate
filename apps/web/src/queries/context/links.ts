import { contextMessagePageLimit } from "@substrate/contracts/context/input";

import { keepPreviousData, queryOptions, replaceEqualDeep, skipToken } from "@tanstack/react-query";

import { cachedQuery, startsInAnyOrganization } from "../cached-data";
import { queryKeys } from "../keys";
import { takeEmptyContext } from "./empty-context";
import {
  getMessageLocation,
  getMessagePage,
  getRecordDiscussion,
  getRecordFollowing,
  getRecordLabels,
  getRelatedContext,
  type MessagePageContext,
} from "@/api/context/links";
import { loadMessageTarget } from "@/api/context/message-targets";
import type { Message } from "@/api/messaging/requests";

/** Timelines and their open threads must share the same page key. */
export function messageContextIds(messages: readonly Pick<Message, "id" | "deletedAt">[]) {
  const ids: string[] = [];
  for (const message of messages) if (!message.deletedAt) ids.push(message.id);
  return ids;
}

export const messagePageOptions = (
  organizationId: string,
  conversationId: string,
  messageIds: string[],
  getPage = getMessagePage,
) =>
  queryOptions({
    queryKey: queryKeys.messagePage(organizationId, conversationId, messageIds),
    queryFn: async ({ signal, client, queryKey }) => {
      const current = client.getQueryData<MessagePageContext[]>(queryKey);
      const cached = new Map<string, MessagePageContext>();
      const previous = new Map<string, MessagePageContext>();
      if (current) {
        // Refetch every ID, retaining only this page's rows for structural sharing.
        for (const row of current) previous.set(row.messageId, row);
      } else {
        const wanted = new Set<unknown>(messageIds);
        const pages = client
          .getQueryCache()
          .findAll({
            queryKey: queryKeys.messagePages(organizationId, conversationId),
            predicate: ({ queryKey: key }) =>
              queryKeys.messagePageIds(key).some((id) => wanted.has(id)),
          })
          .sort((a, b) => a.state.dataUpdatedAt - b.state.dataUpdatedAt);
        for (const page of pages) {
          for (const row of messagePageCache.read(page) ?? []) {
            if (!wanted.has(row.messageId)) continue;
            previous.set(row.messageId, row);
            if (page.state.status === "success" && !page.state.isInvalidated)
              cached.set(row.messageId, row);
          }
        }
        for (const id of messageIds)
          if (!cached.has(id) && takeEmptyContext(client, id))
            cached.set(
              id,
              replaceEqualDeep(previous.get(id), {
                messageId: id,
                messaging: [],
                links: [],
                people: [],
                agents: [],
              }),
            );
      }
      const missing = messageIds.filter((id) => !cached.has(id));
      const batches = Array.from(
        { length: Math.ceil(missing.length / contextMessagePageLimit) },
        (_, index) =>
          missing.slice(index * contextMessagePageLimit, (index + 1) * contextMessagePageLimit),
      );
      const rows = await Promise.all(
        batches.map((batch) => getPage({ data: { organizationId, messageIds: batch }, signal })),
      );
      const fetched = new Map(
        rows
          .flat()
          .map((row) => [row.messageId, replaceEqualDeep(previous.get(row.messageId), row)]),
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

export const messagePageCache = cachedQuery<typeof messagePageOptions>({
  owns: (queryKey) => startsInAnyOrganization(queryKey, queryKeys.messagePages("")),
  shows: (pages) => ({
    links: pages.flatMap((page) =>
      page.links.flatMap((link) =>
        link.location ? [link.entityId, link.location] : [link.entityId],
      ),
    ),
  }),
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

export const recordLabelsCache = cachedQuery<typeof recordLabelsOptions>({
  owns: (queryKey) => startsInAnyOrganization(queryKey, queryKeys.recordLabels("")),
  shows: (labels) => ({
    links: labels.flatMap((label) => (label.location ? [label.id, label.location] : [label.id])),
  }),
});

/** The newest 100 messages that reference or discuss a record, oldest first. */
export const relatedContextOptions = (organizationId: string, entityId: string) =>
  queryOptions({
    queryKey: queryKeys.related(organizationId, entityId),
    meta: { refreshError: "Couldn’t refresh related messages" },
    queryFn: async ({ signal }) => {
      const related = await getRelatedContext({
        data: { organizationId, entityId, group: "messages", limit: 100 },
        signal,
      });
      return (related.messages?.items ?? []).toReversed();
    },
    retry: false,
  });

const relatedFeedLength = queryKeys.related("", "entity").length;

/** Record groups share the prefix but sit one level deeper and show records, not messages. */
export const relatedContextCache = cachedQuery<typeof relatedContextOptions>({
  owns: (queryKey) =>
    queryKey.length === relatedFeedLength &&
    startsInAnyOrganization(queryKey, queryKeys.related("")),
  shows: (rows) => ({
    threads: rows.map((row) => ({
      conversationId: row.conversationId,
      rootId: row.threadId ?? row.messageId,
    })),
  }),
});
/** The record's own discussion ID, or null while nobody has opened it. */
export const recordDiscussionOptions = (organizationId: string, entityId: string) =>
  queryOptions({
    queryKey: queryKeys.recordDiscussion(organizationId, entityId),
    meta: { refreshError: "Couldn’t refresh discussion" },
    queryFn: ({ signal }) => getRecordDiscussion({ data: { organizationId, entityId }, signal }),
    retry: false,
  });
/** Whether the person follows the record's discussion, and whether by their own choice. */
export const recordFollowingOptions = (organizationId: string, entityId: string) =>
  queryOptions({
    queryKey: queryKeys.recordFollowing(organizationId, entityId),
    queryFn: ({ signal }) => getRecordFollowing({ data: { organizationId, entityId }, signal }),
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

/**
 * Where a message is now. A link names the conversation the message was in when it was copied,
 * so a thread that moved to another channel is found here.
 */
export const messageLocationOptions = (organizationId: string, messageId: string | undefined) =>
  queryOptions({
    queryKey: queryKeys.messageLocation(organizationId, messageId ?? ""),
    // Locations receive no realtime hints.
    staleTime: 0,
    queryFn: messageId
      ? ({ signal }) => getMessageLocation({ data: { organizationId, messageId }, signal })
      : skipToken,
    retry: false,
  });

export const messageTargetCache = cachedQuery<typeof messageTargetOptions>({
  owns: (queryKey) => startsInAnyOrganization(queryKey, queryKeys.messageTargets("")),
  shows: ({ root, message }) => ({ messages: [root.id, message.id] }),
});
