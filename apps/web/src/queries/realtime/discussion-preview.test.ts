import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { MutationObserver, QueryClient, QueryObserver } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { canAppendNewMessages } from "../messaging/messages/new-messages";
import { invalidateSentMessage } from "../messaging/mutations";
import { discussionPreviewOptions, messagesQueryOptions } from "../messaging/options";
import { testRealtimeCache } from "./test-support";
import type { Message } from "@/api/messaging/requests";
import { afterEach, beforeEach, expect, test, vi } from "bun:test";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const row = (id: string): Message => ({
  id,
  body: id,
  conversationId: "conversation",
  threadId: null,
  authorActorEntityId: "actor",
  authorName: "Alice",
  authorImage: null,
  authorAvatar: null,
  authorProvider: null,
  authorType: "human",
  authorExternal: false,
  originTurnId: null,
  editedAt: null,
  deletedAt: null,
  settledAt: null,
  settledByName: null,
  createdAt: "2026-11-05T12:00:00Z",
  canModify: true,
  attachments: [],
  reactions: [],
  replyCount: 0,
  hasLiveReplies: false,
});

test("discussion preview stays at five while a separately opened full history appends normally", async () => {
  const client = new QueryClient();
  const stored = Array.from({ length: 60 }, (_, index) => row(`root-${index}`));
  const reads = { preview: 0, full: 0, append: 0 };
  const previewOptions = discussionPreviewOptions("org", "conversation");
  const historyOptions = messagesQueryOptions("org", "conversation");
  const readPreview = async () => {
    reads.preview++;
    return stored.slice(-5);
  };
  const readHistory = async () => {
    reads.full++;
    return stored.slice(-50);
  };
  const preview = new QueryObserver(client, {
    ...previewOptions,
    staleTime: Infinity,
    queryFn: () => readPreview(),
  });
  const stopPreview = preview.subscribe(() => {});
  const cache = testRealtimeCache(client, {
    batchMs: 5,
    loadMessages: async ({ data }) => {
      reads.append++;
      return stored.slice(stored.findIndex((message) => message.id === data.afterMessageId) + 1);
    },
  });
  let stopHistory: (() => void) | undefined;
  const hint = (scope: "messages" | "edits", messageId: string) =>
    cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "messaging",
      conversationId: "conversation",
      messageId,
      threadId: null,
      scope,
    });
  try {
    await preview.refetch();
    expect(reads).toEqual({ preview: 1, full: 0, append: 0 });
    expect(preview.getCurrentResult().data).toEqual(stored.slice(-5));
    expect(
      canAppendNewMessages(client, { organizationId: "org", conversationId: "conversation" }),
    ).toBe(false);
    const history = new QueryObserver(client, {
      ...historyOptions,
      staleTime: Infinity,
      queryFn: () => readHistory(),
    });
    stopHistory = history.subscribe(() => {});
    await history.refetch();
    expect(reads).toEqual({ preview: 1, full: 1, append: 0 });
    expect(history.getCurrentResult().data).toEqual(stored.slice(-50));
    stored.push(row("newest"));
    await hint("messages", "newest");
    await advanceTimersAsync(25);
    expect(reads).toEqual({ preview: 2, full: 1, append: 1 });
    expect(preview.getCurrentResult().data).toEqual(stored.slice(-5));
    expect(history.getCurrentResult().data).toEqual(stored.slice(-50));
    stored[stored.length - 1] = { ...stored.at(-1)!, body: "Edited" };
    await hint("edits", "newest");
    await advanceTimersAsync(25);
    expect(preview.getCurrentResult().data?.at(-1)?.body).toBe("Edited");
    expect(preview.getCurrentResult().data).toHaveLength(5);
    stored.pop();
    await hint("edits", "newest");
    await advanceTimersAsync(25);
    expect(preview.getCurrentResult().data).toEqual(stored.slice(-5));
    expect(history.getCurrentResult().data).toEqual(stored.slice(-50));
    await cache.resync();
    expect(preview.getCurrentResult().data).toEqual(stored.slice(-5));
    expect(history.getCurrentResult().data).toHaveLength(50);
  } finally {
    stopHistory?.();
    stopPreview();
    cache.dispose();
    client.clear();
  }
});

