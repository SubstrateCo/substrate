import { member, messagingParticipants, user, userAgents } from "../../../schema";
import { insertAgentActor } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { createMessagingService } from "../service";
import { activeMembers, endParticipation } from "./members";
import { expect, test } from "bun:test";
import { and, eq, sql } from "drizzle-orm";

const f = setupDatabase();

test("conversation members resolve names and pictures with joins in one statement", async () => {
  await f.verifyEmails();
  const conversation = await f
    .messaging("alice")
    .createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const { db, queries } = recordQueries();
  const members = await activeMembers(db, [conversation.id], {
    userId: "alice",
    organizationId: f.orgA,
  });
  expect(
    members.get(conversation.id)?.map((row) => ({ name: row.name, image: row.image })),
  ).toEqual([
    { name: "Alice", image: null },
    { name: "Bob", image: null },
  ]);
  expect(queries).toHaveLength(1);
  expect(queries[0]).not.toMatch(/dn_user|dn_agent|picture_user|picture_agent/);
});

test("joined member metadata keeps partner pictures and other owners' agent IDs private", async () => {
  await f.verifyEmails();
  const image = `/api/v1/files/pictures/avatar/alice?v=${crypto.randomUUID()}`;
  await f.db.update(user).set({ image }).where(eq(user.id, "alice"));
  const [agent] = await f.db
    .insert(userAgents)
    .values({
      userId: "alice",
      organizationId: f.orgA,
      name: "Scout",
      instructions: "",
      avatarCode: "100000",
      harness: "opencode",
    })
    .returning();
  await insertAgentActor(f.db, { organizationId: f.orgA, userAgentId: agent!.id });
  const chat = f.messaging("alice");
  const conversation = await chat.createConversation({
    kind: "channel",
    name: "Partners",
    emails: ["outside@example.com"],
    agentIds: [agent!.id],
  });
  const own = (
    await activeMembers(f.db, [conversation.id], { userId: "alice", organizationId: f.orgA })
  ).get(conversation.id)!;
  const partner = (
    await activeMembers(f.db, [conversation.id], { userId: "outsider", organizationId: f.orgB })
  ).get(conversation.id)!;
  expect(own.find((row) => row.userId === "alice")?.image).toBe(image);
  expect(partner.find((row) => row.userId === "alice")?.image).toBeNull();
  expect(own.find((row) => row.type === "agent")).toMatchObject({
    name: "Scout",
    agentId: agent!.id,
  });
  expect(partner.find((row) => row.type === "agent")).toMatchObject({
    name: "Scout",
    agentId: null,
    image: null,
  });
});

test("the conversation list carries channel member counts, not every channel member", async () => {
  await f.verifyEmails();
  const people = Array.from({ length: 100 }, (_, index) => ({
    id: `person-${index}`,
    name: `Person ${index}`,
    email: `person-${index}@example.com`,
    emailVerified: true,
  }));
  await f.db.insert(user).values(people);
  await f.db
    .insert(member)
    .values(people.map(({ id }) => ({ id, userId: id, organizationId: f.orgA })));
  const alice = f.messaging("alice");
  const channels = [await alice.createConversation({ kind: "channel", name: "channel-0" })];
  for (let start = 0; start < people.length; start += 30)
    await alice.addMembers(
      channels[0]!.id,
      people.slice(start, start + 30).map(({ email }) => email),
    );
  for (let index = 1; index < 20; index++) {
    const channel = await alice.createConversation({ kind: "channel", name: `channel-${index}` });
    channels.push(channel);
    await f.db.execute(sql`INSERT INTO ${messagingParticipants}
        (conversation_id, organization_id, actor_entity_id, actor_type)
      SELECT ${channel.id}::uuid, organization_id, actor_entity_id, actor_type
      FROM ${messagingParticipants}
      WHERE conversation_id = ${channels[0]!.id}::uuid
      ON CONFLICT DO NOTHING`);
  }
  const recorded = recordQueries();
  const bob = createMessagingService(recorded.db, { userId: "bob", organizationId: f.orgA });
  const listed = await bob.listConversations();
  let rows = 0;
  for (const [index, query] of recorded.queries.entries())
    // SAFETY: These parameters were recorded with this exact Drizzle read query.
    rows += (await f.db.$client.unsafe(query, recorded.parameters[index] as never[])).length;
  console.log(JSON.stringify({ conversationList: { conversations: listed.length, rows } }));
  expect(listed).toHaveLength(20);
  for (const channel of listed)
    expect(channel).toMatchObject({ memberCount: 101, joined: false, members: [] });
  expect(rows).toBeLessThan(listed.length * 3 + 20);
  const everyone = await bob.listMembers(channels[3]!.id);
  expect(everyone).toHaveLength(101);
  expect(everyone.map(({ userId }) => userId)).toContain("alice");
  expect((await alice.listConversations()).every((channel) => channel.joined)).toBe(true);
});

test("an agent names its owner only while the owner is a member", async () => {
  await f.verifyEmails();
  const [agent] = await f.db
    .insert(userAgents)
    .values({
      userId: "alice",
      organizationId: f.orgA,
      name: "Scout",
      instructions: "",
      avatarCode: "100000",
      harness: "opencode",
    })
    .returning();
  await insertAgentActor(f.db, { organizationId: f.orgA, userAgentId: agent!.id });
  const conversation = await f.messaging("alice").createConversation({
    kind: "channel",
    name: "Team",
    emails: ["bob@example.com"],
    agentIds: [agent!.id],
  });
  const members = async () =>
    (await activeMembers(f.db, [conversation.id], { userId: "bob", organizationId: f.orgA })).get(
      conversation.id,
    )!;
  const before = await members();
  expect(before.find((row) => row.type === "agent")?.ownerUserId).toBe("alice");
  const alice = before.find((row) => row.userId === "alice")!;
  await endParticipation(
    f.db,
    and(
      eq(messagingParticipants.conversationId, conversation.id),
      eq(messagingParticipants.actorEntityId, alice.actorId),
    ),
  );
  expect((await members()).find((row) => row.type === "agent")).toMatchObject({
    name: "Scout",
    ownerUserId: null,
  });
});
