import { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { expectInvalidates } from "../test-support";
import {
  invalidateAddedMembers,
  invalidateConversationLists,
  invalidateDirectMessage,
  invalidateSentMessage,
} from "./mutations";
import { expect, test } from "bun:test";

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

test("creating, joining or transferring a conversation refreshes conversation lists only", () =>
  expectInvalidates(
    (client) => invalidateConversationLists(client, "org"),
    [queryKeys.conversationList("org"), queryKeys.managedConversations("org")],
    [
      queryKeys.messages("org", "conversation"),
      [...queryKeys.search("org"), "term"],
      queryKeys.conversations("other"),
    ],
  ));

test("a send refreshes its bounded preview and marks search stale without invalidating patched history", () =>
  expectInvalidates(
    (client) => invalidateSentMessage(client, "org", "conversation", "Hello"),
    [
      queryKeys.discussionPreview("org", "conversation"),
      [...queryKeys.search("org"), "term"],
      [...queryKeys.searchPages("org"), "term"],
    ],
    [
      queryKeys.discussionPreview("org", "other"),
      queryKeys.discussionPreview("other", "conversation"),
      queryKeys.messages("org", "conversation"),
      queryKeys.messages("org", "conversation", "thread"),
      queryKeys.messageUnread("org"),
      [...queryKeys.search("other"), "term"],
    ],
  ));

test("added members and agents refresh conversations, that history and people search in their organization", () =>
  expectInvalidates(
    (client) => invalidateAddedMembers(client, "org", "conversation"),
    [
      queryKeys.conversations("org"),
      queryKeys.messages("org", "conversation", "root"),
      [...queryKeys.search("org"), { kinds: ["person", "agent"], query: "" }],
    ],
    [
      queryKeys.messages("org", "other"),
      [...queryKeys.searchPages("org"), "term"],
      queryKeys.conversations("other"),
      [...queryKeys.search("other"), "term"],
    ],
  ));
