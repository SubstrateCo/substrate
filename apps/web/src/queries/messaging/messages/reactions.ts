import {
  infiniteQueryOptions,
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";

import { listReactions, toggleReaction } from "@/api/messaging/requests";
import { queryKeys } from "@/queries/keys";
import { invalidateTargets, reactionTargets } from "@/queries/targets";

export function reactionMutationOptions(
  client: QueryClient,
  organizationId: string,
  conversationId: string,
  messageId: string,
) {
  return {
    mutationFn: (emoji: string) => toggleReaction({ data: { organizationId, messageId, emoji } }),
    onSuccess: () =>
      invalidateTargets(client, reactionTargets(organizationId, conversationId, { messageId })),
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
