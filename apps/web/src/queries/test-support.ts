import { QueryClient, type QueryKey } from "@tanstack/react-query";

import { expect } from "bun:test";

/** The cached query at `queryKey`, holding `data`, or not loaded when `data` is omitted. */
export function queryAt<TData>(client: QueryClient, queryKey: QueryKey, data?: TData) {
  if (data !== undefined) client.setQueryData(queryKey, data);
  return client.getQueryCache().build(client, { queryKey });
}

/** Runs `invalidate` against a cache holding every key, then checks which keys went stale. */
export async function expectInvalidates<TResult>(
  invalidate: (client: QueryClient) => TResult,
  affected: readonly QueryKey[],
  untouched: readonly QueryKey[],
) {
  const client = new QueryClient();
  for (const key of [...affected, ...untouched]) client.setQueryData(key, {});
  try {
    await invalidate(client);
    expect(affected.filter((key) => !client.getQueryState(key)?.isInvalidated)).toEqual([]);
    expect(untouched.filter((key) => client.getQueryState(key)?.isInvalidated)).toEqual([]);
  } finally {
    client.clear();
  }
}
