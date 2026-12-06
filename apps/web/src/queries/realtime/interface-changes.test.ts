import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { interfaceQueryOptions, interfacesQueryOptions } from "../interfaces/options";
import { testRealtimeCache } from "./test-support";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test("an interface hint rereads the list and that interface, not other definitions", async () => {
  const client = new QueryClient();
  const keys = [
    interfacesQueryOptions("org").queryKey,
    interfaceQueryOptions("org", "changed").queryKey,
    interfaceQueryOptions("org", "other").queryKey,
    interfaceQueryOptions("other-org", "changed").queryKey,
  ];
  const reads = keys.map(() => 0);
  const stops = keys.map((queryKey, i) => {
    const read = async () => ++reads[i]!;
    return new QueryObserver(client, {
      queryKey,
      initialData: 0,
      staleTime: Infinity,
      queryFn: () => read(),
    }).subscribe(() => {});
  });
  const cache = testRealtimeCache(client);
  try {
    await cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "interfaces",
      entityId: "changed",
    });
    await advanceTimersAsync(50);
    // Before, every interface of the workspace was read again: [1, 1, 1, 0].
    expect(reads).toEqual([1, 1, 0, 0]);
  } finally {
    cache.dispose();
    stops.forEach((stop) => stop());
    client.clear();
  }
});
