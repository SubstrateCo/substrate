import { ApiError } from "@substrate/contracts/http-result";

import { focusManager, onlineManager, QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryDefaults } from "./defaults";
import { createRealtimeCache } from "./realtime/cache";
import type { getMessageTarget } from "@/features/messaging/api/context";
import type { listMessages } from "@/features/messaging/api/messages";
import { messagingKeys } from "@/features/messaging/keys";
import { expect, test } from "bun:test";

const scope = { userId: "user-1", organizationId: "org-1" };
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test("admission denials do not retry reads during the server cooldown", async () => {
  for (const status of [429, 503]) {
    const client = new QueryClient({ defaultOptions: queryDefaults });
    let reads = 0;
    const error = new ApiError(
      status === 429 ? "RATE_LIMITED" : "SERVICE_UNAVAILABLE",
      "Try again later.",
      status,
      { retryAfterSeconds: 20 },
    );
    try {
      expect(
        await client
          .query({
            queryKey: ["limited"],
            queryFn: async () => {
              reads++;
              throw error;
            },
          })
          .catch((cause) => cause),
      ).toBe(error);
      expect(reads).toBe(1);
    } finally {
      client.clear();
    }
  }
});

test("returning to the app reads each active query once, through the realtime ready recheck", async () => {
  const client = new QueryClient({
    defaultOptions: { ...queryDefaults, queries: { ...queryDefaults.queries, staleTime: 0 } },
  });
  client.mount();
  let reads = 0;
  const read = async () => ++reads;
  const stop = new QueryObserver(client, {
    queryKey: messagingKeys.unread(scope),
    initialData: 0,
    // The query was read before the app went to the background.
    refetchOnMount: false,
    queryFn: read,
  }).subscribe(() => {});
  const unused = async () => {
    throw new Error("A recheck reads no single message.");
  };
  const loadMessages: typeof listMessages = unused;
  const loadTarget: typeof getMessageTarget = unused;
  const cache = createRealtimeCache({ queryClient: client, ...scope, loadMessages, loadTarget });
  try {
    // The app went to the background and comes back with the network.
    focusManager.setFocused(false);
    onlineManager.setOnline(false);
    focusManager.setFocused(true);
    onlineManager.setOnline(true);
    await settle();
    // Realtime reconnects; its ready rechecks every account query.
    await cache.recheck();
    await settle();
    expect(reads).toBe(1);
  } finally {
    focusManager.setFocused(undefined);
    onlineManager.setOnline(true);
    cache.dispose();
    stop();
    client.unmount();
    client.clear();
  }
});
