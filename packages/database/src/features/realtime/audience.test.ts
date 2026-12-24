import { realtimeKeys } from "@substrate/contracts/realtime";

import { ensureHumanActor } from "../../core/actors/provisioning/provisioning";
import * as schema from "../../schema";
import {
  actors,
  entities,
  member,
  messagingConnections,
  messagingConversations,
  messagingParticipants,
  user,
} from "../../schema";
import { insertAgentActor } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { approveFixtureParticipants, channelFixtureValues } from "../../testing/messaging";
import { recordQueries } from "../../testing/queries";
import { receivesChange } from "../../testing/realtime";
import { audienceRecipients, resolveReceiver, resolveReceivers } from "./audience";
import { beforeEach, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";

const fixture = setupDatabase();
beforeEach(async () => {
  await fixture.db.update(user).set({ emailVerified: true });
});
const alice = { userId: "alice", organizationId: "org-a" };
const bob = { userId: "bob", organizationId: "org-a" };
const external = { userId: "outsider", organizationId: "org-b" };

test("a private shared channel needs a participant in the viewer workspace; a public one reaches the whole shared workspace", async () => {
  for (const privateChannel of [true, false]) {
    const [conversation] = await fixture.db
      .insert(messagingConversations)
      .values({
        organizationId: fixture.orgA,
        kind: "channel",
        private: privateChannel,
        createdBy: "alice",
        ...(await channelFixtureValues(fixture.db, fixture.orgA, "Partner")),
      })
      .returning();
    if (!conversation) throw new Error("Missing conversation");
    await fixture.db.insert(messagingParticipants).values([
      {
        conversationId: conversation.id,
        actorEntityId: fixture.alice,
        actorType: "human",
        organizationId: fixture.orgA,
      },
      {
        conversationId: conversation.id,
        actorEntityId: fixture.outsider,
        actorType: "human",
        organizationId: fixture.orgB,
      },
    ]);
    const audience = realtimeKeys.conversation(conversation.id);
    await approveFixtureParticipants(fixture.db, conversation.id);
    expect(await receivesChange(fixture.db, external, audience)).toBe(true);
    expect(await receivesChange(fixture.db, alice, audience)).toBe(true);
    expect(await receivesChange(fixture.db, bob, audience)).toBe(!privateChannel);
    expect(
      await receivesChange(fixture.db, { ...external, organizationId: fixture.orgA }, audience),
    ).toBe(false);
    await fixture.db
      .update(messagingParticipants)
      .set({ leftAt: new Date() })
      .where(eq(messagingParticipants.actorEntityId, fixture.outsider));
    expect(await receivesChange(fixture.db, external, audience)).toBe(!privateChannel);
    await fixture.db
      .update(messagingConnections)
      .set({ disconnectedAt: new Date() })
      .where(eq(messagingConnections.conversationId, conversation.id));
    expect(await receivesChange(fixture.db, external, audience)).toBe(false);
  }
});

test("a public shared channel's audience reaches the shared workspace in one statement", async () => {
  const [conversation] = await fixture.db
    .insert(messagingConversations)
    .values({
      organizationId: fixture.orgA,
      kind: "channel",
      private: false,
      createdBy: "alice",
      ...(await channelFixtureValues(fixture.db, fixture.orgA, "Open")),
    })
    .returning();
  if (!conversation) throw new Error("Missing conversation");
  await fixture.db.insert(messagingParticipants).values([
    {
      conversationId: conversation.id,
      actorEntityId: fixture.alice,
      actorType: "human",
      organizationId: fixture.orgA,
    },
    {
      conversationId: conversation.id,
      actorEntityId: fixture.outsider,
      actorType: "human",
      organizationId: fixture.orgB,
    },
  ]);
  await approveFixtureParticipants(fixture.db, conversation.id);
  // Only the share with organization B, not a membership, lets the outsider receive it.
  await fixture.db
    .update(messagingParticipants)
    .set({ leftAt: new Date() })
    .where(eq(messagingParticipants.actorEntityId, fixture.outsider));
  const { db, queries } = recordQueries();
  const receives = await audienceRecipients(db, realtimeKeys.conversation(conversation.id));
  expect(queries).toHaveLength(1);
  const receivers = await Promise.all(
    [alice, bob, external].map((identity) => resolveReceiver(fixture.db, identity)),
  );
  expect(receivers.map((receiver) => receives(receiver!))).toEqual([true, true, true]);
});

test("actor notifications, organization and user audiences do not cross identity or workspace", async () => {
  const audience = realtimeKeys.actor(fixture.orgA, fixture.alice);
  expect(await receivesChange(fixture.db, alice, audience)).toBe(true);
  expect(await receivesChange(fixture.db, bob, audience)).toBe(false);
  expect(await receivesChange(fixture.db, external, audience)).toBe(false);
  expect(
    await receivesChange(fixture.db, alice, realtimeKeys.actor(fixture.orgB, fixture.alice)),
  ).toBe(false);
  expect(await receivesChange(fixture.db, alice, realtimeKeys.organization(fixture.orgB))).toBe(
    false,
  );
  expect(
    await receivesChange(
      fixture.db,
      { ...alice, organizationId: null },
      realtimeKeys.user("alice"),
    ),
  ).toBe(true);
  expect(await receivesChange(fixture.db, bob, realtimeKeys.user("alice"))).toBe(false);
});

test("a partner with membership in both organizations receives private channel events only in its participant workspace", async () => {
  await fixture.db.insert(member).values({
    id: "outsider-a",
    userId: "outsider",
    organizationId: fixture.orgA,
  });
  await ensureHumanActor(fixture.db, {
    userId: "outsider",
    organizationId: fixture.orgA,
  });
  const [conversation] = await fixture.db
    .insert(messagingConversations)
    .values({
      organizationId: fixture.orgA,
      kind: "channel",
      private: true,
      createdBy: "alice",
      ...(await channelFixtureValues(fixture.db, fixture.orgA, "Partner workspace boundary")),
    })
    .returning();
  if (!conversation) throw new Error("Missing conversation");
  await fixture.db.insert(messagingParticipants).values([
    {
      conversationId: conversation.id,
      actorEntityId: fixture.alice,
      actorType: "human",
      organizationId: fixture.orgA,
    },
    {
      conversationId: conversation.id,
      actorEntityId: fixture.outsider,
      actorType: "human",
      organizationId: fixture.orgB,
    },
  ]);
  const audience = realtimeKeys.conversation(conversation.id);
  await approveFixtureParticipants(fixture.db, conversation.id);
  expect(await receivesChange(fixture.db, external, audience)).toBe(true);
  expect(
    await receivesChange(fixture.db, { ...external, organizationId: fixture.orgA }, audience),
  ).toBe(false);
});

test("a delivery resolves the receiver once and checks only conversation audiences in SQL", async () => {
  const [conversation] = await fixture.db
    .insert(messagingConversations)
    .values({
      organizationId: fixture.orgA,
      kind: "channel",
      createdBy: "alice",
      ...(await channelFixtureValues(fixture.db, fixture.orgA, "Counted")),
    })
    .returning();
  if (!conversation) throw new Error("Missing conversation");
  await fixture.db.insert(messagingParticipants).values({
    conversationId: conversation.id,
    actorEntityId: fixture.alice,
    actorType: "human",
    organizationId: fixture.orgA,
  });
  const statements: string[] = [];
  const db = drizzle(fixture.db.$client, {
    logger: { logQuery: (query) => statements.push(query) },
  });
  const counts: Record<string, number> = {};
  for (const audience of [
    realtimeKeys.organization(fixture.orgA),
    realtimeKeys.actor(fixture.orgA, fixture.alice),
    realtimeKeys.conversation(conversation.id),
  ]) {
    statements.length = 0;
    const receiver = await resolveReceiver(db, alice);
    expect<object | null>(receiver).toEqual({ ...alice, actorId: fixture.alice });
    expect((await audienceRecipients(db, audience))(receiver!)).toBe(true);
    counts[audience[0]] = statements.length;
  }
  expect(counts).toEqual({ organization: 1, actor: 1, conversation: 2 });
});

test("a conversation audience resolves in one statement for every receiver, and agent rows grant nothing", async () => {
  const [conversation] = await fixture.db
    .insert(messagingConversations)
    .values({
      organizationId: fixture.orgA,
      kind: "group",
      private: true,
      createdBy: "alice",
    })
    .returning();
  if (!conversation) throw new Error("Missing conversation");
  const [definition] = await fixture.db
    .insert(schema.userAgents)
    .values({
      userId: "bob",
      organizationId: fixture.orgA,
      name: "Helper",
      instructions: "",
      avatarCode: "100000",
      harness: "opencode",
    })
    .returning();
  const agent = await insertAgentActor(fixture.db, {
    organizationId: fixture.orgA,
    userAgentId: definition!.id,
  });
  await fixture.db.insert(messagingParticipants).values([
    {
      conversationId: conversation.id,
      actorEntityId: fixture.alice,
      actorType: "human",
      organizationId: fixture.orgA,
    },
    {
      conversationId: conversation.id,
      actorEntityId: fixture.outsider,
      actorType: "human",
      organizationId: fixture.orgB,
    },
    {
      conversationId: conversation.id,
      actorEntityId: agent.entityId,
      actorType: "agent",
      organizationId: fixture.orgA,
    },
  ]);
  const { db, queries } = recordQueries();
  await approveFixtureParticipants(fixture.db, conversation.id);
  const receives = await audienceRecipients(db, realtimeKeys.conversation(conversation.id));
  expect(queries).toHaveLength(1);
  const receivers = await Promise.all(
    [alice, bob, external].map((identity) => resolveReceiver(fixture.db, identity)),
  );
  expect(receivers.map((receiver) => receives(receiver!))).toEqual([true, false, true]);
  expect(receives({ ...receivers[2]!, organizationId: fixture.orgA })).toBe(false);
  expect(receives({ ...receivers[0]!, organizationId: null, actorId: null })).toBe(false);
  expect(queries).toHaveLength(1);
  expect(
    (await audienceRecipients(db, realtimeKeys.conversation(crypto.randomUUID())))(receivers[0]!),
  ).toBe(false);
});

test("workspace projects, tasks and discussions reach internal members only", async () => {
  const repos = fixture.forActor(fixture.alice);
  const project = await repos.projects.create({ name: "Shared", audience: "workspace_view" });
  const task = await repos.tasks.create({ projectEntityId: project.entityId, title: "Plan" });
  const discussion = await repos.tasks.ensureDiscussion(task.entityId);
  const receivers = await Promise.all(
    [alice, bob, external].map((identity) => resolveReceiver(fixture.db, identity)),
  );
  for (const audience of [
    realtimeKeys.entity(fixture.orgA, project.entityId),
    realtimeKeys.entity(fixture.orgA, task.entityId),
    realtimeKeys.conversation(discussion),
  ]) {
    const receives = await audienceRecipients(fixture.db, audience);
    expect(receivers.map((receiver) => receives(receiver!))).toEqual([true, true, false]);
  }
});

test("a project audience reaches only grantees in one statement, not uninvited admins", async () => {
  const project = await fixture.forActor(fixture.alice).projects.create({ name: "Private" });
  const task = await fixture
    .forActor(fixture.alice)
    .tasks.create({ projectEntityId: project.entityId, title: "Hidden" });
  const carol = { userId: "carol", organizationId: fixture.orgA };
  await fixture.db.insert(user).values({
    id: "carol",
    name: "Carol",
    email: "carol@example.com",
    emailVerified: true,
  });
  await fixture.db
    .insert(member)
    .values({ id: "carol-a", userId: "carol", organizationId: fixture.orgA, role: "admin" });
  await ensureHumanActor(fixture.db, carol);
  const { db, queries } = recordQueries();
  const receivers = await Promise.all(
    [alice, bob, carol, external].map((identity) => resolveReceiver(fixture.db, identity)),
  );
  for (const audience of [
    realtimeKeys.entity(fixture.orgA, project.entityId),
    realtimeKeys.entity(fixture.orgA, task.entityId),
  ]) {
    queries.length = 0;
    const receives = await audienceRecipients(db, audience);
    expect(queries).toHaveLength(1);
    expect(receivers.map((receiver) => receives(receiver!))).toEqual([true, false, false, false]);
  }
  await fixture.forActor(fixture.alice).permissions.grant({
    entityId: project.entityId,
    actorEntityId: fixture.bob,
    level: "view",
  });
  const granted = await audienceRecipients(
    fixture.db,
    realtimeKeys.entity(fixture.orgA, project.entityId),
  );
  expect(granted(receivers[1]!)).toBe(true);
  expect(
    (await audienceRecipients(fixture.db, realtimeKeys.entity(fixture.orgB, project.entityId)))(
      receivers[0]!,
    ),
  ).toBe(false);
});

test("a task discussion reaches the people who can view the task, once for everyone, and participant rows grant nothing", async () => {
  const project = await fixture.forActor(fixture.alice).projects.create({ name: "Discussed" });
  const task = await fixture
    .forActor(fixture.alice)
    .tasks.create({ projectEntityId: project.entityId, title: "Discuss" });
  const id = await fixture.forActor(fixture.alice).tasks.ensureDiscussion(task.entityId);
  const carol = { userId: "carol", organizationId: fixture.orgA };
  await fixture.db.insert(user).values({
    id: "carol",
    name: "Carol",
    email: "carol@example.com",
    emailVerified: true,
  });
  await fixture.db
    .insert(member)
    .values({ id: "carol-a", userId: "carol", organizationId: fixture.orgA, role: "admin" });
  await ensureHumanActor(fixture.db, carol);
  await fixture.db.insert(messagingParticipants).values({
    conversationId: id,
    actorEntityId: fixture.bob,
    actorType: "human",
    organizationId: fixture.orgA,
  });
  const receivers = await Promise.all(
    [alice, bob, carol, external].map((identity) => resolveReceiver(fixture.db, identity)),
  );
  const audience = realtimeKeys.conversation(id);
  const { db, queries } = recordQueries();
  const receives = await audienceRecipients(db, audience);
  expect(queries).toHaveLength(2);
  expect(receivers.map((receiver) => receives(receiver!))).toEqual([true, false, false, false]);
  await fixture.forActor(fixture.alice).permissions.grant({
    entityId: project.entityId,
    actorEntityId: fixture.bob,
    level: "view",
  });
  const granted = await audienceRecipients(fixture.db, audience);
  expect(receivers.map((receiver) => granted(receiver!))).toEqual([true, true, false, false]);
  await fixture.db
    .update(schema.organizationApps)
    .set({ enabled: false })
    .where(
      and(
        eq(schema.organizationApps.organizationId, fixture.orgA),
        eq(schema.organizationApps.appId, "tasks"),
      ),
    );
  const disabled = await audienceRecipients(fixture.db, audience);
  expect(receivers.map((receiver) => disabled(receiver!))).toEqual([false, false, false, false]);
});

test("a contact audience reaches every member, like contact access", async () => {
  const contact = await fixture.forActor(fixture.alice).contacts.create({ displayName: "Shared" });
  const receivers = await Promise.all(
    [alice, bob, external].map((identity) => resolveReceiver(fixture.db, identity)),
  );
  const receives = await audienceRecipients(
    fixture.db,
    realtimeKeys.entity(fixture.orgA, contact.entityId),
  );
  expect(receivers.map((receiver) => receives(receiver!))).toEqual([true, true, false]);
});

async function returnedRows(recorded: ReturnType<typeof recordQueries>) {
  let rows = 0;
  // Replay the exact read statements to count the rows each one transferred.
  for (const [index, query] of recorded.queries.entries())
    // SAFETY: These parameters were recorded with this exact read query.
    rows += (await fixture.db.$client.unsafe(query, recorded.parameters[index] as never[])).length;
  return rows;
}

async function addMembers(count: number) {
  const ids = Array.from({ length: count }, (_, index) => `member-${index}`);
  await fixture.db
    .insert(user)
    .values(ids.map((id) => ({ id, name: id, email: `${id}@example.com`, emailVerified: true })));
  await fixture.db
    .insert(member)
    .values(ids.map((id) => ({ id, userId: id, organizationId: fixture.orgA })));
  for (const userId of ids)
    await ensureHumanActor(fixture.db, { userId, organizationId: fixture.orgA });
}

test("an entity audience reads only its connected candidates, with the same access", async () => {
  await addMembers(40);
  const contact = await fixture.forActor(fixture.alice).contacts.create({ displayName: "Shared" });
  const audience = realtimeKeys.entity(fixture.orgA, contact.entityId);
  const candidates = (await resolveReceivers(fixture.db, [alice, external])).map((r) => r!);
  const everyone = recordQueries();
  const unfiltered = await audienceRecipients(everyone.db, audience);
  const connected = recordQueries();
  const receives = await audienceRecipients(connected.db, audience, candidates);
  const decisions = candidates.map(receives);
  expect(decisions).toEqual(candidates.map(unfiltered));
  expect(decisions).toEqual([true, false]);
  expect(await returnedRows(everyone)).toBe(42);
  expect(await returnedRows(connected)).toBe(1);
  const elsewhere = recordQueries();
  expect((await audienceRecipients(elsewhere.db, audience, [candidates[1]!]))(candidates[1]!)).toBe(
    false,
  );
  expect(elsewhere.queries).toEqual([]);
});

test("a record discussion audience reads only its connected candidates, with the same access", async () => {
  await addMembers(10);
  const project = await fixture.forActor(fixture.alice).projects.create({ name: "Discussed" });
  const task = await fixture
    .forActor(fixture.alice)
    .tasks.create({ projectEntityId: project.entityId, title: "Discuss" });
  const id = await fixture.forActor(fixture.alice).tasks.ensureDiscussion(task.entityId);
  for (let index = 0; index < 10; index++)
    await fixture.forActor(fixture.alice).permissions.grant({
      entityId: project.entityId,
      actorEntityId: (await resolveReceiver(fixture.db, {
        userId: `member-${index}`,
        organizationId: fixture.orgA,
      }))!.actorId!,
      level: "view",
    });
  const audience = realtimeKeys.conversation(id);
  const candidates = (await resolveReceivers(fixture.db, [bob, external, alice])).map((r) => r!);
  const everyone = recordQueries();
  const unfiltered = await audienceRecipients(everyone.db, audience);
  const connected = recordQueries();
  const receives = await audienceRecipients(connected.db, audience, candidates);
  const decisions = candidates.map(receives);
  expect(decisions).toEqual(candidates.map(unfiltered));
  expect(decisions).toEqual([false, false, true]);
  // The conversation row, then its readers: 11 people can view the task, 1 of them is connected.
  expect(await returnedRows(everyone)).toBe(1 + 11);
  expect(await returnedRows(connected)).toBe(1 + 1);
});

test("a channel audience reads only the participant rows of its connected candidates", async () => {
  const [conversation] = await fixture.db
    .insert(messagingConversations)
    .values({
      organizationId: fixture.orgA,
      kind: "channel",
      private: true,
      createdBy: "alice",
      ...(await channelFixtureValues(fixture.db, fixture.orgA, "Big")),
    })
    .returning();
  await addMembers(20);
  const members = await resolveReceivers(
    fixture.db,
    Array.from({ length: 20 }, (_, index) => ({
      userId: `member-${index}`,
      organizationId: fixture.orgA,
    })),
  );
  await fixture.db.insert(messagingParticipants).values(
    [fixture.alice, ...members.map((m) => m!.actorId!)].map((actorEntityId) => ({
      conversationId: conversation!.id,
      actorEntityId,
      actorType: "human" as const,
      organizationId: fixture.orgA,
    })),
  );
  await approveFixtureParticipants(fixture.db, conversation!.id);
  const audience = realtimeKeys.conversation(conversation!.id);
  const candidates = (await resolveReceivers(fixture.db, [alice, bob])).map((r) => r!);
  const everyone = recordQueries();
  const unfiltered = await audienceRecipients(everyone.db, audience);
  const connected = recordQueries();
  const receives = await audienceRecipients(connected.db, audience, candidates);
  const decisions = candidates.map(receives);
  expect(decisions).toEqual(candidates.map(unfiltered));
  expect(decisions).toEqual([true, false]);
  expect(await returnedRows(everyone)).toBe(21);
  expect(await returnedRows(connected)).toBe(1);
});

test("an entity audience reaches no one once the entity is deleted", async () => {
  const project = await fixture.forActor(fixture.alice).projects.create({ name: "Gone" });
  await fixture.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, project.entityId));
  const receiver = await resolveReceiver(fixture.db, alice);
  const receives = await audienceRecipients(
    fixture.db,
    realtimeKeys.entity(fixture.orgA, project.entityId),
  );
  expect(receives(receiver!)).toBe(false);
});

