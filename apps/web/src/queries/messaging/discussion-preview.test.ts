import type { Message } from "@/api/messaging/requests";
import { afterEach, expect, mock, spyOn, test } from "bun:test";

const stored: Message[] = Array.from({ length: 60 }, (_, index) => ({
  id: `root-${index}`,
  body: `Root ${index}`,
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
}));
const reads = { preview: 0, history: 0 };
let pending: Promise<Message[]> | undefined;
let threadRows: Message[] | undefined;
const threadReads: string[] = [];
const previews: string[] = [];
const requests = { ...(await import("@/api/messaging/requests")) };
await mock.module("@/api/messaging/requests", () => ({
  ...requests,
  listThreadPreview: async ({ data }: { data: { threadId: string } }) => {
    previews.push(data.threadId);
    return [stored[0]!, ...(threadRows ?? []).slice(-4)];
  },
  listMessagePreview: async () => {
    reads.preview++;
    return stored.slice(-5);
  },
  listMessages: async ({ data }: Parameters<typeof requests.listMessages>[0]) => {
    reads.history++;
    if (data.threadId) threadReads.push(data.threadId);
    return threadRows ?? pending ?? stored.slice(-50);
  },
}));
const contextRequests = { ...(await import("@/api/context/links")) };
const getMessageTargets = mock(async () => [{ root: stored[0], message: stored[0] }]);
await mock.module("@/api/context/links", () => ({
  ...contextRequests,
  getMessageTargets,
}));
const { QueryClient, QueryObserver } = await import("@tanstack/react-query");
const { discussionPreviewOptions, messagesQueryOptions } = await import("./options");
const { appendNewMessages, appendSentMessage, refreshReplyCount } =
  await import("./messages/new-messages");
const { patchMessageReactions } = await import("./messages/reactions");

afterEach(() => {
  reads.preview = 0;
  reads.history = 0;
  pending = undefined;
  threadRows = undefined;
  threadReads.length = 0;
  previews.length = 0;
  getMessageTargets.mockClear();
});

test("appending a sent message and previewing it require no full cache scans", async () => {
  const client = new QueryClient();
  for (let i = 0; i < 100; i++) client.setQueryData(["unrelated", i], i);
  const options = messagesQueryOptions("org", "conversation");
  client.setQueryData(options.queryKey, stored.slice(0, 5));
  const observer = new QueryObserver(client, { ...options, staleTime: Infinity });
  const stop = observer.subscribe(() => {});
  const scans = spyOn(client.getQueryCache(), "getAll");
  try {
    const sent = { ...stored[5]!, previousMessageId: stored[4]!.id };
    expect(
      appendSentMessage(client, { organizationId: "org", conversationId: "conversation" }, sent),
    ).toBe(true);
    expect(await client.query(discussionPreviewOptions("org", "conversation"))).toEqual(
      stored.slice(1, 6),
    );
    expect(reads.preview).toBe(0);
    expect(scans).not.toHaveBeenCalled();
  } finally {
    scans.mockRestore();
    stop();
    client.clear();
  }
});

test("a duplicate reply count performs no cache writes and at most two history scans", async () => {
  const client = new QueryClient();
  const options = messagesQueryOptions("org", "conversation");
  const root = { ...stored[0]!, replyCount: 4 };
  client.setQueryData(options.queryKey, [root]);
  const observer = new QueryObserver(client, { ...options, staleTime: Infinity });
  const stop = observer.subscribe(() => {});
  const scans = spyOn(client.getQueryCache(), "findAll");
  const writes = spyOn(client, "setQueryData");
  try {
    const refresh = (replyCount: number) =>
      refreshReplyCount(
        client,
        {
          organizationId: "org",
          conversationId: "conversation",
          threadId: root.id,
        },
        { load: async () => ({ replyCount, hasLiveReplies: replyCount > 0, reactions: [] }) },
      );
    expect(await refresh(4)).toBe(true);
    expect(scans.mock.calls.length).toBeLessThanOrEqual(2);
    expect(writes).not.toHaveBeenCalled();
    expect(await refresh(5)).toBe(true);
    expect(client.getQueryData(options.queryKey)?.[0]?.replyCount).toBe(5);
    expect(client.getQueryData(options.queryKey)?.[0]?.hasLiveReplies).toBe(true);
  } finally {
    scans.mockRestore();
    writes.mockRestore();
    stop();
    client.clear();
  }
});

test("a fixed-thread preview reads only that root and its replies, not the channel timeline", async () => {
  const root = stored[0]!;
  threadRows = Array.from({ length: 6 }, (_, index) => ({
    ...root,
    id: `reply-${index}`,
    threadId: root.id,
  }));
  const client = new QueryClient();
  try {
    client.setQueryData(discussionPreviewOptions("org", "conversation").queryKey, stored.slice(-5));
    const preview = await client.query(discussionPreviewOptions("org", "conversation", root.id));
    expect(preview.map((message) => message.id)).toEqual([
      root.id,
      "reply-2",
      "reply-3",
      "reply-4",
      "reply-5",
    ]);
    expect({
      history: reads.history,
      targets: getMessageTargets.mock.calls.length,
      previews,
    }).toEqual({
      history: 0,
      targets: 0,
      previews: [root.id],
    });
    expect(reads.preview).toBe(0);
  } finally {
    client.clear();
  }
});

