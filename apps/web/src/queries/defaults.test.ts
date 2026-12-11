import { ApiError, NetworkError } from "@substrate/contracts/http-result";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { environmentManager, QueryClient, QueryObserver } from "@tanstack/react-query";

import { AppQueryClient, queryDefaults } from "./defaults";
import { queryKeys } from "./keys";
import { realtimeHealth } from "./realtime/health";
import { AuthError } from "@/api/auth/error";
import { describe, expect, test, vi } from "bun:test";

async function readsUntilFailure(error: Error) {
  const client = new QueryClient({
    defaultOptions: { queries: { ...queryDefaults, retryDelay: 0 } },
  });
  let reads = 0;
  const read = async () => {
    reads++;
    throw error;
  };
  const failure = await client
    .query({ queryKey: ["read"], queryFn: read })
    .catch((caught: Error) => caught);
  client.clear();
  return { reads, failure };
}

test("a denied, missing or invalid read is sent once", async () => {
  for (const status of [400, 403, 404, 409, 429, 503]) {
    const error = new ApiError("NOT_FOUND", "Not found.", status);
    expect(await readsUntilFailure(error)).toEqual({ reads: 1, failure: error });
  }
  const denied = new AuthError({ code: "FORBIDDEN", status: 403 });
  expect(await readsUntilFailure(denied)).toEqual({ reads: 1, failure: denied });
});

test("a network, server or timeout failure is read once more", async () => {
  for (const error of [
    new NetworkError(new TypeError("fetch failed")),
    new ApiError("INTERNAL_ERROR", "Failed.", 500),
    new ApiError("INTERNAL_ERROR", "Timed out.", 408),
  ])
    expect(await readsUntilFailure(error)).toEqual({ reads: 2, failure: error });
});

describe("cache time of unobserved views", () => {
  test("explicit retention overrides the app's bounded-view cache policy", () => {
    const client = new AppQueryClient();
    try {
      for (const gcTime of [0, 120_000]) {
        const options = client.defaultQueryOptions({
          queryKey: queryKeys.projects("org"),
          gcTime,
        });
        expect(options.gcTime).toBe(gcTime);
      }
    } finally {
      client.clear();
    }
  });

  async function leftFor(queryKey: readonly unknown[], minutes: number) {
    vi.useFakeTimers();
    // A browser: on a server TanStack keeps unobserved queries forever.
    const wasServer = environmentManager.isServer();
    environmentManager.setIsServer(() => false);
    const tracked = realtimeHealth.open("org");
    tracked.update({ socket: "connected", health: "fresh" });
    const client = new AppQueryClient({ defaultOptions: { queries: queryDefaults } });
    let reads = 0;
    const read = async () => {
      reads++;
      return ["row"];
    };
    try {
      const view = () => new QueryObserver(client, { queryKey, queryFn: read });
      const stop = view().subscribe(() => {});
      await advanceTimersAsync(10, 10);
      stop();
      await advanceTimersAsync(minutes * 60_000, 60_000);
      const cached = client.getQueryCache().find({ queryKey, exact: true }) !== undefined;
      const again = view().subscribe(() => {});
      await advanceTimersAsync(10, 10);
      again();
      return { cached, reads };
    } finally {
      client.clear();
      tracked.close();
      environmentManager.setIsServer(() => wasServer);
      vi.useRealTimers();
    }
  }

  test("a list that hints keep current is shown again after 20 minutes without a read", async () => {
    expect(await leftFor(queryKeys.projects("org"), 20)).toEqual({ cached: true, reads: 1 });
  });

  test("message history pages still leave memory after 5 minutes", async () => {
    expect(await leftFor(queryKeys.messages("org", "conversation"), 6)).toEqual({
      cached: false,
      reads: 2,
    });
  });
});
