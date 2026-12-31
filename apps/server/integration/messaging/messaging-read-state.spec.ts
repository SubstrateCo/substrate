import { apiProtocol } from "@substrate/contracts/compatibility";
import type { threadFollowInput } from "@substrate/contracts/messaging/input";
import type { RealtimeMessage } from "@substrate/contracts/realtime";

import { concurrently, result } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import type { z } from "zod";

test("conversation read positions are persistent, monotonic, and scoped to the reader's access", async ({
  actors,
  apiURL,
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
  const read = async (messageId: string) => {
    const response = await member.request.post("/api/v1/messaging/read", {
      headers: { origin: appOrigin },
      data: { organizationId, conversationId, messageId },
    });
    return result<{ moved: boolean; readChangeId?: string }>(response);
  };
  const { cookies } = await member.request.storageState();
  const cookie = cookies.map(({ name, value }) => `${name}=${value}`).join("; ");
  const url = new URL("/api/v1/realtime", apiURL);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("apiProtocol", String(apiProtocol));
  url.searchParams.set("organizationId", organizationId);
  // @ts-expect-error Playwright runs in Node, whose WebSocket accepts headers beyond the DOM API.
  const socket = new WebSocket(url.href, { headers: { origin: appOrigin, cookie } });
  const events: RealtimeMessage[] = [];
  socket.onmessage = ({ data }) => events.push(JSON.parse(data));
  try {
    await expect.poll(() => events.some((event) => event.type === "ready")).toBe(true);
    const { moved, readChangeId } = await read(last);
    expect(moved).toBe(true);
    expect(readChangeId).toBeDefined();
    await expect
      .poll(() => events)
      .toContainEqual(
        expect.objectContaining({
          type: "change",
          domain: "messaging",
          scope: "read",
          conversationId,
          id: readChangeId,
        }),
      );
  } finally {
    socket.close();
  }
  const stale = await read(first);
  expect(stale.moved).toBe(false);
  expect(stale).not.toHaveProperty("readChangeId");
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
