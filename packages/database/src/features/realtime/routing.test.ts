import { realtimeKeys, type RealtimeHint } from "@substrate/contracts/realtime";

import { commit } from "../../core/effects";
import { humanAdminActors } from "../../core/organizations/roles";
import { measureDatabaseWork } from "../../measurement";
import {
  member,
  messagingConversations,
  messagingParticipants,
  user,
  userAgents,
} from "../../schema";
import { agentWorkFixture } from "../../testing/agent-work/agent-work";
import { insertAgentActor } from "../../testing/agent-work/agents";
import { threadTurn } from "../../testing/agent-work/turns";
import { setupDatabase } from "../../testing/database/database";
import { approveFixtureParticipants, channelFixtureValues } from "../../testing/messaging";
import { receivesChange } from "../../testing/realtime";
import {
  agentRefreshHints,
  conversationRemovalHints,
  invitationRefreshHints,
  profileRefreshHints,
  readerHints,
  withRemovalHints,
} from "./routing";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const fixture = setupDatabase();

test("profile changes refresh shared conversation labels across workspace boundaries without granting access", async () => {
  await fixture.db.update(user).set({ emailVerified: true });
  const [conversation] = await fixture.db
    .insert(messagingConversations)
    .values({
      organizationId: fixture.orgA,
      kind: "channel",
      private: true,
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
  await approveFixtureParticipants(fixture.db, conversation.id);
  for (const leftAt of [null, new Date()]) {
    const [internal] = await fixture.db
      .insert(messagingConversations)
      .values({ organizationId: fixture.orgA, kind: "group", createdBy: "alice" })
      .returning();
    await fixture.db.insert(messagingParticipants).values(
      [fixture.alice, fixture.bob].map((actorEntityId) => ({
        conversationId: internal!.id,
        actorEntityId,
        actorType: "human" as const,
        organizationId: fixture.orgA,
        leftAt: actorEntityId === fixture.alice ? leftAt : null,
      })),
    );
  }
  const hints = await profileRefreshHints(fixture.db, "alice");
  expect(hints).toEqual([
    { audience: realtimeKeys.user("alice"), domain: "profile" },
    { audience: realtimeKeys.organization(fixture.orgA), domain: "profile" },
    { audience: realtimeKeys.conversation(conversation.id), domain: "profile" },
  ]);
  const shared = hints[2];
  expect(
    await receivesChange(
      fixture.db,
      { userId: "outsider", organizationId: fixture.orgB },
      shared!.audience,
    ),
  ).toBe(true);
  expect(
    await receivesChange(
      fixture.db,
      { userId: "bob", organizationId: fixture.orgA },
      shared!.audience,
    ),
  ).toBe(false);
});

test("agent changes refresh the owner's agents and workspace labels without an access hint", async () => {
  const [definition] = await fixture.db
    .insert(userAgents)
    .values({
      userId: "alice",
      organizationId: fixture.orgA,
      name: "Helper",
      instructions: "",
      avatarCode: "100000",
      harness: "opencode",
    })
    .returning();
  await insertAgentActor(fixture.db, {
    organizationId: fixture.orgA,
    userAgentId: definition!.id,
  });
  expect(await agentRefreshHints(fixture.db, "alice")).toEqual([
    { audience: realtimeKeys.user("alice"), domain: "agents" },
    { audience: realtimeKeys.organization(fixture.orgA), domain: "profile" },
  ]);
});

test("invitation hints reach the workspace's admins and the verified invitee, not every member", async () => {
  await fixture.db.update(user).set({ emailVerified: true }).where(eq(user.id, "outsider"));
  const [recipient] = await fixture.db.select().from(user).where(eq(user.id, "outsider"));
  if (!recipient) throw new Error("Missing recipient");
  const admins = await humanAdminActors(fixture.db, [fixture.orgA]);
  const members = await fixture.db
    .select()
    .from(member)
    .where(eq(member.organizationId, fixture.orgA));
  // The fixture's workspace has members who are not admins; they get no hint.
  expect(admins.length).toBeLessThan(members.length);
  const toAdmins = admins.map(({ actorId }): RealtimeHint => ({
    audience: realtimeKeys.actor(fixture.orgA, actorId),
    domain: "organization",
    scope: "invitations",
  }));
  const hints = await invitationRefreshHints(fixture.db, fixture.orgA, recipient.email);
  expect(hints).toEqual([
    ...toAdmins,
    { audience: realtimeKeys.user("outsider"), domain: "organization", scope: "invitations" },
  ]);
  expect(hints.some((hint) => hint.audience[0] === "organization")).toBe(false);
  await fixture.db.update(user).set({ emailVerified: false }).where(eq(user.id, "outsider"));
  expect(await invitationRefreshHints(fixture.db, fixture.orgA, recipient.email)).toEqual(toAdmins);
});

test("an access removal rechecks the participants and leaves the workspace's lists on their own hints", async () => {
  const [conversation] = await fixture.db
    .insert(messagingConversations)
    .values({
      organizationId: fixture.orgA,
      kind: "channel",
      ...(await channelFixtureValues(fixture.db, fixture.orgA, "Partner")),
      private: false,
      createdBy: "alice",
    })
    .returning();
  await fixture.db.insert(messagingParticipants).values(
    [
      [fixture.alice, fixture.orgA],
      [fixture.outsider, fixture.orgB],
    ].map(([actorEntityId, organizationId]) => ({
      conversationId: conversation!.id,
      actorEntityId: actorEntityId!,
      actorType: "human" as const,
      organizationId: organizationId!,
    })),
  );
  const { hints } = await commit(fixture.db, (tx) =>
    withRemovalHints(tx, [conversation!], async () => {}, { domain: "access" }),
  );
  expect(hints).toHaveLength(4);
  expect(hints).toEqual(
    expect.arrayContaining([
      { audience: realtimeKeys.user("alice"), domain: "access" },
      { audience: realtimeKeys.user("outsider"), domain: "access" },
      // The host's members keep their access; only the conversation lists change.
      { audience: realtimeKeys.organization(fixture.orgA), domain: "messaging" },
      { audience: realtimeKeys.organization(fixture.orgA), domain: "context" },
    ]),
  );
});

test("deleting a private conversation hints its participants, not the workspace", async () => {
  const [group] = await fixture.db
    .insert(messagingConversations)
    .values({ organizationId: fixture.orgA, kind: "group", createdBy: "alice" })
    .returning();
  await fixture.db.insert(messagingParticipants).values(
    [fixture.alice, fixture.bob].map((actorEntityId) => ({
      conversationId: group!.id,
      actorEntityId,
      actorType: "human" as const,
      organizationId: fixture.orgA,
    })),
  );
  const hints = await conversationRemovalHints(fixture.db, [group!]);
  expect(hints).toHaveLength(4);
  expect(hints).toEqual(
    expect.arrayContaining(
      ["alice", "bob"].flatMap((userId) => [
        { audience: realtimeKeys.user(userId), domain: "messaging" },
        { audience: realtimeKeys.user(userId), domain: "context" },
      ]),
    ),
  );
  // Without the private flag the workspace may read it, as before.
  expect(
    await conversationRemovalHints(fixture.db, [{ id: group!.id, organizationId: fixture.orgA }]),
  ).toContainEqual({ audience: realtimeKeys.organization(fixture.orgA), domain: "messaging" });
});

test("reader hints name each current reader of a record in one read, not the workspace", async () => {
  const alice = fixture.forActor(fixture.alice);
  const project = await alice.projects.create({ name: "Shared" });
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: fixture.bob,
    level: "view",
  });
  const access = (audience: RealtimeHint["audience"]) => ({ audience, domain: "access" as const });
  const read = await measureDatabaseWork(() =>
    readerHints(fixture.db, fixture.orgA, project.entityId, access),
  );
  expect(read.statements).toBe(1);
  expect(read.result).toHaveLength(2);
  expect(read.result).toEqual(
    expect.arrayContaining([
      access(realtimeKeys.actor(fixture.orgA, fixture.alice)),
      access(realtimeKeys.actor(fixture.orgA, fixture.bob)),
    ]),
  );
});

