import { appFixture, createClientApp, createTestScopes, scopeFixture } from "../../test-support";
import { expect, test } from "bun:test";

test("a thread preview requires a valid root ID and forwards both IDs to the bounded read", async () => {
  const deps = appFixture();
  const scope = scopeFixture();
  const conversationId = crypto.randomUUID();
  const threadId = crypto.randomUUID();
  const reads: string[][] = [];
  deps.scopes = createTestScopes({
    repositories: {
      forSession: async () => ({
        ...scope.repositories,
        messaging: {
          ...scope.repositories.messaging,
          listThreadPreview: async (id, root) => {
            reads.push([id, root]);
            return [];
          },
        },
      }),
    },
  });
  const app = createClientApp(deps);
  const path = `/api/v1/messaging/messages/thread-preview?organizationId=${scope.organizationId}&conversationId=${conversationId}`;
  expect((await app.request(path)).status).toBe(400);
  expect((await app.request(`${path}&threadId=bad`)).status).toBe(400);
  expect((await app.request(`${path}&threadId=${threadId}`)).status).toBe(200);
  expect(reads).toEqual([[conversationId, threadId]]);
});

test("message preview uses a bounded read without changing the normal history endpoint", async () => {
  const deps = appFixture();
  const scope = scopeFixture();
  const conversationId = crypto.randomUUID();
  const previewReads: string[] = [];
  const historyReads: string[] = [];
  const reads = { preview: previewReads, history: historyReads };
  deps.scopes = createTestScopes({
    repositories: {
      forSession: async () => ({
        ...scope.repositories,
        messaging: {
          ...scope.repositories.messaging,
          listMessagePreview: async (id) => {
            reads.preview.push(id);
            return [];
          },
          listMessages: async (id) => {
            reads.history.push(id);
            return [];
          },
        },
      }),
    },
  });
  const app = createClientApp(deps);
  const query = `organizationId=${scope.organizationId}&conversationId=${conversationId}`;
  const preview = await app.request(`/api/v1/messaging/messages/preview?${query}`);
  expect(preview.status).toBe(200);
  expect(await preview.json()).toEqual({ success: true, data: [] });
  expect(reads).toEqual({ preview: [conversationId], history: [] });
  const history = await app.request(`/api/v1/messaging/messages?${query}`);
  expect(history.status).toBe(200);
  expect(await history.json()).toEqual({ success: true, data: [] });
  expect(reads).toEqual({ preview: [conversationId], history: [conversationId] });
  const invalid = await app.request("/api/v1/messaging/messages/preview?organizationId=org");
  expect(invalid.status).toBe(400);
  expect(reads).toEqual({ preview: [conversationId], history: [conversationId] });
});

test("host message context can read a member workspace other than the active workspace", async () => {
  const deps = appFixture();
  const scope = scopeFixture();
  const reads: string[] = [];
  deps.scopes = createTestScopes({
    repositories: {
      forSession: async ({ organizationId }) => ({
        ...scope.repositories,
        messaging: {
          ...scope.repositories.messaging,
          listMessageTimes: async () => {
            reads.push(organizationId);
            return [];
          },
        },
      }),
    },
  });
  const app = createClientApp(deps);
  const query = `organizationId=other&conversationId=${crypto.randomUUID()}`;
  expect((await app.request(`/api/v1/messaging/messages?${query}`)).status).toBe(403);
  expect(reads).toEqual([]);
  const response = await app.request(`/api/v1/messaging/host/messages?${query}`);
  expect(response.status).toBe(200);
  expect(reads).toEqual(["other"]);
});
