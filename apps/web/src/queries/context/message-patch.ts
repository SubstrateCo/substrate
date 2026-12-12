import { hashKey, type QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { createBurstPatcher } from "../messaging/burst-patcher";
import { messagePageCache } from "./links";
import { getMessagePage } from "@/api/context/links";

type Location = { organizationId: string; conversationId: string; messageId: string };

export function createContextPatcher(client: QueryClient, delayMs: number, load = getMessagePage) {
  return createBurstPatcher<Location>(
    delayMs,
    (location) => hashKey([location]),
    async ({ organizationId, conversationId, messageId }, current) => {
      const matching = () =>
        client.getQueryCache().findAll({
          queryKey: queryKeys.messagePages(organizationId, conversationId),
          predicate: (query) => queryKeys.messagePageIds(query.queryKey).includes(messageId),
        });
      const pages = matching();
      if (!pages.some((page) => page.isActive())) return false;
      const before = new Map(pages.map((page) => [page, page.state.data]));
      const rows = await load({ data: { organizationId, messageIds: [messageId] } }).catch(
        () => undefined,
      );
      const fresh = rows?.find((row) => row.messageId === messageId);
      if (!current() || !fresh) return false;
      // A page read, eviction or access reset can supersede a patch. Recheck every
      // occurrence before modifying any of them; fall back to normal invalidation.
      const updates = [];
      for (const page of matching()) {
        if (page.state.status !== "success" || page.state.fetchStatus !== "idle") return false;
        if (page.state.isInvalidated || before.get(page) !== page.state.data) return false;
        const data = messagePageCache.read(page);
        if (!data?.some((row) => row.messageId === messageId)) return false;
        updates.push({ page, data });
      }
      for (const { page, data } of updates)
        client.setQueryData(
          page.queryKey,
          data.map((row) => (row.messageId === messageId ? fresh : row)),
          { updatedAt: page.state.dataUpdatedAt },
        );
      return true;
    },
  );
}
