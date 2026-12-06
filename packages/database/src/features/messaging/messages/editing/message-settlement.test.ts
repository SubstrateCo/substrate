import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { commit } from "../../../../core/effects";
import { AccessDeniedError, ValidationError } from "../../../../errors";
import { ownedAgent } from "../../../../testing/agent-work/agents";
import { setupDatabase } from "../../../../testing/database/database";
import { createAcceptedMessagingService } from "../../../../testing/messaging";
import { rejection } from "../../../../testing/rejection";
import { createMessagingService } from "../../service";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("settling and reopening hint the root with the settles scope", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({ kind: "channel", name: "hints" });
  const root = await alice.sendMessage(channel.id, "Done?");
  const hint: RealtimeHint = {
    audience: realtimeKeys.conversation(channel.id),
    domain: "messaging",
    scope: "settles",
    messageId: root.id,
    threadId: null,
  };
  const settle = (settled: boolean) =>
    commit(f.db, (tx) => {
      const chat = createMessagingService(tx, { userId: "alice", organizationId: f.orgA });
      return settled ? chat.settleMessage(root.id) : chat.reopenMessage(root.id);
    });
  expect((await settle(true)).hints).toEqual([hint]);
  expect((await settle(false)).hints).toEqual([hint]);
});

test("any member who can post settles a root, replies keep it settled, and reopening clears it", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const channel = await alice.createConversation({ kind: "channel", name: "launch" });
  const root = await alice.sendMessage(channel.id, "Move the launch?");
  const other = await alice.sendMessage(channel.id, "Unrelated");

  await bob.settleMessage(root.id);
  await bob.sendMessage(channel.id, "Thanks!", root.id);

  const settled = await alice.listMessages(channel.id);
  expect(settled.find((message) => message.id === root.id)).toMatchObject({
    settledAt: expect.any(Date),
    settledByName: "Bob",
    replyCount: 1,
  });
  expect(settled.find((message) => message.id === other.id)).toMatchObject({
    settledAt: null,
    settledByName: null,
  });

  await alice.reopenMessage(root.id);
  expect((await alice.listMessages(channel.id)).find((item) => item.id === root.id)).toMatchObject({
    settledAt: null,
    settledByName: null,
  });
});

test("settling a settled root keeps the first settler", async () => {
  await f.verifyEmails();
  const channel = await f.messaging("alice").createConversation({ kind: "channel", name: "ops" });
  const root = await f.messaging("alice").sendMessage(channel.id, "Who owns on-call?");
  await f.messaging("bob").settleMessage(root.id);
  await f.messaging("alice").settleMessage(root.id);
  expect((await f.messaging("alice").listMessages(channel.id))[0]).toMatchObject({
    settledByName: "Bob",
  });
});

test("thread replies and deleted roots cannot be settled", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({ kind: "channel", name: "threads" });
  const root = await alice.sendMessage(channel.id, "root");
  const reply = await alice.sendMessage(channel.id, "reply", root.id);
  expect(await rejection(alice.settleMessage(reply.id))).toBeInstanceOf(ValidationError);
  await alice.deleteMessage(root.id);
  expect(await rejection(alice.settleMessage(root.id))).toBeInstanceOf(AccessDeniedError);
});

test("people outside a private conversation and agent scopes cannot settle", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const group = await alice.createConversation({ kind: "channel", name: "secret", private: true });
  const root = await alice.sendMessage(group.id, "private");
  expect(await rejection(f.messaging("bob").settleMessage(root.id))).toBeInstanceOf(
    AccessDeniedError,
  );

  const agent = await ownedAgent(f);
  const channel = await alice.createConversation({ kind: "channel", name: "agents" });
  const human = await alice.sendMessage(channel.id, "Human text");
  const automation = createAcceptedMessagingService(f.db, {
    userId: "alice",
    organizationId: f.orgA,
    actorEntityId: agent.actorId,
  });
  expect(await rejection(automation.settleMessage(human.id))).toBeInstanceOf(AccessDeniedError);
  expect((await alice.listMessages(group.id))[0]).toMatchObject({ settledAt: null });
});
