import { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { queryAt } from "../test-support";
import {
  conversationListCache,
  conversationsQueryOptions,
  loadConversation,
  messageHistoryCache,
  messagesQueryOptions,
} from "./options";
import { expect, test } from "bun:test";

test("conversation lists show what their discussions are about; other conversation queries are not lists", () => {
  const client = new QueryClient();
  const rows = [
    { id: "channel", subject: null },
    { id: "discussion", subject: { entityId: "task", location: "project", title: "Task" } },
  ];
  for (const key of [
    queryKeys.conversationList("org"),
    queryKeys.conversationList("other", "discussion"),
  ]) {
    expect(conversationListCache.shows(queryAt(client, key, rows))).toEqual({
      subjects: [{ entityId: "task", location: "project" }],
    });
  }
  for (const key of [
    queryKeys.managedConversations("org"),
    queryKeys.deleteImpact("org", "conversation"),
    queryKeys.conversationSharing("org", "conversation"),
  ])
    expect(conversationListCache.owns(key)).toBe(false);
  expect(
    conversationListCache.read(queryAt(client, queryKeys.conversationList("org", "new"))),
  ).toBe(undefined);
});

test("every history page shows its messages, and only history keys are histories", () => {
  const client = new QueryClient();
  for (const key of [
    messagesQueryOptions("org", "conversation").queryKey,
    queryKeys.messages("org", "conversation", "root"),
    [...queryKeys.messages("other", "conversation"), { before: "older" }],
  ])
    expect(messageHistoryCache.shows(queryAt(client, key, [{ id: "a" }, { id: "b" }]))).toEqual({
      messages: ["a", "b"],
    });
  expect(messageHistoryCache.owns(queryKeys.conversationReactions("org", "conversation"))).toBe(
    false,
  );
  expect(messageHistoryCache.shows(queryAt(client, queryKeys.messages("org", "unloaded")))).toEqual(
    {},
  );
});

test("one conversation in the loaded Messages list needs no read of its own", async () => {
  const client = new QueryClient();
  // SAFETY: the loader only finds conversations by ID.
  const row = (id: string) => ({ id }) as NonNullable<Awaited<ReturnType<typeof loadConversation>>>;
  client.setQueryData(conversationsQueryOptions("org").queryKey, [row("listed")]);
  expect(await loadConversation(client, "org", "listed")).toEqual(row("listed"));
  expect(
    client.getQueryCache().find({ queryKey: conversationsQueryOptions("org", "listed").queryKey }),
  ).toBeUndefined();
});
