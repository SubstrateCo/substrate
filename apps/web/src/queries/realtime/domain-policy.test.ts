import { realtimeDomain, type RealtimeEvent } from "@substrate/contracts/realtime";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { testRealtimeCache } from "./test-support";
import { afterEach, beforeEach, expect, vi, test } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

type Change = Extract<RealtimeEvent, { type: "change" }>;

function change(
  domain: Change["domain"],
  organizationId: string | null,
  detail: Partial<Change> = {},
) {
  return {
    version: 1,
    type: "change",
    id: crypto.randomUUID(),
    organizationId,
    domain,
    ...detail,
  } as const;
}

async function refreshesAttention(event: Change) {
  const client = new QueryClient();
  const key = queryKeys.attention("user");
  client.setQueryData(key, { count: 1 });
  const cache = testRealtimeCache(client, { batchMs: 5 });
  try {
    await cache.receive(event);
    await advanceTimersAsync(25);
    return client.getQueryState(key)?.isInvalidated;
  } finally {
    cache.dispose();
    client.clear();
  }
}

test("every workspace change refreshes attention except presence, records and meetings", async () => {
  const refreshed: string[] = [];
  for (const domain of realtimeDomain.options)
    if (await refreshesAttention(change(domain, "org"))) refreshed.push(domain);
  const quiet = ["presence-preferences", "presence-calls", "records", "meetings"];
  expect(refreshed.toSorted()).toEqual(
    realtimeDomain.options.filter((domain) => !quiet.includes(domain)).toSorted(),
  );
});

test("only deal record changes refresh attention, since a deal can become overdue", async () => {
  const record = (entityType: "deal" | "task") =>
    change("records", "org", { entityType, entityId: "record", aspects: ["detail"] });
  expect(await refreshesAttention(record("deal"))).toBe(true);
  expect(await refreshesAttention(record("task"))).toBe(false);
});

test("agent activity and reactions do not refresh attention", async () => {
  expect(await refreshesAttention(change("agent-work", "org", { scope: "activity" }))).toBe(false);
  // A host's own claim, start, state change or reply never changes what needs the owner.
  expect(await refreshesAttention(change("agent-work", "org", { scope: "host" }))).toBe(false);
  expect(await refreshesAttention(change("agent-work", "org", { scope: "host-attention" }))).toBe(
    true,
  );
  // Attention counts every workspace, so another workspace's agent work still refreshes it.
  expect(
    await refreshesAttention(change("agent-work", "org", { workOrganizationId: "other" })),
  ).toBe(true);
  expect(
    await refreshesAttention(
      change("messaging", "org", { conversationId: "conversation", scope: "reactions" }),
    ),
  ).toBe(false);
});

test("a workspace membership change refreshes only the conversation lists", async () => {
  const client = new QueryClient();
  const lists = [queryKeys.conversationList("org"), queryKeys.managedConversations("org")];
  const others = [
    queryKeys.messageUnread("org"),
    queryKeys.messages("org", "conversation"),
    queryKeys.conversationLinks("org", "conversation"),
    queryKeys.related("org"),
    queryKeys.messagePages("org"),
    queryKeys.messageTargets("org"),
    queryKeys.attention("user"),
  ];
  for (const key of [...lists, ...others]) client.setQueryData(key, {});
  const cache = testRealtimeCache(client, { batchMs: 5 });
  try {
    await cache.receive(change("messaging", "org", { scope: "members" }));
    await advanceTimersAsync(25);
    expect(lists.filter((key) => !client.getQueryState(key)?.isInvalidated)).toEqual([]);
    expect(others.filter((key) => client.getQueryState(key)?.isInvalidated)).toEqual([]);
  } finally {
    cache.dispose();
    client.clear();
  }
});

test("only session, profile, organization and access changes revalidate the route", async () => {
  const routed = new Set<string>();
  for (const domain of realtimeDomain.options) {
    const client = new QueryClient();
    const cache = testRealtimeCache(client, {
      organizationId: null,
      batchMs: 5,
      revalidate: async () => {
        routed.add(domain);
      },
    });
    try {
      await cache.receive(change(domain, null));
      await advanceTimersAsync(25);
    } finally {
      cache.dispose();
      client.clear();
    }
  }
  expect([...routed].toSorted()).toEqual(["access", "organization", "profile", "session"]);
});