test("a fixed-thread preview reuses fresh open replies but checks the root and refreshes on invalidation", async () => {
  const client = new QueryClient();
  const root = stored[0]!;
  threadRows = stored.slice(1, 51).map((row) => ({ ...row, threadId: root.id }));
  const history = new QueryObserver(client, {
    ...messagesQueryOptions("org", "conversation", root.id),
    staleTime: Infinity,
  });
  const stop = history.subscribe(() => {});
  try {
    await history.refetch();
    const options = discussionPreviewOptions("org", "conversation", root.id);
    const preview = await client.query(options);
    expect(preview).toEqual([root, ...threadRows.slice(-4)]);
    expect(getMessageTargets).toHaveBeenCalledTimes(1);
    expect(threadReads).toEqual([root.id]);
    threadRows = [...threadRows, { ...stored[51]!, threadId: root.id }];
    await client.invalidateQueries({ queryKey: options.queryKey, exact: true });
    expect(await client.query(options)).toEqual([root, ...threadRows.slice(-4)]);
    expect(threadReads).toEqual([root.id]);
    expect(getMessageTargets).toHaveBeenCalledTimes(1);
    expect(previews).toEqual([root.id]);
  } finally {
    stop();
    client.clear();
  }
});

for (const state of [
  "fresh active",
  "stale",
  "inactive",
  "disabled",
  "inflight",
  "older window",
  "another workspace",
  "invalidated preview",
  "append pending",
  "reaction pending",
  "reply count pending",
  "failed",
] as const) {
  test(`discussion preview reuse budget: ${state} history`, async () => {
    const client = new QueryClient();
    const historyOptions = messagesQueryOptions(
      state === "another workspace" ? "other" : "org",
      "conversation",
      undefined,
      state === "older window" ? { beforeMessageId: "boundary" } : {},
    );
    const history = new QueryObserver(client, {
      ...historyOptions,
      staleTime: state === "stale" ? 0 : Infinity,
      enabled: state !== "disabled",
    });
    const stop = history.subscribe(() => {});
    const waiting = Promise.withResolvers<Message[]>();
    let patch: Promise<boolean> | undefined;
    try {
      await history.refetch();
      if (state === "inactive") stop();
      if (state === "inflight") {
        pending = waiting.promise;
        void history.refetch();
      }
      if (state === "append pending") {
        pending = waiting.promise;
        patch = appendNewMessages(client, {
          organizationId: "org",
          conversationId: "conversation",
        });
      }
      if (state === "reaction pending")
        patch = patchMessageReactions(
          client,
          { organizationId: "org", conversationId: "conversation", messageId: "root-59" },
          [{ queryKey: historyOptions.queryKey, exact: true }],
          {
            load: async () => {
              await waiting.promise;
              return { reactions: [], replyCount: 0, hasLiveReplies: false };
            },
          },
        );
      if (state === "reply count pending")
        patch = refreshReplyCount(
          client,
          { organizationId: "org", conversationId: "conversation", threadId: "root-59" },
          {
            load: async () => {
              await waiting.promise;
              return { reactions: [], replyCount: 0, hasLiveReplies: false };
            },
          },
        );
      if (state === "failed") {
        pending = Promise.reject(new Error("History failed"));
        await history.refetch();
      }
      if (state === "invalidated preview") {
        const { queryKey } = discussionPreviewOptions("org", "conversation");
        client.setQueryData(queryKey, stored.slice(-5));
        await client.invalidateQueries({ queryKey, exact: true, refetchType: "none" });
      }
      const preview = await client.query(discussionPreviewOptions("org", "conversation"));
      expect(preview).toEqual(stored.slice(-5));
      expect(reads).toEqual({
        preview: state === "fresh active" ? 0 : 1,
        history: ["inflight", "append pending", "failed"].includes(state) ? 2 : 1,
      });
      expect(client.getQueryData(historyOptions.queryKey)).toHaveLength(50);
      if (patch) {
        waiting.resolve(stored.slice(-50));
        await patch;
        client.removeQueries({
          queryKey: discussionPreviewOptions("org", "conversation").queryKey,
        });
        expect(await client.query(discussionPreviewOptions("org", "conversation"))).toEqual(
          stored.slice(-5),
        );
        expect(reads.preview).toBe(1);
      }
    } finally {
      waiting.resolve(stored.slice(-50));
      await patch;
      stop();
      client.clear();
    }
  });
}