test("batched receivers match single resolution for mixed identities in constant statements", async () => {
  await fixture.db.insert(member).values({
    id: "outsider-a",
    userId: "outsider",
    organizationId: fixture.orgA,
  });
  const partner = await ensureHumanActor(fixture.db, {
    userId: "outsider",
    organizationId: fixture.orgA,
  });
  await fixture.db.insert(user).values([
    { id: "carol", name: "Carol", email: "carol@example.com", emailVerified: false },
    { id: "dave", name: "Dave", email: "dave@example.com", emailVerified: true },
  ]);
  await fixture.db.insert(member).values([
    { id: "carol-a", userId: "carol", organizationId: fixture.orgA },
    { id: "dave-a", userId: "dave", organizationId: fixture.orgA },
  ]);
  await ensureHumanActor(fixture.db, { userId: "carol", organizationId: fixture.orgA });
  await ensureHumanActor(fixture.db, { userId: "dave", organizationId: fixture.orgA });
  await fixture.db.delete(member).where(eq(member.id, "dave-a"));
  await fixture.db
    .update(actors)
    .set({ disabledAt: new Date() })
    .where(eq(actors.entityId, partner.entityId));
  const identities = [
    alice,
    bob,
    external,
    alice,
    { userId: "alice", organizationId: fixture.orgB },
    { userId: "outsider", organizationId: fixture.orgA },
    { userId: "carol", organizationId: fixture.orgA },
    { userId: "carol", organizationId: null },
    { userId: "dave", organizationId: fixture.orgA },
    { userId: "dave", organizationId: null },
    { userId: "alice", organizationId: null },
    { userId: "missing", organizationId: null },
    { userId: "missing", organizationId: fixture.orgA },
    { userId: "org-a", organizationId: "alice" },
  ];
  const singles: Awaited<ReturnType<typeof resolveReceiver>>[] = [];
  for (const identity of identities) singles.push(await resolveReceiver(fixture.db, identity));
  expect(singles.map((receiver) => receiver?.actorId ?? receiver?.userId ?? null)).toEqual([
    fixture.alice,
    fixture.bob,
    fixture.outsider,
    fixture.alice,
    null,
    null,
    null,
    null,
    null,
    "dave",
    "alice",
    null,
    null,
    null,
  ]);
  const counts = [];
  for (const batch of [identities.slice(0, 2).concat(identities.slice(9, 10)), identities]) {
    const { db, queries } = recordQueries();
    const batched = await resolveReceivers(db, batch);
    counts.push(queries.length);
    expect(batched).toEqual(batch.map((identity) => singles[identities.indexOf(identity)] ?? null));
  }
  expect(counts).toEqual([2, 2]);
  expect(await resolveReceivers(fixture.db, [])).toEqual([]);
});

