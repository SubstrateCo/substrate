import { concurrently, result } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test, type Actor } from "../test-support/fixtures";
import { createMessaging, writeMessaging } from "../test-support/messaging";
import { expect } from "@playwright/test";

const location = (actor: Actor, messageId: string) =>
  actor.request.get("/api/v1/context/message-location", {
    params: { organizationId: actor.organizationId, messageId },
  });

test("thread moves need post access to both channels and stay in the workspace", async ({
  actors: { owner, member, outsider },
}) => {
  const source = await createMessaging(owner, "conversations", {
    kind: "channel",
    name: `move-source-${crypto.randomUUID()}`,
  });
  const destination = await createMessaging(owner, "conversations", {
    kind: "channel",
    private: true,
    name: `move-destination-${crypto.randomUUID()}`,
  });
  const root = await createMessaging(member, "messages", {
    conversationId: source.id,
    body: "Question",
  });
  const reply = await createMessaging(owner, "messages", {
    conversationId: source.id,
    body: "Answer",
    threadId: root.id,
  });
  const move = { messageId: root.id, conversationId: destination.id };
  await concurrently(
    // The member cannot read the private destination; the outsider reads neither channel.
    async () => expect((await writeMessaging(member, "messages/move", move)).status()).toBe(404),
    async () => expect((await writeMessaging(outsider, "messages/move", move)).status()).toBe(404),
    async () =>
      expect(
        (
          await owner.request.post("/api/v1/messaging/messages/move", {
            data: { organizationId: owner.organizationId, ...move },
          })
        ).status(),
      ).toBe(403),
    async () =>
      expect(
        (
          await writeMessaging(owner, "messages/move", {
            messageId: reply.id,
            conversationId: destination.id,
            threadId: root.id,
          })
        ).status(),
      ).toBe(400),
  );

  const moved = await writeMessaging(owner, "messages/move", move);
  expect(moved.ok()).toBe(true);
  expect((await moved.json()).data).toEqual({
    conversationId: destination.id,
    threadId: null,
    messageIds: [root.id],
  });
  expect((await (await location(owner, reply.id)).json()).data).toEqual({
    conversationId: destination.id,
    threadId: root.id,
  });
  // The author keeps authorship but gains no access to the private destination.
  await concurrently(
    async () => expect((await location(member, reply.id)).status()).toBe(404),
    async () => expect((await location(outsider, reply.id)).status()).toBe(404),
    async () =>
      expect(
        (
          await member.request.get("/api/v1/messaging/messages", {
            params: {
              organizationId: member.organizationId,
              conversationId: destination.id,
              threadId: root.id,
            },
          })
        ).status(),
      ).toBe(404),
  );
});

test("moving a DM reply into a channel thread preserves identity and enforces the destination", async ({
  actors: { owner, member, outsider },
}) => {
  const dm = await createMessaging(owner, "conversations", { kind: "dm", emails: [member.email] });
  const channel = await createMessaging(owner, "conversations", {
    kind: "channel",
    name: `move-${crypto.randomUUID()}`,
  });
  const root = await createMessaging(owner, "messages", {
    conversationId: dm.id,
    body: "Private question",
  });
  const reply = await createMessaging(member, "messages", {
    conversationId: dm.id,
    threadId: root.id,
    body: "Selected answer",
  });
  const target = await createMessaging(owner, "messages", {
    conversationId: channel.id,
    body: "Destination thread",
  });
  const input = { messageId: reply.id, conversationId: channel.id, threadId: target.id };
  await result(
    await owner.request.post("/api/v1/messaging/read", {
      headers: { origin: appOrigin },
      data: { organizationId: owner.organizationId, conversationId: dm.id, messageId: reply.id },
    }),
  );
  expect((await writeMessaging(outsider, "messages/move", input)).status()).toBe(404);
  const moved = await writeMessaging(owner, "messages/move", input);
  expect(moved.ok()).toBe(true);
  expect((await moved.json()).data).toEqual({
    conversationId: channel.id,
    threadId: target.id,
    messageIds: [reply.id],
  });
  expect((await (await location(owner, root.id)).json()).data).toEqual({
    conversationId: dm.id,
    threadId: null,
  });
  expect((await (await location(member, reply.id)).json()).data).toEqual({
    conversationId: channel.id,
    threadId: target.id,
  });
  const unread = await owner.request.get("/api/v1/messaging/unread", {
    params: { organizationId: owner.organizationId, conversationId: channel.id },
  });
  expect(await result(unread)).toEqual([]);
});
