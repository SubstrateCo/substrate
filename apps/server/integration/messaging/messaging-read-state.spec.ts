import type { threadFollowInput } from "@substrate/contracts/messaging/read-state";

import { concurrently, result } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import type { z } from "zod";

test("conversation read positions are persistent, monotonic, and scoped to the reader's access", async ({
  actors,
  workspace,
  request,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const organizationId = owner.organizationId;
  const conversationResponse = await owner.request.post("/api/v1/messaging/conversations", {
    headers: { origin: appOrigin },
    data: {
      organizationId,
      kind: "channel",
      name: "Read positions",
      private: true,
      emails: [member.email],
    },
  });
  expect(conversationResponse.ok()).toBe(true);
  const conversationId: string = (await conversationResponse.json()).data.id;
  const send = async (body: string) => {
    const response = await owner.request.post("/api/v1/messaging/messages", {
      headers: { origin: appOrigin },
      data: { organizationId, conversationId, body },
    });
    expect(response.ok()).toBe(true);
    const result: { data: { id: string } } = await response.json();
    return result.data.id;
  };
  const first = await send("first");
  const last = await send("last");
  const counts = async () => {
    const response = await member.request.get("/api/v1/messaging/unread", {
      params: { organizationId },
    });
    expect(response.ok()).toBe(true);
    return (await response.json()).data;
  };
  expect(await counts()).toEqual([
    {
      conversationId,
      unreadCount: 2,
      mentionCount: 0,
      badgeCount: 0,
      firstUnreadMessageId: first,
      unreadReplyThreadIds: [],
    },
  ]);
  for (const messageId of [last, first]) {
    const response = await member.request.post("/api/v1/messaging/read", {
      headers: { origin: appOrigin },
      data: { organizationId, conversationId, messageId },
    });
    expect(response.ok()).toBe(true);
  }
  expect(await counts()).toEqual([]);
  const next = await send("new unread");
  expect(await counts()).toEqual([
    {
      conversationId,
      unreadCount: 1,
      mentionCount: 0,
      badgeCount: 0,
      firstUnreadMessageId: next,
      unreadReplyThreadIds: [],
    },
  ]);
  await concurrently(
    async () =>
      expect(
        (await request.get("/api/v1/messaging/unread", { params: { organizationId } })).status(),
      ).toBe(401),
    async () =>
      expect(
        (
          await actors.outsider.request.get("/api/v1/messaging/unread", {
            params: { organizationId },
          })
        ).status(),
      ).toBe(403),
  );
  const left = await member.request.post("/api/v1/messaging/conversations/leave", {
    headers: { origin: appOrigin },
    data: { organizationId, conversationId },
  });
  expect(left.ok()).toBe(true);
  expect(await counts()).toEqual([]);
  expect(
    (
      await member.request.post("/api/v1/messaging/read", {
        headers: { origin: appOrigin },
        data: { organizationId, conversationId, messageId: last },
      })
    ).status(),
  ).toBe(404);
});

test("thread following is the reader's own choice, decides unread replies, and comes from trusted origins", async ({
  actors,
  workspace,
  request,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const organizationId = owner.organizationId;
  const created = await owner.request.post("/api/v1/messaging/conversations", {
    headers: { origin: appOrigin },
    data: {
      organizationId,
      kind: "channel",
      name: "Following",
      private: true,
      emails: [member.email],
    },
  });
  expect(created.ok()).toBe(true);
  const conversationId: string = (await created.json()).data.id;
  const send = async (body: string, threadId?: string) => {
    const response = await owner.request.post("/api/v1/messaging/messages", {
      headers: { origin: appOrigin },
      data: { organizationId, conversationId, body, threadId },
    });
    return (await result<{ id: string }>(response)).id;
  };
  const root = await send("plan");
  const reply = await send("detail", root);
  const read = await member.request.post("/api/v1/messaging/read", {
    headers: { origin: appOrigin },
    data: { organizationId, conversationId, messageId: root },
  });
  expect(read.ok()).toBe(true);
  const thread = { organizationId, conversationId, threadId: root };
  const following = async () => {
    const response = await member.request.get("/api/v1/messaging/threads/following", {
      params: thread,
    });
    expect(response.ok()).toBe(true);
    return (await response.json()).data;
  };
  const follow = (data: z.input<typeof threadFollowInput>, headers = { origin: appOrigin }) =>
    member.request.post("/api/v1/messaging/threads/follow", { headers, data });
  expect(await following()).toEqual({ following: false, explicit: false });
  await concurrently(
    async () =>
      expect(
        (await request.get("/api/v1/messaging/threads/following", { params: thread })).status(),
      ).toBe(401),
    async () =>
      expect(
        (
          await follow({ ...thread, following: true }, { origin: "https://untrusted.example" })
        ).status(),
      ).toBe(403),
    async () =>
      expect((await follow({ ...thread, threadId: reply, following: true })).status()).toBe(400),
    async () =>
      expect(
        (
          await actors.outsider.request.get("/api/v1/messaging/threads/following", {
            params: thread,
          })
        ).status(),
      ).toBe(403),
  );
  const followed = await follow({ ...thread, following: true });
  expect(followed.ok()).toBe(true);
  expect((await followed.json()).data).toEqual({ following: true, explicit: true });
  await send("another detail", root);
  const unread = await member.request.get("/api/v1/messaging/unread", {
    params: { organizationId },
  });
  expect((await unread.json()).data).toMatchObject([
    { conversationId, unreadReplyThreadIds: [root, root] },
  ]);
});