test("removing a conversation with an agent request refreshes the owner's agent work", async () => {
  const { alice, dm, call } = await agentWorkFixture(fixture);
  const root = await alice.sendMessage(dm.id, "Please help");
  const removal = (id: string) =>
    conversationRemovalHints(fixture.db, [{ id, organizationId: fixture.orgA }]);
  const agentWork: RealtimeHint = {
    audience: realtimeKeys.user("alice"),
    domain: "agent-work",
    workOrganizationId: fixture.orgA,
  };
  expect(await removal(dm.id)).not.toContainEqual(agentWork);
  await call(
    "reply",
    {
      requestId: crypto.randomUUID(),
      body: "Which week?",
      ask: { question: "Which week?", options: [{ label: "This week" }, { label: "Next week" }] },
    },
    threadTurn(dm.id, root.id),
  );
  const hints = await removal(dm.id);
  expect(hints.filter((hint) => hint.domain === "agent-work")).toEqual([agentWork]);
});

test("removing only an agent refreshes its owner's requests without telling the owner they lost access", async () => {
  const { agent, alice, call } = await agentWorkFixture(fixture);
  const channel = await alice.createConversation({ kind: "channel", name: "Agent requests" });
  await alice.addAgent(channel.id, agent.agentId);
  const root = await alice.sendMessage(channel.id, "Please help");
  await call(
    "reply",
    { requestId: crypto.randomUUID(), body: "Which?", ask: { question: "Which?" } },
    threadTurn(channel.id, root.id),
  );
  const { hints } = await commit(fixture.db, (tx) =>
    withRemovalHints(
      tx,
      [{ id: channel.id, organizationId: fixture.orgA, private: false }],
      async () => {
        await tx
          .update(messagingParticipants)
          .set({ leftAt: new Date() })
          .where(
            and(
              eq(messagingParticipants.conversationId, channel.id),
              eq(messagingParticipants.actorEntityId, agent.actorId),
            ),
          );
      },
      { domain: "access", leaving: eq(messagingParticipants.actorEntityId, agent.actorId) },
    ),
  );
  expect(hints).toEqual([
    {
      audience: realtimeKeys.user("alice"),
      domain: "agent-work",
      workOrganizationId: fixture.orgA,
    },
    {
      audience: realtimeKeys.conversation(channel.id),
      domain: "messaging",
      scope: "members",
    },
  ]);
  const members = (await alice.listMembers(channel.id)).map((member) => member.actorId);
  expect(members).toContain(fixture.alice);
  expect(members).not.toContain(agent.actorId);
});

