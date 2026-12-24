import { hashKey, type QueryClient } from "@tanstack/react-query";

import { isLinkMetadataKey, queryKeys } from "../keys";
import { privateQueries } from "../realtime/access/private-access";

/** The inactive workspace missed access changes. Keep personal settings, but require
 * fresh reads before showing records, membership, or enabled apps again. */
export async function prepareWorkspaceReturn(
  client: QueryClient,
  organizationId: string,
  userId: string,
) {
  const destination = privateQueries(organizationId, userId);
  const personal = new Set(
    [
      queryKeys.sidebarSections(organizationId),
      queryKeys.presencePreferences(organizationId),
      queryKeys.workspaceNotificationPreferences(userId, organizationId),
    ].map(hashKey),
  );
  await client.cancelQueries({ predicate: destination });
  const cache = client.getQueryCache();
  for (const query of cache.findAll({ predicate: destination })) {
    if (isLinkMetadataKey(query.queryKey)) continue;
    if (personal.has(query.queryHash)) query.invalidate();
    else if (query.getObserversCount()) query.reset();
    else cache.remove(query);
  }
}