test("disabled, deleted, revoked and unverified viewers lose scoped delivery", async () => {
  const audience = realtimeKeys.organization(fixture.orgA);
  const notificationAudience = realtimeKeys.actor(fixture.orgA, fixture.alice);
  expect(await receivesChange(fixture.db, alice, audience)).toBe(true);
  expect(await receivesChange(fixture.db, alice, notificationAudience)).toBe(true);
  await fixture.db
    .update(actors)
    .set({ disabledAt: new Date() })
    .where(eq(actors.entityId, fixture.alice));
  expect(await receivesChange(fixture.db, alice, audience)).toBe(false);
  expect(await receivesChange(fixture.db, alice, notificationAudience)).toBe(false);
  await fixture.db
    .update(actors)
    .set({ disabledAt: null })
    .where(eq(actors.entityId, fixture.alice));
  await fixture.db
    .update(entities)
    .set({ deletedAt: new Date() })
    .where(eq(entities.entityId, fixture.alice));
  expect(await receivesChange(fixture.db, alice, audience)).toBe(false);
  expect(await receivesChange(fixture.db, alice, notificationAudience)).toBe(false);
  await fixture.db
    .update(entities)
    .set({ deletedAt: null })
    .where(eq(entities.entityId, fixture.alice));
  await fixture.db.update(user).set({ emailVerified: false }).where(eq(user.id, "alice"));
  expect(await receivesChange(fixture.db, alice, audience)).toBe(false);
  expect(await receivesChange(fixture.db, alice, notificationAudience)).toBe(false);
  await fixture.db.update(user).set({ emailVerified: true }).where(eq(user.id, "alice"));
  await fixture.db.delete(member).where(eq(member.id, "alice-a"));
  expect(await receivesChange(fixture.db, alice, audience)).toBe(false);
  expect(await receivesChange(fixture.db, alice, notificationAudience)).toBe(false);
});

test("a locked workspace loses scoped delivery while its verified account connection remains", async () => {
  await fixture.db.insert(schema.organizationBilling).values({
    organizationId: fixture.orgA,
    trialEndsAt: new Date(0),
  });
  const account = { userId: "alice", organizationId: null };
  const receivers = await resolveReceivers(fixture.db, [alice, account, external]);
  expect(receivers[0]).toBeNull();
  expect(receivers[1]).toMatchObject({ userId: "alice", organizationId: null, actorId: null });
  expect(receivers[2]).not.toBeNull();
  expect(await receivesChange(fixture.db, alice, realtimeKeys.organization(fixture.orgA))).toBe(
    false,
  );
  expect(await receivesChange(fixture.db, account, realtimeKeys.user("alice"))).toBe(true);
  expect(await receivesChange(fixture.db, account, realtimeKeys.organization(fixture.orgA))).toBe(
    false,
  );
});
