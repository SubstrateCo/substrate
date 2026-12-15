import type {
  conversationInput,
  messageInput,
  moveThreadInput,
} from "@substrate/contracts/messaging/input";
import type { ServiceResult } from "@substrate/contracts/result";

import { concurrently } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test, type Actor } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import type { z } from "zod";

type Mutation =
  | Omit<z.input<typeof conversationInput>, "organizationId">
  | Omit<z.input<typeof messageInput>, "organizationId">
  | Omit<z.input<typeof moveThreadInput>, "organizationId">;

const write = (actor: Actor, endpoint: string, input: Mutation) =>
  actor.request.post(`/api/v1/messaging/${endpoint}`, {
    headers: { origin: appOrigin },
    data: { organizationId: actor.organizationId, ...input },
  });

async function create(actor: Actor, endpoint: string, input: Mutation) {
  const response = await write(actor, endpoint, input);
  expect(response.ok()).toBe(true);
  const result: ServiceResult<{ id: string }> = await response.json();
  if (!result.success) throw new Error(result.error.message);
  return result.data;
}

const location = (actor: Actor, messageId: string) =>
  actor.request.get("/api/v1/context/message-location", {
    params: { organizationId: actor.organizationId, messageId },
  });

test("thread moves need post access to both channels and stay in the workspace", async ({
  actors: { owner, member, outsider },
}) => {
  const source = await create(owner, "conversations", {
    kind: "channel",
    name: `move-source-${crypto.randomUUID()}`,
  });
  const destination = await create(owner, "conversations", {
    kind: "channel",
    private: true,
    name: `move-destination-${crypto.randomUUID()}`,
  });
  const root = await create(member, "messages", { conversationId: source.id, body: "Question" });
  const reply = await create(owner, "messages", {
    conversationId: source.id,
    body: "Answer",
    threadId: root.id,
  });
  const move = { messageId: root.id, conversationId: destination.id };
  await concurrently(
    // The member cannot read the private destination; the outsider reads neither channel.
    async () => expect((await write(member, "messages/move", move)).status()).toBe(404),
    async () => expect((await write(outsider, "messages/move", move)).status()).toBe(404),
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
          await write(owner, "messages/move", {
            messageId: reply.id,
            conversationId: destination.id,
            threadId: root.id,
          })
        ).status(),
      ).toBe(400),
  );

  const moved = await write(owner, "messages/move", move);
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
  const dm = await create(owner, "conversations", { kind: "dm", emails: [member.email] });
  const channel = await create(owner, "conversations", {
    kind: "channel",
    name: `move-${crypto.randomUUID()}`,
  });
  const root = await create(owner, "messages", { conversationId: dm.id, body: "Private question" });
  const reply = await create(member, "messages", {
    conversationId: dm.id,
    threadId: root.id,
    body: "Selected answer",
  });
  const target = await create(owner, "messages", {
    conversationId: channel.id,
    body: "Destination thread",
  });
  const input = { messageId: reply.id, conversationId: channel.id, threadId: target.id };
  expect((await write(outsider, "messages/move", input)).status()).toBe(404);
  const moved = await write(owner, "messages/move", input);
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
});
