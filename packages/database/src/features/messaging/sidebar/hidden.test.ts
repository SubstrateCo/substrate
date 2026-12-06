import { realtimeKeys } from "@substrate/contracts/realtime";

import { commit } from "../../../core/effects";
import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError } from "../../../errors";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { notifications } from "../../notifications/schema";
import { ensureDiscussion } from "../discussions";
import { createMessagingService } from "../service";
import { expect, test } from "bun:test";
import { and, eq, isNull } from "drizzle-orm";

const f = setupDatabase();

const row = async (service: ReturnType<typeof createMessagingService>, conversationId: string) =>
  (await service.listConversations()).find((item) => item.id === conversationId);

test("hiding a DM changes only the hider's sidebar and keeps every message", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  await alice.sendMessage(dm.id, "hello");

  await bob.hideConversation(dm.id, true);

  expect(await row(bob, dm.id)).toMatchObject({ joined: true, sidebarHidden: true });
  expect((await row(alice, dm.id))?.sidebarHidden).toBe(false);
  expect((await bob.listMessages(dm.id)).map((message) => message.body)).toEqual(["hello"]);
  await bob.hideConversation(dm.id, false);
  expect((await row(bob, dm.id))?.sidebarHidden).toBe(false);
});

test("a message after the hide brings the DM back, and starting the DM again does too", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  await alice.sendMessage(dm.id, "before");

  await bob.hideConversation(dm.id, true);
  await alice.sendMessage(dm.id, "after");
  expect((await row(bob, dm.id))?.sidebarHidden).toBe(false);

  await bob.hideConversation(dm.id, true);
  const reopened = await bob.createConversation({ kind: "dm", emails: ["alice@example.com"] });
  expect(reopened.id).toBe(dm.id);
  expect((await row(bob, dm.id))?.sidebarHidden).toBe(false);
});

test("hiding reads the timeline, its threads and their notifications", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await alice.sendMessage(dm.id, "topic");
  await alice.sendMessage(dm.id, "reply", root.id);
  await alice.sendMessage(dm.id, "latest");
  expect(await bob.unreadCounts()).toMatchObject([{ conversationId: dm.id }]);

  await bob.hideConversation(dm.id, true);

  expect(await bob.unreadCounts()).toEqual([]);
  expect(
    await f.db
      .select()
      .from(notifications)
      .where(and(eq(notifications.recipientActorEntityId, f.bob), isNull(notifications.readAt))),
  ).toEqual([]);
});

test("a hidden DM keeps its section for when it comes back", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const section = await alice.createSidebarSection({ name: "Clients", conversationId: dm.id });
  await alice.hideConversation(dm.id, true);
  await f.messaging("bob").sendMessage(dm.id, "back");
  expect(await row(alice, dm.id)).toMatchObject({
    sidebarHidden: false,
    sidebarSectionId: section.id,
  });
});

test("only the person's own joined DMs, groups and agent DMs can be hidden", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const channel = await alice.createConversation({ kind: "channel", name: "Ops" });
  expect(await rejection(alice.hideConversation(channel.id, true))).toBeInstanceOf(
    AccessDeniedError,
  );

  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const discussion = await ensureDiscussion(ctx, (await recordFixtures.task(ctx)).entityId);
  await alice.sendMessage(discussion, "comment");
  expect(await rejection(alice.hideConversation(discussion, true))).toBeInstanceOf(
    AccessDeniedError,
  );

  // Another organization's person is not in this DM, and a left group is no longer Bob's to hide.
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  expect(
    await rejection(f.messaging("outsider", f.orgB).hideConversation(dm.id, true)),
  ).toBeInstanceOf(AccessDeniedError);
  const group = await alice.createConversation({
    kind: "group",
    emails: ["bob@example.com", "outside@example.com"],
  });
  await bob.hideConversation(group.id, true);
  await bob.leaveConversation(group.id);
  expect(await rejection(bob.hideConversation(group.id, false))).toBeInstanceOf(AccessDeniedError);

  const agent = await ownedAgent(f);
  const agentDm = await alice.createConversation({ kind: "agent_dm", agentIds: [agent.agentId] });
  await alice.hideConversation(agentDm.id, true);
  expect((await row(alice, agentDm.id))?.sidebarHidden).toBe(true);
  const asAgent = createMessagingService(f.db, {
    userId: "alice",
    organizationId: f.orgA,
    actorEntityId: agent.actorId,
  });
  expect(await rejection(asAgent.hideConversation(agentDm.id, false))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("hiding refreshes only the person's own devices", async () => {
  await f.verifyEmails();
  const dm = await f
    .messaging("alice")
    .createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const { hints } = await commit(f.db, (tx) =>
    createMessagingService(tx, { userId: "alice", organizationId: f.orgA }).hideConversation(
      dm.id,
      true,
    ),
  );
  // The sidebar scope refreshes only the person's list and sections.
  expect(hints).toEqual([
    { audience: realtimeKeys.actor(f.orgA, f.alice), domain: "messaging", scope: "sidebar" },
  ]);
});
