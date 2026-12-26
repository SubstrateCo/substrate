import { partialMatchKey, type QueryClient } from "@tanstack/react-query";

import { queryKeys } from "@/queries/keys";
import { forgetWorkspaceCache } from "@/queries/workspace-cache";

export async function clearAppData(client: QueryClient, organizationId: string, userId: string) {
  const prefixes = [
    queryKeys.tasks(organizationId),
    queryKeys.tables(organizationId),
    queryKeys.interfaces(organizationId),
    queryKeys.contactRecords(organizationId),
    queryKeys.contacts(organizationId),
    queryKeys.context(organizationId),
    queryKeys.messaging(organizationId),
    queryKeys.calendar(organizationId),
    queryKeys.mail(userId, organizationId),
  ];
  const filters = {
    predicate: (query: { queryKey: readonly unknown[] }) =>
      prefixes.some((prefix) => partialMatchKey(query.queryKey, prefix)),
  };
  await Promise.all([client.cancelQueries(filters), forgetWorkspaceCache(organizationId)]);
  client.removeQueries(filters);
}
