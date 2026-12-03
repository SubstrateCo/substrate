import type { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { invalidateTargets, searchTargets } from "../targets";

export function staleSearches(client: QueryClient, organizationId: string) {
  return invalidateTargets(client, searchTargets(organizationId));
}

export function invalidateMessageWork(
  client: QueryClient,
  organizationId: string,
  messageId: string,
  entityId: string,
  location: string | null,
) {
  return invalidateTargets(client, [
    { queryKey: queryKeys.messagePages(organizationId), withMessage: messageId },
    ...[...new Set([entityId, ...(location ? [location] : [])])].map((id) => ({
      queryKey: queryKeys.related(organizationId, id),
    })),
    ...(location ? [{ queryKey: queryKeys.activity(organizationId, entityId) }] : []),
    ...searchTargets(organizationId),
  ]);
}
