import { AuthError } from "@substrate/contracts/auth/error";
import { ApiError, NetworkError } from "@substrate/contracts/http-result";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import {
  environmentManager,
  MutationObserver,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query";

import { AppQueryClient, queryDefaults } from "./defaults";
import { queryKeys } from "./keys";
import { realtimeHealth } from "./realtime/health";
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

test("discard superseded upload payloads within five seconds but keep active results and message echoes", async () => {
  vi.useFakeTimers();
  const wasServer = environmentManager.isServer();
  environmentManager.setIsServer(() => false);
  const client = new AppQueryClient();
  const upload = new MutationObserver(client, {
    mutationFn: async (file: File) => file.name,
  });
  const stop = upload.subscribe(() => {});
  try {
    const send = new MutationObserver(client, {
      mutationKey: [...queryKeys.messages("org", "conversation"), "send"],
      mutationFn: async () => ({ id: "message" }),
    });
    await send.mutate();
    send.reset();
    for (let i = 0; i < 10; i++) await upload.mutate(new File(["picture"], `${i}.png`));
    await advanceTimersAsync(5_000, 1_000);
    const cached = client.getMutationCache().getAll();
    expect(cached.filter((item) => item.state.variables instanceof File)).toHaveLength(1);
    expect(upload.getCurrentResult().data).toBe("9.png");
    expect(
      client.getMutationCache().find({ mutationKey: send.options.mutationKey })?.state.data,
    ).toEqual({ id: "message" });
  } finally {
    stop();
    client.clear();
    environmentManager.setIsServer(() => wasServer);
    vi.useRealTimers();
  }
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
