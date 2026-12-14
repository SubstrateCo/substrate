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

for (const first of ["selected", "list"] as const)
  test(`a list read started during a selected conversation read requires fallback when ${first} finishes first`, async () => {
    const client = new QueryClient();
    const options = conversationsQueryOptions("org");
    const selected = Promise.withResolvers<Conversation[]>();
    const full = Promise.withResolvers<Conversation[]>();
    const initial = [row("conversation", "Initial name"), row("other")];
    const snapshot = [row("conversation", "List snapshot"), row("other")];
    const observer = new QueryObserver(client, {
      ...options,
      initialData: initial,
      staleTime: Infinity,
      queryFn: () => full.promise,
    });
    const stop = observer.subscribe(() => {});
    try {
      const pending = patchListedConversation(
        client,
        { organizationId: "org", conversationId: "conversation" },
        { load: () => selected.promise },
      );
      const reading = observer.refetch();
      expect(observer.getCurrentResult().fetchStatus).toBe("fetching");
      if (first === "list") {
        full.resolve(snapshot);
        await reading;
      }

      selected.resolve([row("conversation", "Selected name")]);
      expect(await pending).toBe(false);
      expect(client.getQueryData(options.queryKey)).toEqual(first === "list" ? snapshot : initial);

      full.resolve(snapshot);
      await reading;
      expect(client.getQueryData(options.queryKey)).toEqual(snapshot);
    } finally {
      selected.resolve([]);
      full.resolve([]);
      stop();
      client.clear();
    }
  });

test("a selected conversation response cannot patch a recreated list with the same key", async () => {
  const client = new QueryClient();
  const options = conversationsQueryOptions("org");
  const observer = new QueryObserver(client, {
    ...options,
    initialData: [row("conversation")],
    staleTime: Infinity,
  });
  const stop = observer.subscribe(() => {});
  const selected = Promise.withResolvers<Conversation[]>();
  try {
    const pending = patchListedConversation(
      client,
      { organizationId: "org", conversationId: "conversation" },
      { load: () => selected.promise },
    );
    client.removeQueries({ queryKey: options.queryKey, exact: true });
    const replacement = [row("conversation", "New session"), row("other")];
    client.setQueryData(options.queryKey, replacement);

    selected.resolve([row("conversation", "Old session")]);
    expect(await pending).toBe(false);
    expect(client.getQueryData(options.queryKey)).toEqual(replacement);
  } finally {
    selected.resolve([]);
    stop();
    client.clear();
  }
});

test("a selected conversation response makes no write after shouldApply becomes false", async () => {
  const client = new QueryClient();
  const options = conversationsQueryOptions("org");
  const initial = [row("conversation"), row("other")];
  const observer = new QueryObserver(client, {
    ...options,
    initialData: initial,
    staleTime: Infinity,
  });
  const stop = observer.subscribe(() => {});
  const selected = Promise.withResolvers<Conversation[]>();
  let allowed = true;
  try {
    const pending = patchListedConversation(
      client,
      { organizationId: "org", conversationId: "conversation" },
      { load: () => selected.promise, shouldApply: () => allowed },
    );
    allowed = false;
    selected.resolve([]);

    expect(await pending).toBe(false);
    expect(client.getQueryData(options.queryKey)).toEqual(initial);
  } finally {
    selected.resolve([]);
    stop();
    client.clear();
  }
});
