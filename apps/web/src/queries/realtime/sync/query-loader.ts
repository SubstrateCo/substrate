import type {
  DefaultError,
  Query,
  QueryClient,
  QueryExecuteOptions,
  QueryKey,
} from "@tanstack/react-query";

const reads = new WeakMap<Query, { state: Query["state"]; startedAt: number }>();

export function queryLoaderReadStart(query: Query) {
  const read = reads.get(query);
  return read?.state === query.state ? read.startedAt : undefined;
}

/** Proves only a new, clean loader read, including before the realtime cache subscribes. */
export async function loadQueryBeforeRealtime<
  TQueryFnData,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
  TPageParam = never,
>(
  client: QueryClient,
  options: QueryExecuteOptions<TQueryFnData, TError, TData, TQueryData, TQueryKey, TPageParam>,
  now = () => performance.now(),
): Promise<TData> {
  const { queryHash } = client.defaultQueryOptions(options);
  const cache = client.getQueryCache();
  let query = cache.get(queryHash);
  let uncertain = !!query && query.state.fetchStatus !== "idle";
  let startedAt: number | undefined;
  let dataUpdates = 0;
  let fetch: Promise<unknown> | undefined;
  let committed: Query["state"] | undefined;
  const unsubscribe = cache.subscribe((event) => {
    if (event.query.queryHash !== queryHash) return;
    if (event.type === "added" && !query) query = event.query;
    if (event.query !== query) return;
    if (event.type === "removed") uncertain = true;
    if (event.type !== "updated" || uncertain) return;
    const { action } = event;
    if (action.type === "fetch" && startedAt === undefined) {
      startedAt = now();
      dataUpdates = query.state.dataUpdateCount;
    } else if (action.type === "success" && !action.manual) {
      // A silent replacement may not emit another fetch event.
      const ownFetch = startedAt !== undefined && fetch !== undefined && query.promise === fetch;
      const settled =
        query.state.status === "success" &&
        query.state.fetchStatus === "idle" &&
        !query.state.isInvalidated;
      const singleCommit = query.state.dataUpdateCount === dataUpdates + 1;
      if (ownFetch && settled && singleCommit) committed = query.state;
      else uncertain = true;
    } else uncertain = true;
  });
  try {
    const operation = client.query(options);
    fetch = query?.promise;
    const result = await operation;
    if (uncertain || startedAt === undefined || !committed) return result;
    if (query && query.state === committed && cache.get(queryHash) === query)
      reads.set(query, { state: committed, startedAt });
    return result;
  } finally {
    unsubscribe();
  }
}
