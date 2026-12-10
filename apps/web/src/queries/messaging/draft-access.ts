import { partialMatchKey, type QueryClient } from "@tanstack/react-query";

import { isAccessFailure } from "@/api/access-failure";
import { listConversations } from "@/api/messaging/requests";
import { retainConversationDraft } from "@/lib/messaging/composer-draft-access";
import type { Conversation } from "@/lib/messaging/conversations";
import { queryKeys } from "@/queries/keys";
import { conversationsQueryOptions } from "@/queries/messaging/options";

export function subscribeDraftAccess(
  client: QueryClient,
  organizationId: string,
  onRevoke: (accessible: (draftKey: string) => boolean) => void,
  load = listConversations,
) {
  const listPrefix = queryKeys.conversations(organizationId);
  const discussions = new Set<string>();
  const checking = new Set<string>();
  const rememberDiscussions = (rows: Conversation[]) => {
    for (const row of rows) if (row.kind === "discussion") discussions.add(row.id);
  };
  for (const [key, rows] of client.getQueriesData<Conversation[]>({ queryKey: listPrefix }))
    if ((key.length === listPrefix.length || key[listPrefix.length] === "selected") && rows)
      rememberDiscussions(rows);
  const organizationKey = JSON.stringify(queryKeys.organizationSummary(organizationId));
  return client.getQueryCache().subscribe((event) => {
    if (event.type !== "updated") return;
    const key = JSON.stringify(event.query.queryKey);
    const suffix = event.query.queryKey.slice(listPrefix.length);
    const list =
      partialMatchKey(event.query.queryKey, listPrefix) &&
      (suffix.length === 0 || (suffix.length === 2 && suffix[0] === "selected"));
    if (!list && key !== organizationKey) return;
    const unavailable = event.action.type === "error" && isAccessFailure(event.query.state.error);
    if (!unavailable && (!list || event.action.type !== "success")) return;
    const conversations = unavailable
      ? []
      : client.getQueryData<Conversation[]>(event.query.queryKey);
    if (!conversations) return;
    rememberDiscussions(conversations);
    const allowed = new Set(conversations.map((conversation) => conversation.id));
    // SAFETY: selected list keys come from queryKeys.conversationList with a string ID.
    const selectedId = list && suffix[0] === "selected" ? (suffix[1] as string) : undefined;
    onRevoke((draftKey) => {
      if (unavailable && key === organizationKey) return false;
      const conversationId = draftKey.split(":")[1]!;
      const retained = retainConversationDraft(conversationId, allowed, discussions, selectedId);
      // An active-only list omits archived channels without revoking access. Verify a missing
      // draft's conversation directly; its selected success or access failure decides retention.
      if (!retained && !selectedId && !unavailable) {
        if (!checking.has(conversationId)) {
          checking.add(conversationId);
          void client
            .query({
              ...conversationsQueryOptions(organizationId, conversationId),
              staleTime: 0,
              queryFn: ({ signal }) => load({ data: { organizationId, conversationId }, signal }),
            })
            .catch(() => {})
            .finally(() => checking.delete(conversationId));
        }
        return true;
      }
      return retained;
    });
  });
}
