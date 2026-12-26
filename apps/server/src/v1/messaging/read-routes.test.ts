import { createCommittedPublisher } from "../../shared/committed";
import { createEndpoints } from "../../shared/endpoint";
import { createTestScopes, scopeFixture } from "../../test-support";
import { createReadRoutes } from "./read-routes";
import { expect, test } from "bun:test";

const publish = createCommittedPublisher({
  publish: async () => {},
  sharingMail: { trigger: () => {} },
  wakes: { trigger: () => {} },
  threadDecisions: { wake: () => {} },
  push: { trigger: () => {}, queueAgentWork: () => {} },
  routines: { wake: () => {} },
  analytics: { track: () => {} },
});

function readFixture(moved: boolean) {
  const scope = scopeFixture();
  const conversationId = crypto.randomUUID();
  const unreadReads: (string | undefined)[] = [];
  const row = {
    conversationId,
    unreadCount: 1,
    mentionCount: 0,
    badgeCount: 1,
    firstUnreadMessageId: null,
    unreadReplyThreadIds: ["root"],
  };
  const scopes = createTestScopes({
    repositories: {
      forSession: async () => ({
        ...scope.repositories,
        messaging: {
          ...scope.repositories.messaging,
          markRead: async () => ({ result: { read: true, moved, cleared: false }, hints: [] }),
          unreadCounts: async (id?: string) => {
            unreadReads.push(id);
            return [row];
          },
        },
      }),
    },
  });
  const routes = createReadRoutes(createEndpoints(scopes, publish));
  const markRead = () =>
    routes.request("/read", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        organizationId: "org",
        conversationId,
        messageId: crypto.randomUUID(),
      }),
    });
  return { markRead, unreadReads, conversationId, row };
}

test("a read that moves the position returns its conversation's unread row, read once", async () => {
  const { markRead, unreadReads, conversationId, row } = readFixture(true);
  const response = await markRead();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    success: true,
    data: { read: true, moved: true, cleared: false, unread: row },
  });
  expect(unreadReads).toEqual([conversationId]);
});

test("a read that moves nothing reads no unread row", async () => {
  const { markRead, unreadReads } = readFixture(false);
  const response = await markRead();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    success: true,
    data: { read: true, moved: false, cleared: false },
  });
  expect(unreadReads).toEqual([]);
});
