import {
  infiniteQueryOptions,
  matchQuery,
  useMutation,
  useQueryClient,
  type QueryClient,
  type Query,
} from "@tanstack/react-query";

import { startHistoryPatch } from "./history-patches";
import {
  listReactions,
  type loadMessageSummary,
  toggleReaction,
  type Message,
} from "@/api/messaging/requests";
import { queryKeys } from "@/queries/keys";
import { messageHistoryCache } from "@/queries/messaging/options";
import {
  invalidateTargets,
  partitionTargets,
  queryTargetFilter,
  reactionTargets,
  type QueryTarget,
} from "@/queries/targets";

/** The mutation key of this client's reaction toggle on a message, which its realtime echo matches. */
export const reactionChangeKey = (
  organizationId: string,
  conversationId: string,
  messageId: string,
) => [...queryKeys.messages(organizationId, conversationId), "reactions", messageId] as const;

export function isReactionHistory(target: QueryTarget) {
  return !!target.withReactionMessage && messageHistoryCache.owns(target.queryKey);
}

export function reactionMutationOptions(
  client: QueryClient,
  organizationId: string,
  conversationId: string,
  messageId: string,
) {
  return {
    mutationKey: reactionChangeKey(organizationId, conversationId, messageId),
    // Each reply replaces all reactions on this message, even for different emoji.
    scope: { id: `message-reactions:${organizationId}:${conversationId}:${messageId}` },
    meta: { errorMessage: "Your reaction couldn’t be saved. Try selecting it again." },
    mutationFn: (emoji: string) => toggleReaction({ data: { organizationId, messageId, emoji } }),
    /** The toggle returns the message's reactions, so the pages showing it need no read. */
    onSuccess: ({ reactions }: { reactions: Message["reactions"] }) => {
      const targets = reactionTargets(organizationId, conversationId, { messageId });
      const { selected, remaining } = partitionTargets(targets, isReactionHistory);
      const matched = reactionPages(client, selected);
      // An overlapping summary has no revision. Discard it and reread the pages.
      const written = !reactionReads.get(client)?.delete(messageId) && settled(matched);
      if (written) writeReactions(client, messageId, matched, reactions);
      return invalidateTargets(client, written ? remaining : targets);
    },
  };
}

export function useToggleReaction(
  organizationId: string,
  conversationId: string,
  messageId: string,
) {
  return useMutation(
    reactionMutationOptions(useQueryClient(), organizationId, conversationId, messageId),
  );
}

function reactionPages(client: QueryClient, pages: QueryTarget[]) {
  if (!pages.length) return [];
  const filters = pages.map((target) => queryTargetFilter(target));
  return client.getQueryCache().findAll({
    predicate: (query) => filters.some((filter) => matchQuery(filter, query)),
  });
}

function settled(matched: Query[]) {
  return (
    matched.length > 0 &&
    matched.every(
      (query) =>
        query.state.data !== undefined &&
        query.state.fetchStatus === "idle" &&
        !query.state.isInvalidated,
    )
  );
}

const reactionReads = new WeakMap<QueryClient, Map<string, number>>();
let reactionRead = 0;

/**
 * Reads one message's reactions and writes them into the history pages that show it, instead of
 * reading those pages again. Only the newest read for a message applies, so an older response
 * cannot undo a newer one. Returns undefined for unsettled pages so the caller can invalidate
 * them immediately. Resolves false when the read fails or is not applied.
 */
export function patchMessageReactions(
  client: QueryClient,
  location: Record<"organizationId" | "conversationId" | "messageId", string>,
  pages: QueryTarget[],
  options: { load: typeof loadMessageSummary; shouldApply?: () => boolean },
) {
  const matched = reactionPages(client, pages);
  if (!settled(matched)) return;
  return readReactions(client, location, pages, options, matched);
}

async function readReactions(
  client: QueryClient,
  {
    organizationId,
    conversationId,
    messageId,
  }: Record<"organizationId" | "conversationId" | "messageId", string>,
  pages: QueryTarget[],
  {
    load,
    shouldApply = () => true,
  }: { load: typeof loadMessageSummary; shouldApply?: () => boolean },
  matched: Query[],
): Promise<boolean> {
  if (!matched.some((query) => query.isActive())) return false;
  const reads = reactionReads.get(client) ?? new Map<string, number>();
  reactionReads.set(client, reads);
  const read = ++reactionRead;
  reads.set(messageId, read);
  const finish = startHistoryPatch(matched);
  try {
    let reactions: Message["reactions"];
    try {
      reactions = (await load(organizationId, conversationId, messageId)).reactions;
    } catch {
      if (reads.get(messageId) === read) reads.delete(messageId);
      return false;
    }
    if (!shouldApply()) {
      if (reads.get(messageId) === read) reads.delete(messageId);
      return false;
    }
    if (reads.get(messageId) !== read) return true;
    reads.delete(messageId);
    // Pages may have changed while the summary was loading.
    writeReactions(client, messageId, reactionPages(client, pages), reactions);
    return true;
  } finally {
    finish();
  }
}

function writeReactions(
  client: QueryClient,
  messageId: string,
  pages: Query[],
  reactions: Message["reactions"],
) {
  for (const query of pages)
    if (client.getQueryCache().get(query.queryHash) === query)
      client.setQueryData<Message[]>(query.queryKey, (rows) =>
        rows?.map((row) => (row.id === messageId ? { ...row, reactions } : row)),
      );
}

const firstPageSize = { preview: 3, list: 25 };

/** `preview` reads the first few people for a hover card; `list` fills the people dialog. */
export const messageReactionsOptions = (
  organizationId: string,
  conversationId: string,
  messageId: string,
  emoji: string | undefined,
  size: keyof typeof firstPageSize,
) =>
  infiniteQueryOptions({
    queryKey: [
      ...queryKeys.messageReactions(organizationId, conversationId, messageId),
      emoji ?? null,
      size,
    ],
    // SAFETY: an absent cursor starts the first page; subsequent cursors are actor UUIDs.
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      listReactions({
        data: {
          organizationId,
          messageId,
          emoji,
          afterActorId: pageParam,
          limit: pageParam ? 25 : firstPageSize[size],
        },
        signal,
      }),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    staleTime: 30_000,
    retry: false,
  });
