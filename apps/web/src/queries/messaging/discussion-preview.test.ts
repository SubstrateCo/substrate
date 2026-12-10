import type { Message } from "@/api/messaging/requests";
import { afterEach, expect, mock, test } from "bun:test";

const stored: Message[] = Array.from({ length: 60 }, (_, index) => ({
  id: `root-${index}`,
  body: `Root ${index}`,
  conversationId: "conversation",
  threadId: null,
  authorActorEntityId: "actor",
  authorName: "Alice",
  authorImage: null,
  authorAvatar: null,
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
}));
const reads = { preview: 0, history: 0 };
let pending: Promise<Message[]> | undefined;
const requests = { ...(await import("@/api/messaging/requests")) };
await mock.module("@/api/messaging/requests", () => ({
  ...requests,
  listMessagePreview: async () => {
    reads.preview++;
    return stored.slice(-5);
  },
  listMessages: async () => {
    reads.history++;
    return pending ?? stored.slice(-50);
  },
}));
const { QueryClient, QueryObserver } = await import("@tanstack/react-query");
const { discussionPreviewOptions, messagesQueryOptions } = await import("./options");
const { appendNewMessages, refreshReplyCount } = await import("./messages/new-messages");
const { patchMessageReactions } = await import("./messages/reactions");

afterEach(() => {
  reads.preview = 0;
  reads.history = 0;
  pending = undefined;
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
              return { reactions: [], replyCount: 0 };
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
              return { reactions: [], replyCount: 0 };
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
