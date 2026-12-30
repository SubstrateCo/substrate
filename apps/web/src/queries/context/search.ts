import { infiniteQueryOptions, queryOptions, useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { useConversationManagement } from "../messaging/conversations/management";
import { searchContext } from "@/api/context/search";

export type SearchInput = Parameters<typeof searchContext>[0]["data"];
type SearchPagesInput = Omit<SearchInput, "after" | "limit">;
export const searchOptions = (input: SearchInput) =>
  queryOptions({
    queryKey: [...queryKeys.search(input.organizationId), input],
    queryFn: ({ signal }) => searchContext({ data: input, signal }),
    retry: false,
  });

export const searchPagesOptions = (input: SearchPagesInput) => {
  const normalized = { ...input, query: input.query?.trim() ?? "" };
  return infiniteQueryOptions({
    queryKey: [...queryKeys.searchPages(input.organizationId), normalized],
    // SAFETY: The first page has no cursor; later pages use result IDs.
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      searchContext({ data: { ...normalized, after: pageParam, limit: 30 }, signal }),
    getNextPageParam: (lastPage) => (lastPage.length === 30 ? lastPage.at(-1)?.id : undefined),
    retry: false,
  });
};

export function useJoinSearchConversation(input: SearchPagesInput) {
  const client = useQueryClient();
  const { join } = useConversationManagement(input.organizationId, undefined, {
    joinErrorMessage: "We couldn’t join the channel. Please try again.",
  });
  const pages = searchPagesOptions(input);
  return {
    ...join,
    mutate: (conversationId: string) =>
      join.mutate(conversationId, {
        onSuccess: () =>
          client.setQueryData(
            pages.queryKey,
            (data) =>
              data && {
                ...data,
                pages: data.pages.map((page) =>
                  page.map((item) =>
                    item.conversationId === conversationId && item.membership
                      ? { ...item, membership: "joined" as const }
                      : item,
                  ),
                ),
              },
          ),
      }),
  };
}
