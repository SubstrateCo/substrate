import type { RealtimeEvent } from "@substrate/contracts/realtime";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { MutationObserver, QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { sendMessageMutationOptions } from "../messaging/messages/messages";
import { testRealtimeCache } from "./test-support";
import { afterEach, beforeEach, expect, vi, test } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function messageChange(messageId: string, scope?: "messages") {
  const change: RealtimeEvent = {
    version: 1,
    type: "change",
    id: crypto.randomUUID(),
    organizationId: "org",
    domain: "messaging",
    conversationId: "conversation",
    messageId,
    threadId: null,
  };
  if (scope) change.scope = scope;
  return change;
}

function mountedReads(client: QueryClient) {
  const keys = {
    links: queryKeys.conversationLinks("org", "conversation"),
    replyTargets: [...queryKeys.messageTargets("org", "conversation"), "sent"],
    unread: queryKeys.messageUnread("org"),
  };
  const reads = { links: 0, replyTargets: 0, unread: 0 };
  // The reply target shows the sent message, so an edit of it refreshes the target.
  const data = { root: { id: "sent" }, message: { id: "sent" } };
  const read = async (name: keyof typeof keys) => {
    reads[name]++;
    return data;
  };
  const names = ["links", "replyTargets", "unread"] as const;
  const stops = names.map((name) =>
    new QueryObserver(client, {
      queryKey: keys[name],
      initialData: data,
      staleTime: Infinity,
      queryFn: () => read(name),
    }).subscribe(() => {}),
  );
  return { reads, stop: () => stops.forEach((stop) => stop()) };
}

test("the echo of a message this client sent does not read its links and reply targets again", async () => {
  const client = new QueryClient();
  const view = mountedReads(client);
  const cache = testRealtimeCache(client, { batchMs: 5 });
  try {
    await new MutationObserver(client, {
      ...sendMessageMutationOptions(client, "org", "conversation"),
      mutationFn: async (_input: { body: string }) => ({ id: "sent" }),
    }).mutate({ body: "Hello" });
    await advanceTimersAsync(0);
    expect(view.reads).toEqual({ links: 1, replyTargets: 1, unread: 0 });
    await cache.receive(messageChange("sent", "messages"));
    await advanceTimersAsync(25);
    expect(view.reads).toEqual({ links: 1, replyTargets: 1, unread: 1 });
    // A message from another device or person, and an edit of the sent one, still refresh.
    await cache.receive(messageChange("elsewhere", "messages"));
    await advanceTimersAsync(25);
    expect(view.reads).toEqual({ links: 2, replyTargets: 2, unread: 2 });
    await cache.receive(messageChange("sent"));
    await advanceTimersAsync(25);
    expect(view.reads).toEqual({ links: 3, replyTargets: 3, unread: 3 });
  } finally {
    cache.dispose();
    view.stop();
    client.clear();
  }
});
