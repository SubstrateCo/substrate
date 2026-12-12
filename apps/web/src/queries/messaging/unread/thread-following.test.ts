import { MutationObserver, QueryClient, QueryObserver } from "@tanstack/react-query";

import { unreadCountsOptions } from "./read-state";
import { followThreadOptions, threadFollowingOptions } from "./thread-following";
import { expect, test, vi } from "bun:test";

test("following a thread reconciles unread counts without reloading another open thread", async () => {
  const client = new QueryClient();
  const other = vi.fn(async () => ({ following: false, explicit: false }));
  const stop = new QueryObserver(client, {
    ...threadFollowingOptions("org", "chat", "other"),
    initialData: { following: false, explicit: false },
    staleTime: Infinity,
    queryFn: other,
  }).subscribe(() => {});
  const unread = unreadCountsOptions("org").queryKey;
  client.setQueryData(unread, []);
  try {
    const mutation = new MutationObserver(client, {
      ...followThreadOptions(client, "org", "chat", "root"),
      mutationFn: async (following: boolean) => ({ following, explicit: true }),
    });
    await mutation.mutate(true);
    expect(
      client.getQueryData(threadFollowingOptions("org", "chat", "root").queryKey)?.following,
    ).toBe(true);
    expect(client.getQueryState(unread)?.isInvalidated).toBe(true);
    expect(other).not.toHaveBeenCalled();
  } finally {
    stop();
    client.clear();
  }
});
