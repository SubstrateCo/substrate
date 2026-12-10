import type { QueryClient } from "@tanstack/react-query";

import { listConversations } from "@/api/messaging/requests";
import type { Conversation } from "@/lib/messaging/conversations";
import { queryKeys } from "@/queries/keys";
import { startRowPatch } from "@/queries/messaging/row-patch";

function listQuery(client: QueryClient, organizationId: string) {
  return client
    .getQueryCache()
    .find<Conversation[]>({ queryKey: queryKeys.conversationList(organizationId), exact: true });
}

/** Whether the loaded Messages list is settled, so one conversation can be patched into it. */
export function canPatchConversationList(client: QueryClient, organizationId: string) {
  const query = listQuery(client, organizationId);
  return (
    !!query &&
    query.isActive() &&
    query.state.status === "success" &&
    query.state.fetchStatus === "idle" &&
    !query.state.isInvalidated
  );
}

/** The list's order: oldest first, then by ID, as the server sorts it. */
function before(a: Conversation, b: Conversation) {
  return a.createdAt < b.createdAt || (a.createdAt === b.createdAt && a.id < b.id);
}

/**
 * Reads one conversation as the Messages list shows it and writes it into the loaded list: it
 * replaces the listed row, joins the list in order, or leaves it when the reader no longer sees
 * it. Only the newest read of a conversation applies. Resolves false when the read fails, is not
 * applied, or the list started a read meanwhile, whose result may predate this one.
 */
export async function patchListedConversation(
  client: QueryClient,
  { organizationId, conversationId }: { organizationId: string; conversationId: string },
  {
    load = listConversations,
    shouldApply = () => true,
  }: { load?: typeof listConversations; shouldApply?: () => boolean } = {},
): Promise<boolean> {
  const query = listQuery(client, organizationId);
  if (!query || !canPatchConversationList(client, organizationId)) return false;
  const patch = startRowPatch(client, query, conversationId);
  let rows: Conversation[];
  try {
    rows = await load({ data: { organizationId, conversationId } });
  } catch {
    patch.stop();
    return false;
  }
  const settled = patch.settle(shouldApply);
  // A newer read of this conversation applies its own, newer row.
  if (settled !== "write") return settled === "newer";
  // The list holds no record discussion; a selected read may return one.
  const next = rows.find((row) => row.id === conversationId && !row.subject && !row.archived);
  client.setQueryData<Conversation[]>(query.queryKey, (current) => {
    if (!current) return current;
    const index = current.findIndex((row) => row.id === conversationId);
    if (index >= 0) return next ? current.with(index, next) : current.toSpliced(index, 1);
    if (!next) return current;
    const at = current.findIndex((row) => before(next, row));
    return at < 0 ? [...current, next] : current.toSpliced(at, 0, next);
  });
  return true;
}
