import { QueryClient, type QueryClientConfig, type QueryKey } from "@tanstack/react-query";

import { afterEach, expect } from "bun:test";

const activeClients = new Set<QueryClient>();

export function countRead(reads: number[], index: number) {
  const count = reads[index];
  if (count === undefined) throw new Error(`Missing read counter for query ${index}`);
  reads[index] = count + 1;
}

afterEach(() => {
  for (const client of activeClients) client.clear();
  activeClients.clear();
});

/** A `QueryClient` with retries disabled that clears automatically after each test. */
export function testQueryClient(config?: QueryClientConfig) {
  const client = new QueryClient({
    ...config,
    defaultOptions: {
      ...config?.defaultOptions,
      queries: { retry: false, ...config?.defaultOptions?.queries },
    },
  });
  activeClients.add(client);
  return client;
}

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
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  for (const key of [...affected, ...untouched]) client.setQueryData(key, {});
  try {
    await invalidate(client);
    expect(affected.filter((key) => !client.getQueryState(key)?.isInvalidated)).toEqual([]);
    expect(untouched.filter((key) => client.getQueryState(key)?.isInvalidated)).toEqual([]);
  } finally {
    client.clear();
  }
}
