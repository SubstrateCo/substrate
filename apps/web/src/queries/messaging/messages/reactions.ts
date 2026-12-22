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
  loadMessageSummary,
  toggleReaction,
  type Message,
} from "@/api/messaging/requests";
import { queryKeys } from "@/queries/keys";
import { messageHistoryCache } from "@/queries/messaging/options";
import {
  invalidateTargets,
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
      const pages = targets.filter(
        (target) => !!target.withReactionMessage && messageHistoryCache.owns(target.queryKey),
      );
      const matched = reactionPages(client, pages);
      const written =
        settled(matched) && writeToggledReactions(client, messageId, matched, reactions);
      return invalidateTargets(
        client,
        written ? targets.filter((target) => !pages.includes(target)) : targets,
      );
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

/** Whether every history page a reaction target matches is loaded and settled, so a patch can update it. */
export function canPatchReactions(client: QueryClient, pages: QueryTarget[]) {
  return settled(reactionPages(client, pages));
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
 * cannot undo a newer one. Resolves false when the read fails or is not applied.
 */
export async function patchMessageReactions(
  client: QueryClient,
  {
    organizationId,
    conversationId,
    messageId,
  }: Record<"organizationId" | "conversationId" | "messageId", string>,
  pages: QueryTarget[],
  {
    load = loadMessageSummary,
    shouldApply = () => true,
  }: { load?: typeof loadMessageSummary; shouldApply?: () => boolean } = {},
): Promise<boolean> {
  const matched = reactionPages(client, pages);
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

/**
 * Writes the reactions an own toggle returned. A read of the message's reactions in flight may
 * show a later or an earlier state, so the caller reads the pages instead; the toggle's realtime
 * echo reads them again either way.
 */
function writeToggledReactions(
  client: QueryClient,
  messageId: string,
  pages: Query[],
  reactions: Message["reactions"],
) {
  if (reactionReads.get(client)?.has(messageId)) return false;
  writeReactions(client, messageId, pages, reactions);
  return true;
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
