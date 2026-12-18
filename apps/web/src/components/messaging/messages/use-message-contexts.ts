import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";

import type { MessagePageContext } from "@/api/context/links";
import {
  pageMessageContext,
  type MessageContextState,
} from "@/components/references/use-message-references";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { messagePageOptions } from "@/queries/context/links";

/**
 * The page as it is. A `select` result is structurally shared with the query observer's previous
 * result, also across a key change, while the page's own data is not.
 */
const samePage = <Page>(page: Page) => page;

function indexContexts(rows: MessagePageContext[]) {
  return new Map(rows.map((row) => [row.messageId, row]));
}

/**
 * Loads reference and link context for a set of message IDs in one conversation.
 */
export function useMessageContexts({
  conversationId,
  messageIds,
  keepPrevious = false,
  refetchOnMount,
}: {
  conversationId: string;
  messageIds: string[];
  keepPrevious?: boolean;
  refetchOnMount?: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const query = useQuery({
    ...messagePageOptions(organizationId, conversationId, messageIds),
    placeholderData: keepPrevious ? keepPreviousData : undefined,
    select: keepPrevious ? samePage : undefined,
    refetchOnMount,
  });
  const byId = new Map(query.data?.map((row) => [row.messageId, row]));
  return {
    byId,
    isPending: query.isPending,
    isPlaceholderData: query.isPlaceholderData,
    error: query.error,
    refetch: query.refetch,
    forMessage: (messageId: string | undefined): MessageContextState =>
      pageMessageContext(
        {
          data: byId,
          isPending: query.isPending,
          isPlaceholderData: query.isPlaceholderData,
          error: query.error,
          refetch: query.refetch,
        },
        messageId,
      ),
  };
}

/**
 * Loads reference and link context for messages spanning multiple conversations, grouping IDs per
 * conversation so each conversation makes at most one context query.
 */
export function useGroupedMessageContexts(
  items: readonly { conversationId: string; messageId: string; deletedAt?: string | null }[],
  enabled = true,
) {
  const { organizationId } = useWorkspaceScope();
  const messageIds = new Map<string, Set<string>>();
  for (const item of items) {
    if (item.deletedAt) continue;
    const ids = messageIds.get(item.conversationId) ?? new Set<string>();
    ids.add(item.messageId);
    messageIds.set(item.conversationId, ids);
  }
  const conversations = [...messageIds];
  const pages = useQueries({
    queries: conversations.map(([conversationId, ids]) => ({
      ...messagePageOptions(organizationId, conversationId, [...ids]),
      select: indexContexts,
      enabled,
    })),
  });
  const byConversation = new Map(conversations.map(([id], index) => [id, pages[index]]));
  return (item: { conversationId: string; messageId: string }): MessageContextState | undefined => {
    const page = byConversation.get(item.conversationId);
    return page && pageMessageContext(page, item.messageId);
  };
}
