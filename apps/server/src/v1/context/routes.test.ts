import { appFixture, createClientApp, createTestScopes, scopeFixture } from "../../test-support";
import { expect, test } from "bun:test";

test("notification groups route accepts unread paging with JSON cursors and rejects bare UUID cursors", async () => {
  const dependencies = appFixture();
  const received: unknown[] = [];
  const nextCursor = JSON.stringify({
    at: "2026-12-01T10:00:00.000000Z",
    id: "00000000-0000-4000-8000-000000000001",
  });
  const scope = scopeFixture();
  dependencies.scopes = createTestScopes({
    repositories: {
      forSession: async () => ({
        ...scope.repositories,
        feed: {
          ...scope.repositories.feed,
          groups: async (input) => {
            received.push(input);
            return { items: [], nextCursor: input.after ? null : nextCursor };
          },
        },
      }),
    },
  });
  const app = createClientApp(dependencies);
  const first = await app.request(
    "/api/v1/context/notifications/groups?organizationId=org&filter=unread&limit=20",
  );
  expect(first.status).toBe(200);
  expect(await first.json()).toEqual({ success: true, data: { items: [], nextCursor } });

  const second = await app.request(
    `/api/v1/context/notifications/groups?organizationId=org&filter=unread&limit=20&after=${encodeURIComponent(nextCursor)}`,
  );
  expect(second.status).toBe(200);
  expect(await second.json()).toEqual({ success: true, data: { items: [], nextCursor: null } });
  expect(received).toEqual([
    { organizationId: "org", filter: "unread", limit: 20, after: undefined, kinds: undefined },
    { organizationId: "org", filter: "unread", limit: 20, after: nextCursor, kinds: undefined },
  ]);

  const legacyCursor = await app.request(
    "/api/v1/context/notifications/groups?organizationId=org&filter=unread&limit=20&after=00000000-0000-4000-8000-000000000001",
  );
  expect(legacyCursor.status).toBe(400);
});
