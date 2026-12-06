import { realtimeKeys } from "@substrate/contracts/realtime";

import { commit } from "../../../core/effects";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { ensureDiscussion } from "../discussions";
import { createMessagingService } from "../service";
import { messagingThreadFollowers } from "./following.schema";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

async function privateThread() {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const channel = await alice.createConversation({
    kind: "channel",
    name: "Private",
    private: true,
  });
  const root = await alice.sendMessage(channel.id, "plan");
  return { alice, channel, root };
}

test("following a thread needs a person who sees the conversation, in their own workspace", async () => {
  const { alice, channel, root } = await privateThread();
  for (const reader of [f.messaging("bob"), f.messaging("outsider", f.orgB)]) {
    expect(await rejection(reader.threadFollowing(channel.id, root.id))).toBeInstanceOf(
      AccessDeniedError,
    );
    expect(await rejection(reader.setThreadFollowing(channel.id, root.id, true))).toBeInstanceOf(
      AccessDeniedError,
    );
  }
  expect(
    await rejection(f.messaging("outsider", f.orgA).setThreadFollowing(channel.id, root.id, true)),
  ).toBeInstanceOf(AccessDeniedError);
  const agent = await ownedAgent(f);
  await alice.addAgent(channel.id, agent.agentId);
  const asAgent = createMessagingService(f.db, {
    userId: "alice",
    organizationId: f.orgA,
    actorEntityId: agent.actorId,
  });
  expect(await rejection(asAgent.threadFollowing(channel.id, root.id))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await rejection(asAgent.setThreadFollowing(channel.id, root.id, false))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(await f.db.select().from(messagingThreadFollowers)).toEqual([]);
});

test("only a root message of the conversation, outside record discussions, can be followed", async () => {
  const { alice, channel, root } = await privateThread();
  const reply = await alice.sendMessage(channel.id, "detail", root.id);
  const other = await alice.createConversation({ kind: "channel", name: "Other", private: true });
  for (const [conversationId, threadId] of [
    [channel.id, reply.id],
    [other.id, root.id],
  ] as const)
    expect(
      await rejection(alice.setThreadFollowing(conversationId, threadId, true)),
    ).toBeInstanceOf(ValidationError);
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const discussion = await ensureDiscussion(ctx, (await recordFixtures.task(ctx)).entityId);
  const comment = await alice.sendMessage(discussion, "comment");
  expect(await rejection(alice.setThreadFollowing(discussion, comment.id, true))).toBeInstanceOf(
    ValidationError,
  );
  expect(await f.db.select().from(messagingThreadFollowers)).toEqual([]);
});

test("a follow choice is stored once per person and thread, and refreshes the person's unread state", async () => {
  const { channel, root } = await privateThread();
  const set = (following: boolean) =>
    commit(f.db, (tx) =>
      createMessagingService(tx, { userId: "alice", organizationId: f.orgA }).setThreadFollowing(
        channel.id,
        root.id,
        following,
      ),
    );
  expect(await set(false)).toMatchObject({
    result: { following: false, explicit: true },
    hints: [
      {
        audience: realtimeKeys.actor(f.orgA, f.alice),
        domain: "messaging",
        scope: "read",
        conversationId: channel.id,
        threadId: root.id,
      },
    ],
  });
  await set(true);
  expect(await f.db.select().from(messagingThreadFollowers)).toEqual([
    {
      conversationId: channel.id,
      threadId: root.id,
      organizationId: f.orgA,
      actorEntityId: f.alice,
      following: true,
    },
  ]);
  expect(await f.messaging("alice").threadFollowing(channel.id, root.id)).toEqual({
    following: true,
    explicit: true,
  });
});

test("the same follow choice again writes nothing and sends no hint", async () => {
  const { channel, root } = await privateThread();
  const set = (following: boolean) =>
    commit(f.db, (tx) =>
      createMessagingService(tx, { userId: "alice", organizationId: f.orgA }).setThreadFollowing(
        channel.id,
        root.id,
        following,
      ),
    );
  const version = async () =>
    (await f.db.execute<{ xmin: string }>(sql`SELECT xmin FROM ${messagingThreadFollowers}`))[0]
      ?.xmin;
  // A first explicit choice is written even when it matches the implicit state: it then stands.
  expect((await set(true)).hints).toHaveLength(1);
  const written = await version();
  expect(await set(true)).toEqual(
    expect.objectContaining({ result: { following: true, explicit: true }, hints: [] }),
  );
  // No new row version: the guarded update matched nothing.
  expect(await version()).toBe(written);
  expect((await set(false)).hints).toHaveLength(1);
  expect(await version()).not.toBe(written);
});