test("a preview-only new message refetches five without starting a normal history read", async () => {
  const client = new QueryClient();
  const stored = Array.from({ length: 60 }, (_, index) => row(`root-${index}`));
  let reads = 0;
  const options = discussionPreviewOptions("org", "conversation");
  const read = async () => {
    reads++;
    return stored.slice(-5);
  };
  const observer = new QueryObserver(client, {
    ...options,
    staleTime: Infinity,
    queryFn: () => read(),
  });
  const stop = observer.subscribe(() => {});
  const cache = testRealtimeCache(client, {
    batchMs: 5,
    loadMessages: async () => {
      throw new Error("A preview is not an appendable latest page");
    },
  });
  try {
    await observer.refetch();
    stored.push(row("newest"));
    await cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "messaging",
      conversationId: "conversation",
      messageId: "newest",
      threadId: null,
      scope: "messages",
    });
    await advanceTimersAsync(25);
    expect(reads).toBe(2);
    expect(observer.getCurrentResult().data).toEqual(stored.slice(-5));
    expect(
      client.getQueryData(messagesQueryOptions("org", "conversation").queryKey),
    ).toBeUndefined();
    stored.push(row("sent-here"));
    await new MutationObserver(client, {
      mutationKey: [...queryKeys.messages("org", "conversation"), "send"],
      mutationFn: async () => ({ id: "sent-here" }),
    }).mutate(undefined);
    await invalidateSentMessage(client, "org", "conversation", "sent-here", undefined, "sent-here");
    expect(reads).toBe(3);
    expect(observer.getCurrentResult().data).toEqual(stored.slice(-5));
    await cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "messaging",
      conversationId: "conversation",
      messageId: "sent-here",
      threadId: null,
      scope: "messages",
    });
    await advanceTimersAsync(25);
    expect(reads).toBe(3);
  } finally {
    stop();
    cache.dispose();
    client.clear();
  }
});

test("discussion preview author renames refresh, and reference hints refresh context without rereading bodies", async () => {
  const client = new QueryClient();
  const reads = { preview: 0, context: 0 };
  let name = "Alice";
  const previewRead = async () => {
    reads.preview++;
    return [{ ...row("root"), authorName: name }];
  };
  const contextRead = async () => {
    reads.context++;
    return [];
  };
  const preview = new QueryObserver(client, {
    ...discussionPreviewOptions("org", "conversation"),
    staleTime: Infinity,
    queryFn: () => previewRead(),
  });
  const context = new QueryObserver(client, {
    queryKey: queryKeys.messagePage("org", "conversation", ["root"]),
    staleTime: Infinity,
    queryFn: () => contextRead(),
  });
  const stops = [preview.subscribe(() => {}), context.subscribe(() => {})];
  const cache = testRealtimeCache(client, { batchMs: 5 });
  try {
    await Promise.all([preview.refetch(), context.refetch()]);
    expect(reads).toEqual({ preview: 1, context: 1 });
    await cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "context",
      conversationId: "conversation",
      messageId: "root",
    });
    await advanceTimersAsync(25);
    expect(reads).toEqual({ preview: 1, context: 2 });
    name = "Renamed";
    await cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "profile",
    });
    await advanceTimersAsync(25);
    expect(reads).toEqual({ preview: 2, context: 3 });
    expect(preview.getCurrentResult().data?.[0]?.authorName).toBe("Renamed");
  } finally {
    stops.forEach((stop) => stop());
    cache.dispose();
    client.clear();
  }
});

test("discussion preview access rechecks clear denied bodies without touching another workspace", async () => {
  const client = new QueryClient();
  let denied = false;
  const options = discussionPreviewOptions("org", "conversation");
  const other = discussionPreviewOptions("other", "conversation");
  client.setQueryData(other.queryKey, [row("other")]);
  const read = async () => {
    if (denied) throw Object.assign(new Error("No longer readable"), { status: 404 });
    return [row("private")];
  };
  const observer = new QueryObserver(client, {
    ...options,
    staleTime: Infinity,
    queryFn: () => read(),
  });
  const stop = observer.subscribe(() => {});
  const cache = testRealtimeCache(client);
  try {
    await observer.refetch();
    expect(observer.getCurrentResult().data).toEqual([row("private")]);
    denied = true;
    await cache.receive({
      version: 1,
      type: "change",
      id: crypto.randomUUID(),
      organizationId: "org",
      domain: "access",
    });
    expect(client.getQueryData(options.queryKey)).toBeUndefined();
    expect(client.getQueryData(other.queryKey)).toEqual([row("other")]);
    await cache.forbidden();
    expect(client.getQueryData(options.queryKey)).toBeUndefined();
  } finally {
    stop();
    cache.dispose();
    client.clear();
  }
});
