import { createCommittedPublisher } from "../../shared/committed";
import { scopeFixture } from "../../test-support";
import { createReadService } from "./read-service";
import { expect, test } from "bun:test";

const service = createReadService(
  createCommittedPublisher({
    publish: async () => {},
    sharingMail: { trigger: () => {} },
    push: { trigger: () => {}, queueAgentWork: () => {} },
    routines: { wake: () => {} },
    analytics: { track: () => {} },
  }),
);

function readScope(moved: boolean) {
  const scope = scopeFixture();
  const unreadReads: (string | undefined)[] = [];
  const row = {
    conversationId: "conversation",
    unreadCount: 1,
    mentionCount: 0,
    badgeCount: 1,
    firstUnreadMessageId: null,
    unreadReplyThreadIds: ["root"],
  };
  scope.repositories = {
    ...scope.repositories,
    messaging: {
      ...scope.repositories.messaging,
      markRead: async () => ({ result: { read: true, moved, cleared: false }, hints: [] }),
      unreadCounts: async (conversationId?: string) => {
        unreadReads.push(conversationId);
        return [row];
      },
    },
  };
  return { scope, unreadReads, row };
}

test("a read that moves the position returns its conversation's unread row, read once", async () => {
  const { scope, unreadReads, row } = readScope(true);
  const result = await service.markRead(scope, {
    organizationId: "org",
    conversationId: "conversation",
    messageId: crypto.randomUUID(),
  });
  expect(result).toEqual({
    success: true,
    data: { read: true, moved: true, cleared: false, unread: row },
  });
  expect(unreadReads).toEqual(["conversation"]);
});

test("a read that moves nothing reads no unread row", async () => {
  const { scope, unreadReads } = readScope(false);
  const result = await service.markRead(scope, {
    organizationId: "org",
    conversationId: "conversation",
    messageId: crypto.randomUUID(),
  });
  expect(result).toEqual({ success: true, data: { read: true, moved: false, cleared: false } });
  expect(unreadReads).toEqual([]);
});
