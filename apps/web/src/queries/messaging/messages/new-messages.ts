import { inFlightReads } from "@substrate/contracts/in-flight";

import type { Query, QueryClient } from "@tanstack/react-query";

import { appendedMessages } from "../../context/empty-context";
import { queryKeys } from "../../keys";
import { latestMessagePage, messageHistoryCache } from "../options";
import { startHistoryPatch } from "./history-patches";
import { listMessages, loadMessageSummary, type Message } from "@/api/messaging/requests";

export const historyPageSize = 50;

export interface MessageLocation {
  organizationId: string;
  conversationId: string;
  threadId?: string;
}

const reads = inFlightReads<QueryClient, boolean>();

function latestPage(client: QueryClient, location: MessageLocation) {
  return latestMessagePage(
    client,
    location.organizationId,
    location.conversationId,
    location.threadId,
  );
}

export function canAppendNewMessages(client: QueryClient, location: MessageLocation) {
  const query = latestPage(client, location);
  return (
    !!query &&
    query.isActive() &&
    query.state.status === "success" &&
    query.state.fetchStatus === "idle" &&
    !query.state.isInvalidated &&
    !!query.state.data?.length
  );
}

function rootPages(
  client: QueryClient,
  { organizationId, conversationId, threadId }: MessageLocation,
) {
  const pages: { query: Query; root: Message | undefined }[] = [];
  const queries = client
    .getQueryCache()
    .findAll({ queryKey: queryKeys.messages(organizationId, conversationId) });
  for (const query of queries) {
    const rows = messageHistoryCache.read(query);
    const root = rows?.find((row) => row.id === threadId);
    if (root || !rows) pages.push({ query, root });
  }
  return pages;
}

export function replyCountUpdate(client: QueryClient, location: MessageLocation) {
  return classifyReplyUpdate(rootPages(client, location));
}

function classifyReplyUpdate(pages: ReturnType<typeof rootPages>) {
  if (!pages.length) return "none";
  if (!pages.some(({ query }) => query.isActive())) return "full";
  const settled = pages.every(
    ({ query }) => query.state.fetchStatus === "idle" && !query.state.isInvalidated,
  );
  return settled ? "root" : "full";
}

export async function refreshReplyCount(
  client: QueryClient,
  location: MessageLocation,
  {
    load = loadMessageSummary,
    shouldApply = () => true,
  }: { load?: typeof loadMessageSummary; shouldApply?: () => boolean } = {},
): Promise<boolean> {
  const { organizationId, conversationId, threadId } = location;
  if (!threadId) return false;
  const pages = rootPages(client, location);
  const update = classifyReplyUpdate(pages);
  if (update !== "root") return update === "none";
  const loaded = pages.filter(({ root }) => root);
  if (!loaded.some(({ query }) => query.isActive())) return false;
  const versions = new Map(
    loaded.map(({ query, root }) => [query, { root, error: query.state.errorUpdateCount }]),
  );
  const finish = startHistoryPatch([...versions.keys()]);
  try {
    let count: number;
    let hasLiveReplies: boolean;
    try {
      const summary = await load(organizationId, conversationId, threadId);
      count = summary.replyCount;
      hasLiveReplies = summary.hasLiveReplies;
    } catch {
      return false;
    }
    if (!shouldApply()) return false;
    const changes: Query[] = [];
    for (const { query, root } of rootPages(client, location)) {
      if (!root) continue;
      const version = versions.get(query);
      if (!version || client.getQueryCache().get(query.queryHash) !== query) return false;
      // A different thread can update the same page during this read.
      if (root !== version.root || query.state.errorUpdateCount !== version.error) return false;
      const { status, fetchStatus, isInvalidated } = query.state;
      if (status !== "success" || fetchStatus !== "idle" || isInvalidated) return false;
      if (root.replyCount < count) changes.push(query);
    }
    for (const query of changes)
      client.setQueryData<Message[]>(query.queryKey, (rows) =>
        rows?.map((row) =>
          row.id === threadId && row.replyCount < count
            ? { ...row, replyCount: count, hasLiveReplies }
            : row,
        ),
      );
    return true;
  } finally {
    finish();
  }
}

/**
 * Appends a message this client sent, as the send returned it, when the loaded latest page ends
 * with the message that preceded it. Otherwise another message may sit between them, and the
 * caller reads the page instead.
 */
export function appendSentMessage(
  client: QueryClient,
  location: MessageLocation,
  { previousMessageId, ...sent }: Message & { previousMessageId: string | null },
) {
  const query = latestPage(client, location);
  const settled =
    query?.state.status === "success" &&
    query.state.fetchStatus === "idle" &&
    !query.state.isInvalidated;
  if (!query || !settled) return false;
  const rows = query.state.data ?? [];
  if (rows.some((row) => row.id === sent.id)) return true;
  if ((rows.at(-1)?.id ?? null) !== previousMessageId) return false;
  appendedMessages(client, [sent]);
  client.setQueryData(query.queryKey, [...rows, sent].slice(-historyPageSize));
  return true;
}

export async function appendNewMessages(
  client: QueryClient,
  location: MessageLocation,
  {
    messageId,
    load = listMessages,
    shouldApply = () => true,
  }: {
    messageId?: string;
    load?: typeof listMessages;
    shouldApply?: () => boolean;
  } = {},
): Promise<boolean> {
  const query = latestPage(client, location);
  if (!query) return false;
  const has = () => !!messageId && !!query.state.data?.some((row) => row.id === messageId);
  const running = reads.running(client, query.queryHash);
  if (running) await running;
  if (has()) return true;
  if (
    !canAppendNewMessages(client, location) ||
    client.getQueryCache().get(query.queryHash) !== query
  )
    return false;
  const after = query.state.data!.at(-1)!.id;
  const read = (async () => {
    const finish = startHistoryPatch([query]);
    try {
      let newer: Message[];
      try {
        newer = await load({ data: { ...location, afterMessageId: after } });
      } catch {
        return false;
      }
      if (newer.length >= historyPageSize || !shouldApply()) return false;
      const current = query.state.data;
      if (!current || client.getQueryCache().get(query.queryHash) !== query) return false;
      const known = new Set(current.map((row) => row.id));
      // A full latest page that rolled past the cursor also covers this shorter batch.
      if (!known.has(after))
        return (
          has() ||
          (current.length === historyPageSize &&
            (!messageId || newer.some((row) => row.id === messageId)))
        );
      const added = newer.filter((row) => !known.has(row.id));
      appendedMessages(client, added);
      if (added.length)
        client.setQueryData(query.queryKey, [...current, ...added].slice(-historyPageSize));
      return !messageId || has();
    } finally {
      finish();
    }
  })();
  return reads.track(client, query.queryHash, read);
}
