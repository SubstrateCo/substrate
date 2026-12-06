import type { AppSettings } from "@substrate/contracts/apps";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { environmentManager, QueryClient, QueryObserver } from "@tanstack/react-query";

import { organizationAppsOptions } from "./apps";
import { describe, expect, test, vi } from "bun:test";

const settings: AppSettings = { organizationId: "organization", enabledApps: [] };

async function readsInThirtyMinutes(live: boolean) {
  vi.useFakeTimers();
  const wasServer = environmentManager.isServer();
  environmentManager.setIsServer(() => false);
  const client = new QueryClient();
  const options = organizationAppsOptions("organization", "user", live);
  client.setQueryData(options.queryKey, settings);
  let reads = 0;
  const observer = new QueryObserver(client, {
    ...options,
    staleTime: Infinity,
    queryFn: async () => {
      reads++;
      return settings;
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    await advanceTimersAsync(30 * 60_000, 1_000);
    return reads;
  } finally {
    unsubscribe();
    client.clear();
    environmentManager.setIsServer(() => wasServer);
    vi.useRealTimers();
  }
}

describe("organization apps", () => {
  test("do not poll while realtime hints keep them current", async () => {
    expect(await readsInThirtyMinutes(true)).toBe(0);
  });

  test("poll every 5 minutes while realtime is not live", async () => {
    expect(await readsInThirtyMinutes(false)).toBe(6);
  });
});
