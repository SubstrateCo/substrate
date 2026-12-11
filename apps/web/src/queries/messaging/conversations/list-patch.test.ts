import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { conversationsQueryOptions } from "../options";
import { patchListedConversation } from "./list-patch";
import type { Conversation } from "@/lib/messaging/conversations";
import { expect, test } from "bun:test";

// SAFETY: list patches read only IDs, creation dates, archive state and subject presence.
const row = (id: string, name = id) =>
  ({
    id,
    name,
    createdAt: "2026-01-01",
    archived: false,
    subject: null,
  }) as Conversation;

test("an older selected conversation response cannot replace a newer patch", async () => {
  const client = new QueryClient();
  const options = conversationsQueryOptions("org");
  const observer = new QueryObserver(client, {
    ...options,
    initialData: [row("conversation")],
    staleTime: Infinity,
  });
  const stop = observer.subscribe(() => {});
  const older = Promise.withResolvers<Conversation[]>();
  try {
    const pending = patchListedConversation(
      client,
      { organizationId: "org", conversationId: "conversation" },
      { load: async () => older.promise },
    );
    expect(
      await patchListedConversation(
        client,
        { organizationId: "org", conversationId: "conversation" },
        { load: async () => [row("conversation", "Newest name")] },
      ),
    ).toBe(true);
    older.resolve([row("conversation", "Old name")]);
    expect(await pending).toBe(true);
    expect(observer.getCurrentResult().data).toEqual([row("conversation", "Newest name")]);
  } finally {
    older.resolve([]);
    stop();
    client.clear();
  }
});

test("a selected discussion cannot join the Messages list or remain in it after a patch", async () => {
  const client = new QueryClient();
  const options = conversationsQueryOptions("org");
  const channel = row("channel");
  // SAFETY: the list patch checks only whether the selected conversation has a subject.
  const discussion = {
    ...row("discussion"),
    subject: { entityId: "task" },
  } as Conversation;
  const observer = new QueryObserver(client, {
    ...options,
    initialData: [channel],
    staleTime: Infinity,
  });
  const stop = observer.subscribe(() => {});
  try {
    for (const listed of [false, true]) {
      if (listed) client.setQueryData(options.queryKey, [channel, row("discussion")]);
      expect(
        await patchListedConversation(
          client,
          { organizationId: "org", conversationId: "discussion" },
          { load: async () => [discussion] },
        ),
      ).toBe(true);
      expect(observer.getCurrentResult().data).toEqual([channel]);
    }
  } finally {
    stop();
    client.clear();
  }
});
