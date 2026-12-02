import { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { invalidateDirectMessage, invalidateSentMessage } from "./mutations";
import { expect, test } from "bun:test";

test("sending a thread reply refreshes related messages without reading record pages as messages", async () => {
  const client = new QueryClient();
  const relatedMessages = queryKeys.related("org", "task");
  const recordPages = [...queryKeys.related("org", "other"), "links"];
  const unrelated = queryKeys.related("org", "unrelated");
  const otherOrganization = queryKeys.related("other", "task");
  client.setQueryData(relatedMessages, [
    { conversationId: "channel", threadId: "root", messageId: "reply" },
  ]);
  client.setQueryData(recordPages, {
    pages: [{ items: [], nextCursor: null }],
    pageParams: [undefined],
  });
  client.setQueryData(unrelated, [
    { conversationId: "channel", threadId: "another-root", messageId: "another-reply" },
  ]);
  client.setQueryData(otherOrganization, [
    { conversationId: "channel", threadId: "root", messageId: "reply" },
  ]);
  try {
    await invalidateSentMessage(client, "org", "channel", "Hello", "root");
    expect(client.getQueryState(relatedMessages)?.isInvalidated).toBe(true);
    for (const key of [recordPages, unrelated, otherOrganization])
      expect(client.getQueryState(key)?.isInvalidated).toBe(false);
  } finally {
    client.clear();
  }
});

test("starting a DM refreshes conversations and cached profile DM targets only in its organization", async () => {
  const client = new QueryClient();
  const conversations = queryKeys.conversations("org");
  const profile = queryKeys.messagingProfile("org", "channel", "person");
  const untouched = [
    queryKeys.conversations("other"),
    queryKeys.messagingProfile("other", "channel", "person"),
    queryKeys.messages("org", "channel"),
    queryKeys.notifications("org"),
  ];
  client.setQueryData(conversations, []);
  client.setQueryData(profile, { directConversationId: null });
  for (const key of untouched) client.setQueryData(key, []);
  try {
    await invalidateDirectMessage(client, "org");
    expect(client.getQueryState(conversations)?.isInvalidated).toBe(true);
    expect(client.getQueryState(profile)?.isInvalidated).toBe(true);
    for (const key of untouched) expect(client.getQueryState(key)?.isInvalidated).toBe(false);
  } finally {
    client.clear();
  }
});
