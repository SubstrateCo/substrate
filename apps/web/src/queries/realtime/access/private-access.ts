import {
  partialMatchKey,
  type Query,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";

import { queryKeys, userKeyOrganization } from "../../keys";
import { writtenAlongBy } from "../../organizations/options";

type QueryPredicate = (query: { queryKey: QueryKey }) => boolean;

/** Matches what only members of the organization may read: its keys and the user's keys for it. */
export function privateQueries(organizationId: string | null, userId: string): QueryPredicate {
  return (query) =>
    organizationId !== null &&
    (partialMatchKey(query.queryKey, queryKeys.organization(organizationId)) ||
      userKeyOrganization(query.queryKey, userId) === organizationId);
}

/**
 * Whether a mounted read that `predicate` also selects writes this query's data, so this query
 * needs no read of its own. If that read is denied, the cache clears this query too.
 */
export function writtenAlongRead(
  queryClient: QueryClient,
  query: Query,
  predicate: (query: Query) => boolean,
) {
  const carrierKey = writtenAlongBy(query.queryKey);
  if (!carrierKey) return false;
  const carrier = queryClient.getQueryCache().find({ queryKey: carrierKey, exact: true });
  return !!carrier && carrier.isActive() && carrier.state.status !== "error" && predicate(carrier);
}

/** Drops unmounted values and reads mounted ones again, keeping them on screen meanwhile. */
export function recheckPrivate(
  queryClient: QueryClient,
  predicate: QueryPredicate,
  options?: { throwOnError: boolean },
) {
  const cache = queryClient.getQueryCache();
  for (const query of cache.findAll({ predicate })) {
    if (query.getObserversCount() === 0) cache.remove(query);
    // Availability is an access grant. Ordinary refreshes retain it, but access rechecks must not.
    else if (query.isDisabled() || query.queryKey[3] === "field-availability") query.reset();
  }
  const along = (query: Query) => writtenAlongRead(queryClient, query, predicate);
  return Promise.all([
    queryClient.invalidateQueries(
      { predicate: (query) => predicate(query) && !along(query) },
      options,
    ),
    queryClient.invalidateQueries({
      predicate: (query) => predicate(query) && along(query),
      refetchType: "none",
    }),
  ]).then(() => {});
}

/** Clears every matching value at once, mounted or not. */
export function resetPrivate(
  queryClient: QueryClient,
  organizationId: string | null,
  predicate: QueryPredicate,
) {
  const cache = queryClient.getQueryCache();
  const queries = cache.findAll({ predicate });
  const placeholders = organizationId
    ? [queryKeys.conversationMessages(organizationId), queryKeys.messagePages(organizationId)]
    : [];
  for (const query of queries) {
    if (placeholders.some((prefix) => partialMatchKey(query.queryKey, prefix)))
      queryClient.setQueryData(query.queryKey, []);
  }
  for (const query of queries) {
    if (query.getObserversCount() === 0) {
      query.reset();
      cache.remove(query);
    }
  }
  // Reset mounted queries in place: removal detaches their observers from later updates.
  return queryClient.resetQueries({ predicate });
}
