import { realtimeDomain, type RealtimeEvent } from "@substrate/contracts/realtime";
import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { attentionTargets, changePolicy, reconcileLocalChanges } from "./domain-policy";
import { realtimeHealth } from "./health";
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

test("presence, records, record sidebars and meetings leave attention unchanged", async () => {
  const refreshed: string[] = [];
  for (const domain of realtimeDomain.options)
    if (await refreshesAttention(change(domain, "org"))) refreshed.push(domain);
  const quiet = ["presence-preferences", "records", "record-sidebar", "inbox-zero", "meetings"];
  expect(refreshed.toSorted()).toEqual(
    realtimeDomain.options.filter((domain) => !quiet.includes(domain)).toSorted(),
  );
});

test("sidebar changes refresh only the viewer’s layout in the current workspace", async () => {
  const client = new QueryClient();
  const own = queryKeys.recordSidebar("org", "user", "table");
  const others = [
    queryKeys.recordSidebar("other", "user", "table"),
    queryKeys.recordSidebar("org", "another", "table"),
    queryKeys.sidebarSections("org"),
  ];
  for (const key of [own, ...others]) client.setQueryData(key, {});
  const cache = testRealtimeCache(client, { batchMs: 5 });
  try {
    await cache.receive(change("record-sidebar", "org"));
    await advanceTimersAsync(25);
    expect(client.getQueryState(own)?.isInvalidated).toBe(true);
    for (const key of others) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
  } finally {
    cache.dispose();
    client.clear();
  }
});

test("task record hints alone do not refresh attention", async () => {
  const record = change("records", "org", {
    entityType: "task",
    entityId: "record",
    aspects: ["detail"],
  });
  expect(await refreshesAttention(record)).toBe(false);
});

test("agent activity and reactions do not refresh attention", async () => {
  expect(await refreshesAttention(change("agent-work", "org", { scope: "activity" }))).toBe(false);
  expect(await refreshesAttention(change("agent-work", "org", { scope: "host" }))).toBe(false);
  expect(await refreshesAttention(change("agent-work", "org", { scope: "host-attention" }))).toBe(
    true,
  );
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

test.each([
  "messages",
  "read",
  "reactions",
  "members",
  "settles",
  "sidebar",
  "agent-presence",
  "removed",
] as const)("messaging %s hints do not independently refresh attention", async (scope) => {
  expect(await refreshesAttention(change("messaging", "org", { scope }))).toBe(false);
});

test("call changes mark cached call data stale but refetch only participants", () => {
  const event = change("meetings", "org", { conversationId: "conversation", scope: "call" });
  const policy = changePolicy(event);
  const queryKey = queryKeys.meeting("org", "conversation");
  expect(policy.targets(event, "user")).toEqual([
    { queryKey, refetchType: "none" },
    { queryKey, inCall: true },
  ]);
  expect(policy.targets({ ...event, scope: undefined }, "user")).toEqual([
    { queryKey },
    { queryKey: queryKeys.conversationCalls("org") },
  ]);
  expect(policy.targets({ ...event, conversationId: undefined }, "user")).toEqual([
    { queryKey: queryKeys.meetingRings("org") },
  ]);
  expect(policy.targets({ ...event, organizationId: null }, "user")).toEqual([]);
});

test.each(["org", "other", undefined])(
  "attention from %s refreshes workspace Focus only when the work belongs here",
  (workOrganizationId) => {
    const event = change("attention", "org", { workOrganizationId });
    const policy = changePolicy(event);
    expect(policy.targets(event, "user")).toEqual([
      workOrganizationId === "org"
        ? { queryKey: queryKeys.attention("user") }
        : { queryKey: queryKeys.attention("user"), exact: true },
    ]);
  },
);

test("workspace attention targets isolate Focus to that workspace", async () => {
  expect(attentionTargets("user", "org")).toEqual([
    { queryKey: queryKeys.attention("user"), exact: true },
    { queryKey: queryKeys.attentionFocus("user", "org"), exact: true },
  ]);
  expect(attentionTargets("user", null)).toEqual([{ queryKey: queryKeys.attention("user") }]);

  const client = new QueryClient();
  const count = queryKeys.attention("user");
  const here = queryKeys.attentionFocus("user", "org");
  const elsewhere = queryKeys.attentionFocus("user", "other");
  for (const key of [count, here, elsewhere]) client.setQueryData(key, {});
  const cache = testRealtimeCache(client, { batchMs: 5 });
  try {
    await cache.receive(change("notifications", "org"));
    await advanceTimersAsync(25);
    expect(client.getQueryState(count)?.isInvalidated).toBe(true);
    expect(client.getQueryState(here)?.isInvalidated).toBe(true);
    expect(client.getQueryState(elsewhere)?.isInvalidated).toBe(false);
  } finally {
    cache.dispose();
    client.clear();
  }
});

test("reconcileLocalChanges skips while live, scopes attention to the viewer and includes extra targets", async () => {
  const client = new QueryClient();
  const connection = realtimeHealth.open("org");
  const notifications = queryKeys.notifications("org");
  const attention = queryKeys.attention("user");
  const focus = queryKeys.attentionFocus("user", "org");
  const otherFocus = queryKeys.attentionFocus("user", "other");
  const extra = queryKeys.sidebarSections("org");
  const reset = () => {
    client.setQueryData(queryKeys.session, { user: { id: "user" } });
    for (const key of [notifications, attention, focus, otherFocus, extra])
      client.setQueryData(key, {});
  };
  try {
    // Live realtime defers local reconciliation to incoming hints.
    connection.update({ socket: "connected", health: "fresh" });
    reset();
    await reconcileLocalChanges(client, "org", [{ domain: "notifications", scope: "read" }], {
      extraTargets: [{ queryKey: extra }],
    });
    for (const key of [notifications, attention, focus, otherFocus, extra])
      expect(client.getQueryState(key)?.isInvalidated).toBe(false);

    // Explicit `live: false` with `userId: undefined` reconciles workspace queries without attention.
    await reconcileLocalChanges(client, "org", [{ domain: "notifications", scope: "read" }], {
      live: false,
      userId: undefined,
      extraTargets: [{ queryKey: extra }],
    });
    expect(client.getQueryState(notifications)?.isInvalidated).toBe(true);
    expect(client.getQueryState(extra)?.isInvalidated).toBe(true);
    expect(client.getQueryState(attention)?.isInvalidated).toBe(false);
    expect(client.getQueryState(focus)?.isInvalidated).toBe(false);

    // When not live, reads the cached viewer ID and isolates Focus to the workspace.
    connection.close();
    reset();
    await reconcileLocalChanges(client, "org", [{ domain: "notifications", scope: "read" }]);
    expect(client.getQueryState(notifications)?.isInvalidated).toBe(true);
    expect(client.getQueryState(attention)?.isInvalidated).toBe(true);
    expect(client.getQueryState(focus)?.isInvalidated).toBe(true);
    expect(client.getQueryState(otherFocus)?.isInvalidated).toBe(false);
    expect(client.getQueryState(extra)?.isInvalidated).toBe(false);
  } finally {
    connection.close();
    client.clear();
  }
});
