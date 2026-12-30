import type { Query, QueryKey, QueryKeyWithDataTag } from "@tanstack/react-query";

import type { LookupDependency } from "./tables/dependencies";

/** What a cached query displays, so a change can find the queries that show it. */
export interface CachedShows {
  lookups?: readonly LookupDependency[];
  /** Linked records and their locations. */
  links?: readonly string[];
  /** Message excerpts, by conversation and thread root. */
  threads?: readonly { conversationId: string; rootId: string }[];
  /** The record each listed conversation discusses. */
  subjects?: readonly { entityId: string; location: string | null }[];
  /** Messages whose content or reactions the data shows. */
  messages?: readonly string[];
}

type QueryOptionsFactory = (...args: never[]) => { queryKey: QueryKey };

/** The data type a query options factory caches, from its tagged query key. */
type CachedDataOf<TOptions extends QueryOptionsFactory> =
  ReturnType<TOptions> extends QueryKeyWithDataTag<QueryKey, infer TData, unknown>
    ? TData
    : never;

export interface CachedQuery<TData> {
  /** Whether a cached key belongs to this query, in any organization. */
  owns: (queryKey: QueryKey) => boolean;
  /** The query's data, or undefined when it is not loaded or the key is not this query's. */
  read: (query: Query) => TData | undefined;
  /** What loaded data shows. */
  shows: (query: Query) => CachedShows;
}

/**
 * Declares, beside a query's options, which cached keys it owns and what its data shows. The data
 * type comes from the options factory, so a change to the cached shape breaks `shows`.
 */
export function cachedQuery<TOptions extends QueryOptionsFactory>({
  owns,
  shows = () => ({}),
}: {
  owns: (queryKey: QueryKey) => boolean;
  shows?: (data: CachedDataOf<TOptions>) => CachedShows;
}): CachedQuery<CachedDataOf<TOptions>> {
  const read = (query: Query) => {
    if (!owns(query.queryKey)) return undefined;
    // SAFETY: `owns` accepts only keys the options factory builds, whose query function returns this type.
    return query.state.data as CachedDataOf<TOptions> | undefined;
  };
  return {
    owns,
    read,
    shows: (query) => {
      const data = read(query);
      return data === undefined ? {} : shows(data);
    },
  };
}

/** Whether `queryKey` starts with `prefix` built for any organization. */
export function startsInAnyOrganization(queryKey: QueryKey, prefix: QueryKey) {
  return (
    queryKey.length >= prefix.length &&
    prefix.every((part, index) => index === 1 || part === queryKey[index])
  );
}
