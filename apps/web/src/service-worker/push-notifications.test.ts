import type { PushPayload } from "@substrate/contracts/notifications/push";

import { createPushNotifications } from "./push-notifications";
import { expect, test } from "bun:test";

const payload = (tag: string): PushPayload => ({
  kind: "message",
  title: `New message in ${tag}`,
  body: "Hello",
  tag,
  url: `/messages?workspaceId=org&conversationId=${tag}`,
});

function harness() {
  let now = 0;
  const visible = new Map<string, { tag: string; data: unknown; close(): void }>();
  const shown: { title: string; options: NotificationOptions }[] = [];
  const registration = {
    getNotifications: async () => [...visible.values()],
    showNotification: async (title: string, options: NotificationOptions) => {
      shown.push({ title, options });
      const tag = options.tag!;
      const entry = {
        tag,
        data: options.data,
        close: () => {
          if (visible.get(tag) === entry) visible.delete(tag);
        },
      };
      visible.set(tag, entry);
    },
  };
  const create = () => createPushNotifications(registration, () => now);
  return { create, registration, visible, shown, tick: (ms: number) => (now += ms) };
}

test("pushes in one conversation update one quiet notification with a count", async () => {
  const f = harness();
  const show = f.create();
  await show(payload("a"));
  await show(payload("a"));
  expect(f.visible.size).toBe(1);
  expect(f.shown[0]!.options.silent).toBe(false);
  expect(f.shown[1]).toMatchObject({
    title: "2 messages",
    options: {
      body: "New message in a: Hello",
      silent: true,
      renotify: false,
      data: { url: payload("a").url },
    },
  });
});

test("concurrent pushes across conversations become one summary that opens the feed", async () => {
  const f = harness();
  const show = f.create();
  await Promise.all([show(payload("a")), show(payload("b")), show(payload("c"))]);
  expect(f.visible.size).toBe(1);
  expect(f.shown.at(-1)).toMatchObject({
    title: "3 messages",
    options: {
      silent: true,
      data: { url: "/notifications?workspaceId=org" },
    },
  });
});

test("batch state survives worker restart and expires after a quiet window", async () => {
  const f = harness();
  await f.create()(payload("a"));
  f.tick(2_000);
  await f.create()(payload("b"));
  expect(f.visible.size).toBe(1);
  expect(f.shown.at(-1)!.title).toBe("2 messages");
  f.tick(10_000);
  await f.create()(payload("c"));
  expect(f.shown.at(-1)).toMatchObject({
    title: "New message in c",
    options: { silent: false, data: { url: payload("c").url } },
  });
});

test("a quieter preview replaces private text and agent requests stay separate", async () => {
  const f = harness();
  await f.create()(payload("a"));
  await f.create()({ ...payload("request"), kind: "agent", title: "Review proposal" });
  await f.create()({ ...payload("b"), kind: "mention", title: "You were mentioned", body: "" });
  expect(f.visible.has("request")).toBe(true);
  expect(f.shown.at(-1)).toMatchObject({
    title: "1 mention · 1 message",
    options: { body: "You were mentioned" },
  });
});

test("a cross-workspace summary does not select either workspace", async () => {
  const f = harness();
  const show = f.create();
  await show(payload("a"));
  await show({ ...payload("b"), url: "/messages?workspaceId=other" });
  expect(f.shown.at(-1)!.options.data.url).toBe("/notifications");
});

test("the same conversation can alert again after a quiet window", async () => {
  const f = harness();
  const show = f.create();
  await show(payload("a"));
  f.tick(10_000);
  await show(payload("a"));
  expect(f.shown.at(-1)).toMatchObject({
    title: "New message in a",
    options: { silent: false, renotify: true, data: { batch: { counts: { message: 1 } } } },
  });
});

test("a failed replacement preserves the existing alert and does not block later pushes", async () => {
  const f = harness();
  const show = f.create();
  await show(payload("a"));
  const original = f.visible.get("a");
  const showNotification = f.registration.showNotification;
  const error = new Error("Notification display failed");
  f.registration.showNotification = async () => {
    throw error;
  };

  const failure = await show(payload("b")).catch((error: Error) => error);
  expect(failure).toBe(error);
  expect(f.visible.size).toBe(1);
  expect(f.visible.get("a")).toBe(original);

  f.registration.showNotification = showNotification;
  await show(payload("c"));
  expect(f.visible.has("a")).toBe(false);
  expect(f.visible.size).toBe(1);
  expect(f.visible.get("substrate:summary")?.data).toMatchObject({
    url: "/notifications?workspaceId=org",
    batch: { counts: { message: 2 } },
  });
});
