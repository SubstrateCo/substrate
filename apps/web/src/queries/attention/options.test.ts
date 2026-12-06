import type { AttentionSummary } from "@substrate/contracts/attention";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { environmentManager, QueryClient, QueryObserver } from "@tanstack/react-query";

import { attentionOptions } from "./options";
import { describe, expect, setSystemTime, test, vi } from "bun:test";

const one: AttentionSummary = {
  count: 1,
  organizations: [{ organizationId: "org", count: 1 }],
  timeZone: null,
};
const two: AttentionSummary = {
  count: 1,
  organizations: [
    { organizationId: "org", count: 1 },
    { organizationId: "other", count: 0 },
  ],
  timeZone: null,
};

async function readsIn(minutes: number, summary: AttentionSummary, live: boolean, hour = 12) {
  vi.useFakeTimers();
  setSystemTime(new Date(2026, 0, 5, hour, 58));
  const wasServer = environmentManager.isServer();
  environmentManager.setIsServer(() => false);
  const client = new QueryClient();
  const options = attentionOptions("user", "org", live);
  client.setQueryData(options.queryKey, summary);
  let reads = 0;
  const observer = new QueryObserver(client, {
    ...options,
    staleTime: Infinity,
    queryFn: async () => {
      reads++;
      return summary;
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    await advanceTimersAsync(minutes * 60_000, 1_000);
    return reads;
  } finally {
    unsubscribe();
    client.clear();
    environmentManager.setIsServer(() => wasServer);
    vi.useRealTimers();
    setSystemTime();
  }
}

describe("attention polling", () => {
  test("stops while realtime is live for the user's only workspace", async () => {
    expect(await readsIn(5, one, true)).toBe(0);
  });

  test("reads once when the next day starts, which can make work due", async () => {
    expect(await readsIn(5, one, true, 23)).toBe(1);
  });

  test("with several workspaces, hints refresh it and a backstop reads every 10 minutes", async () => {
    expect(await readsIn(30, two, true)).toBe(3);
  });

  test("with several workspaces, reads every minute while realtime is not live", async () => {
    expect(await readsIn(5, two, false)).toBe(5);
  });

  test("continues while realtime is not live", async () => {
    expect(await readsIn(5, one, false)).toBe(5);
  });
});
