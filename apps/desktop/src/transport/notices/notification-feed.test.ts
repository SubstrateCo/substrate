import { createAgentNotifications } from "./agent-notifications.ts";
import { createMessageNotifications } from "./message-notifications.ts";
import type { AlertPreferences } from "./native-alerts.ts";
import {
  readNotificationFeed,
  readNotificationWorkspaces,
  sharedRead,
} from "./notification-feed.ts";
import { expect, test } from "bun:test";

const cursorFor = (index: number) =>
  JSON.stringify({
    at: "2026-12-01T10:00:00.000000Z",
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  });

const row = (index: number) => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  createdAt: "2026-12-01T10:00:00.000Z",
  readAt: null,
  kind: "message",
  alert: true,
  conversationId: "00000000-0000-4000-9000-000000000001",
  messageId: "00000000-0000-4000-9000-000000000002",
  entityId: null,
  entityType: null,
  location: null,
  title: "New message",
  actorName: "Maya",
  excerpt: "Ready",
  source: { name: "Launch", kind: "channel", private: false },
  groupKey: `thread:00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  count: 1,
  unreadCount: 1,
  otherActorCount: 0,
  mixedKinds: false,
  newestCursor: cursorFor(index),
});

test("workspace discovery uses the account summary, including workspaces with no attention", async () => {
  const ids = await readNotificationWorkspaces({
    backend: "https://api.example.com",
    fetchAPI: async (url) => {
      expect(new URL(url).pathname).toBe("/api/v1/attention");
      return Response.json({
        success: true,
        data: {
          count: 1,
          organizations: [
            { organizationId: "a", count: 1 },
            { organizationId: "b", count: 0 },
          ],
          timeZone: null,
        },
      });
    },
  });
  expect(ids).toEqual(["a", "b"]);
});

test("reads only unread notification groups, a page at a time, up to 100", async () => {
  const requests: URLSearchParams[] = [];
  const rows = await readNotificationFeed(
    {
      backend: "https://api.example.com",
      fetchAPI: async (url) => {
        const { pathname, searchParams } = new URL(url);
        expect(pathname).toBe("/api/v1/context/notifications/alerts");
        requests.push(searchParams);
        const start = requests.length * 20 - 20;
        const items = Array.from({ length: 20 }, (_, index) => row(start + index));
        return Response.json({
          success: true,
          data: { items, nextCursor: items.at(-1)!.newestCursor },
        });
      },
    },
    "org",
  );
  expect(rows).toHaveLength(100);
  expect(rows[0]).toMatchObject({ id: row(0).id, sourceName: "Launch", sourceKind: "channel" });
  expect(requests.map((params) => Object.fromEntries(params))).toEqual([
    { organizationId: "org", filter: "unread", limit: "20" },
    ...[19, 39, 59, 79].map((index) => ({
      organizationId: "org",
      filter: "unread",
      limit: "20",
      after: cursorFor(index),
    })),
  ]);
});

test("rejects bare UUID cursors and stops when an empty page repeats a cursor", async () => {
  let rejected: Error | undefined;
  try {
    await readNotificationFeed(
      {
        backend: "https://api.example.com",
        fetchAPI: async () =>
          Response.json({
            success: true,
            data: { items: [row(1)], nextCursor: row(1).id },
          }),
      },
      "org",
    );
  } catch (error) {
    if (error instanceof Error) rejected = error;
  }
  expect(rejected).toBeInstanceOf(Error);

  let requests = 0;
  const rows = await readNotificationFeed(
    {
      backend: "https://api.example.com",
      fetchAPI: async () => {
        requests++;
        return Response.json({
          success: true,
          data: { items: [], nextCursor: cursorFor(1) },
        });
      },
    },
    "org",
  );
  expect([rows.length, requests]).toEqual([0, 1]);
});

test("one page answers a feed with few unread notifications", async () => {
  let requests = 0;
  const rows = await readNotificationFeed(
    {
      backend: "https://api.example.com",
      fetchAPI: async () => {
        requests++;
        return Response.json({ success: true, data: { items: [row(1)], nextCursor: null } });
      },
    },
    "org",
  );
  expect([rows.length, requests]).toEqual([1, 1]);
});

test("message and agent alerts share one settings read at ready and one per settings hint", async () => {
  let reads = 0;
  let settings: AlertPreferences = { preview: "full", sound: true, flash: "idle" };
  const preferences = sharedRead(async () => {
    reads++;
    await Promise.resolve();
    return settings;
  });
  const common = {
    readPreferences: () => preferences.read(),
    sessionKey: () => "account",
    show: () => () => {},
    open: () => {},
  };
  const messages = createMessageNotifications({ ...common, read: async () => [] });
  const agents = createAgentNotifications({ ...common, read: async () => [] });
  preferences.restart();
  await Promise.all([agents.reconcile(), messages.connect("org")]);
  expect(reads).toBe(1);
  settings = { preview: "hidden", sound: false, flash: "never" };
  const changed = {
    version: 1,
    type: "change",
    id: "00000000-0000-4000-8000-000000000001",
    organizationId: "org",
    domain: "notification-preferences",
  } as const;
  preferences.restart();
  await Promise.all([agents.receive(changed), messages.receive(changed)]);
  expect(reads).toBe(2);
  preferences.restart();
  await preferences.read();
  expect(reads).toBe(3);
});

test("an old settings read settling cannot replace or clear the read started after a change", async () => {
  const old = Promise.withResolvers<string>();
  const current = Promise.withResolvers<string>();
  let reads = 0;
  const preferences = sharedRead(() => (++reads === 1 ? old.promise : current.promise));
  const before = preferences.read();
  preferences.restart();
  const after = preferences.read();
  old.resolve("old");
  expect(await before).toBe("old");
  const joined = preferences.read();
  expect(reads).toBe(2);
  current.resolve("current");
  expect(await after).toBe("current");
  expect(await joined).toBe("current");
});
