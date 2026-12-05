import { AccessDeniedError, ValidationError } from "../../../errors";
import { executionFixture } from "../../../testing/agent-work/execution";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { createMessagingService } from "../../messaging/service";
import { expect, test } from "bun:test";

const f = setupDatabase();
const { fixture } = executionFixture(f);

test("an agent settles a thread through any reply, read tools show it, and settled false reopens it", async () => {
  const { actor, human, call } = await fixture();
  const channel = await human.createConversation({ kind: "channel", name: "launch" });
  const root = await human.sendMessage(channel.id, "Move the launch to Thursday?");
  const reply = await human.sendMessage(channel.id, "Thursday it is.", root.id);
  const agent = { id: actor.entityId, name: "Research", type: "agent", kind: "agent" } as const;

  const settled = await call("settle_thread", {
    requestId: crypto.randomUUID(),
    messageId: reply.id,
  });
  expect(settled).toEqual({
    messageId: root.id,
    conversationId: channel.id,
    settled: { at: expect.any(String), by: agent },
  });
  await human.sendMessage(channel.id, "Thanks!", root.id);

  expect((await call("read_conversation", { conversationId: channel.id })).items).toMatchObject([
    { id: root.id, settled: { by: agent } },
  ]);
  expect((await call("read_thread", { messageId: reply.id })).root).toMatchObject({
    id: root.id,
    settled: { by: agent },
  });
  expect((await human.listMessages(channel.id))[0]).toMatchObject({
    settledByActorEntityId: actor.entityId,
    settledByName: "Research",
  });

  const reopened = await call("settle_thread", {
    requestId: crypto.randomUUID(),
    messageId: root.id,
    settled: false,
  });
  expect(reopened.settled).toBeNull();
  expect((await human.listMessages(channel.id))[0]).toMatchObject({ settledAt: null });
});

test("a retried settle replays its result and does not settle a thread reopened since", async () => {
  const { human, call } = await fixture();
  const channel = await human.createConversation({ kind: "channel", name: "ops" });
  const root = await human.sendMessage(channel.id, "Who owns on-call?");
  const input = { requestId: crypto.randomUUID(), messageId: root.id };
  const first = await call("settle_thread", input);
  await human.reopenMessage(root.id);

  expect(await call("settle_thread", input)).toEqual(first);
  expect((await human.listMessages(channel.id))[0]).toMatchObject({ settledAt: null });
});

test("an agent cannot settle threads its owner cannot read or threads whose root was deleted", async () => {
  const { human, call } = await fixture();
  const bob = createMessagingService(f.db, { organizationId: f.orgA, userId: "bob" });
  const hidden = await bob.createConversation({ kind: "channel", name: "secret", private: true });
  const secret = await bob.sendMessage(hidden.id, "private");
  expect(
    await rejection(
      call("settle_thread", { requestId: crypto.randomUUID(), messageId: secret.id }),
    ),
  ).toBeInstanceOf(AccessDeniedError);

  const channel = await human.createConversation({ kind: "channel", name: "drafts" });
  const root = await human.sendMessage(channel.id, "draft");
  const reply = await human.sendMessage(channel.id, "reply", root.id);
  await human.deleteMessage(root.id);
  const deleted = await rejection(
    call("settle_thread", { requestId: crypto.randomUUID(), messageId: reply.id }),
  );
  expect(deleted).toBeInstanceOf(ValidationError);
  expect(deleted).toMatchObject({ message: expect.stringContaining("deleted") });
});
