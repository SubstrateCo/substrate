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
export function recheckPrivate(queryClient: QueryClient, predicate: QueryPredicate) {
  for (const query of queryClient.getQueryCache().findAll({ predicate })) {
    if (query.getObserversCount() === 0)
      queryClient.removeQueries({ queryKey: query.queryKey, exact: true });
    // A disabled query is not read again, so nothing would check its value.
    else if (query.isDisabled()) query.reset();
  }
  const along = (query: Query) => writtenAlongRead(queryClient, query, predicate);
  // Cancels reads in flight: they may have started before the access change.
  return Promise.all([
    queryClient.invalidateQueries({ predicate: (query) => predicate(query) && !along(query) }),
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
  const queries = queryClient.getQueryCache().findAll({ predicate });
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
      queryClient.removeQueries({ queryKey: query.queryKey, exact: true });
    }
  }
  // Reset mounted queries in place: removal detaches their observers from later updates.
  return queryClient.resetQueries({ predicate });
}