test("batched removals coalesce list refreshes, but deleted conversations retain separate removal targets", async () => {
  await fixture.verifyEmails();
  const alice = fixture.messaging("alice");
  const first = await alice.createConversation({ kind: "channel", name: "First" });
  const second = await alice.createConversation({ kind: "channel", name: "Second" });
  const conversations = [first, second].map(({ id }) => ({
    id,
    organizationId: fixture.orgA,
    private: false,
  }));
  const context = { audience: realtimeKeys.organization(fixture.orgA), domain: "context" };
  const surviving = await conversationRemovalHints(fixture.db, conversations);
  expect(surviving).toHaveLength(3);
  expect(surviving).toEqual(
    expect.arrayContaining([
      { audience: realtimeKeys.user("alice"), domain: "messaging" },
      { audience: realtimeKeys.organization(fixture.orgA), domain: "messaging" },
      context,
    ]),
  );
  const deleted = await conversationRemovalHints(fixture.db, conversations, undefined, true);
  expect(deleted).toHaveLength(5);
  expect(deleted).toEqual(
    expect.arrayContaining([
      ...conversations.flatMap(({ id }) =>
        [realtimeKeys.user("alice"), realtimeKeys.organization(fixture.orgA)].map((audience) => ({
          audience,
          domain: "messaging",
          scope: "removed",
          conversationId: id,
        })),
      ),
      context,
    ]),
  );
});
