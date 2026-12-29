import { messagingLimits } from "@substrate/contracts/messaging/input";

import { AccessDeniedError, ValidationError } from "../../../errors";
import { actors, entityGrants, member, organization, user } from "../../../schema";
import { setupDatabase } from "../../../testing/database/database";
import { connectOrganizations } from "../../../testing/messaging";
import { recordQueries } from "../../../testing/queries";
import { rejection } from "../../../testing/rejection";
import { messagingConversations, messagingParticipants } from "../schema";
import { createMessagingService } from "../service";
import { createSharingService } from "../sharing/service";
import { expect, test } from "bun:test";
import { eq, inArray } from "drizzle-orm";

const fixture = setupDatabase();

function recordedService() {
  const recording = recordQueries();
  return {
    ...recording,
    chat: createMessagingService(recording.db, {
      userId: "alice",
      organizationId: fixture.orgA,
    }),
    lookups: () =>
      recording.queries.filter(
        (query) => query.includes('"user"."email" in') && query.includes('inner join "member"'),
      ),
  };
}

test("reopening a visible DM needs one conversation lookup and no participant write", async () => {
  const { chat, queries } = recordedService();
  const input = { kind: "dm" as const, emails: ["bob@example.com"] };
  const dm = await chat.createConversation(input);
  queries.length = 0;
  expect((await chat.createConversation(input)).id).toBe(dm.id);
  expect(queries.filter((query) => query.includes('"messaging_conversations"'))).toHaveLength(1);
  expect(queries.filter((query) => query.startsWith('update "messaging_participants"'))).toEqual(
    [],
  );
});

test("the most recipients use one lookup for creation and member addition", async () => {
  const recipients = Array.from({ length: messagingLimits.recipients }, (_, index) => ({
    id: `recipient-${index}`,
    name: `Recipient ${index}`,
    email: `recipient-${index}@example.com`,
    emailVerified: true,
  }));
  await fixture.db.insert(user).values(recipients);
  await fixture.db
    .insert(member)
    .values(recipients.map(({ id }) => ({ id, userId: id, organizationId: fixture.orgA })));
  const { chat, queries, lookups } = recordedService();
  const group = await chat.createConversation({
    kind: "group",
    emails: recipients.map(({ email }) => email),
  });
  async function expectParticipants(conversationId: string) {
    const participants = await fixture.db
      .select({
        userId: actors.userId,
        organizationId: messagingParticipants.organizationId,
      })
      .from(messagingParticipants)
      .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
      .where(eq(messagingParticipants.conversationId, conversationId));
    expect(participants).toHaveLength(recipients.length + 1);
    expect(participants).toEqual(
      expect.arrayContaining([
        { userId: "alice", organizationId: fixture.orgA },
        ...recipients.map(({ id }) => ({ userId: id, organizationId: fixture.orgA })),
      ]),
    );
  }
  await expectParticipants(group.id);
  expect(lookups()).toHaveLength(1);
  const channel = await chat.createConversation({ kind: "channel", name: "partners" });
  queries.length = 0;
  expect(
    await chat.addMembers(
      channel.id,
      recipients.map(({ email }) => email),
    ),
  ).toEqual({
    added: messagingLimits.recipients,
  });
  expect(lookups()).toHaveLength(1);
  expect(queries.length).toBeLessThan(20);
  await expectParticipants(channel.id);
});

test("first-use recipients get actors in the same statements for few or many people", async () => {
  const recipients = Array.from({ length: messagingLimits.recipients }, (_, index) => ({
    id: `recipient-${index}`,
    name: `Recipient ${index}`,
    email: `recipient-${index}@example.com`,
    emailVerified: true,
  }));
  await fixture.db.insert(user).values(recipients);
  await fixture.db
    .insert(member)
    .values(recipients.map(({ id }) => ({ id, userId: id, organizationId: fixture.orgA })));
  const counts = [];
  for (const group of [recipients.slice(0, 2), recipients.slice(2)]) {
    const { chat, queries } = recordedService();
    const conversation = await chat.createConversation({
      kind: "group",
      emails: group.map(({ email }) => email),
    });
    counts.push(queries.length);
    const participants = await fixture.db
      .select({ userId: actors.userId, entityId: actors.entityId })
      .from(messagingParticipants)
      .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
      .where(eq(messagingParticipants.conversationId, conversation.id));
    expect(
      participants.map(({ userId }) => userId).sort((a, b) => String(a).localeCompare(String(b))),
    ).toEqual(["alice", ...group.map(({ id }) => id)].sort());
    const created = participants.filter(({ userId }) => userId !== "alice");
    expect(
      await fixture.db
        .select({ entityId: entityGrants.entityId, actorEntityId: entityGrants.actorEntityId })
        .from(entityGrants)
        .where(
          inArray(
            entityGrants.entityId,
            created.map(({ entityId }) => entityId),
          ),
        ),
    ).toEqual(
      expect.arrayContaining(
        created.map(({ entityId }) => ({ entityId, actorEntityId: entityId })),
      ),
    );
  }
  expect(counts[1]).toBe(counts[0]);
});

test("recipient normalization deduplicates emails and users, and a partner joins through the organization the channel is shared with", async () => {
  // Better Auth stores emails in lowercase, so only the input needs normalization.
  await fixture.db.insert(organization).values({ id: "org-0", name: "First", slug: "first" });
  await fixture.db.insert(member).values([
    { id: "bob-0", userId: "bob", organizationId: "org-0" },
    { id: "outsider-0", userId: "outsider", organizationId: "org-0" },
  ]);
  const { chat, lookups, parameters, queries } = recordedService();
  const channel = await chat.createConversation({
    kind: "channel",
    name: "Shared",
    private: true,
    emails: [" BOB@example.com ", "bob@example.com", " ALICE@example.com "],
  });
  const participants = () =>
    fixture.db
      .select({
        userId: actors.userId,
        organizationId: messagingParticipants.organizationId,
      })
      .from(messagingParticipants)
      .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
      .where(eq(messagingParticipants.conversationId, channel.id))
      .orderBy(actors.userId);
  expect(await participants()).toEqual([
    { userId: "alice", organizationId: fixture.orgA },
    { userId: "bob", organizationId: fixture.orgA },
  ]);
  expect(lookups()).toHaveLength(1);
  const lookupParameters = parameters[queries.indexOf(lookups()[0]!)];
  expect(lookupParameters?.filter((value) => value === "bob@example.com")).toHaveLength(1);
  expect(await chat.addMembers(channel.id, ["bob@example.com", " BOB@example.com "])).toEqual({
    added: 0,
  });
  await connectOrganizations(fixture.db, fixture.orgA, fixture.orgB);
  await fixture.db
    .insert(member)
    .values({ id: "bob-b", userId: "bob", organizationId: fixture.orgB });
  await createSharingService(fixture.db, {
    userId: "alice",
    organizationId: fixture.orgA,
  }).shareWithOrganization(channel.id, fixture.orgB);
  expect(await chat.addMembers(channel.id, ["bob@example.com"])).toEqual({ added: 0 });
  expect(await chat.addMembers(channel.id, [" OUTSIDE@example.com "])).toEqual({ added: 1 });
  expect((await participants()).find((row) => row.userId === "bob")).toEqual({
    userId: "bob",
    organizationId: fixture.orgA,
  });
  expect((await participants()).at(-1)).toEqual({
    userId: "outsider",
    organizationId: fixture.orgB,
  });
  expect(
    await rejection(
      createMessagingService(fixture.db, {
        userId: "outsider",
        organizationId: "org-0",
      }).listMessages(channel.id),
    ),
  ).toBeInstanceOf(AccessDeniedError);
});

test.each(["missing", "unverified", "no-membership"])(
  "%s recipients reject the entire operation",
  async (failure) => {
    if (failure === "unverified")
      await fixture.db.update(user).set({ emailVerified: false }).where(eq(user.id, "outsider"));
    if (failure === "no-membership")
      await fixture.db.delete(member).where(eq(member.userId, "outsider"));
    const { chat, lookups } = recordedService();
    const channel = await chat.createConversation({
      kind: "channel",
      name: "private",
      private: true,
    });
    const emails = [
      "bob@example.com",
      failure === "missing" ? "missing@example.com" : "outside@example.com",
    ];
    expect(await rejection(chat.createConversation({ kind: "group", emails }))).toBeInstanceOf(
      ValidationError,
    );
    expect(lookups()).toHaveLength(1);
    expect(await rejection(chat.addMembers(channel.id, emails))).toBeInstanceOf(ValidationError);
    expect(await fixture.db.select().from(messagingConversations)).toHaveLength(1);
    expect(await fixture.db.select().from(messagingParticipants)).toMatchObject([
      { actorEntityId: fixture.alice, actorType: "human" },
    ]);
  },
);

test("empty, invalid and oversized lists skip recipient lookup", async () => {
  const { chat, lookups } = recordedService();
  const channel = await chat.createConversation({ kind: "channel", name: "empty" });
  expect(await chat.addMembers(channel.id, [])).toEqual({ added: 0 });
  for (const emails of [
    ["bob@example.com", "invalid"],
    [" "],
    Array<string>(messagingLimits.recipients + 1).fill("bob@example.com"),
  ]) {
    expect(await rejection(chat.createConversation({ kind: "group", emails }))).toBeInstanceOf(
      ValidationError,
    );
    expect(await rejection(chat.addMembers(channel.id, emails))).toBeInstanceOf(ValidationError);
  }
  expect(lookups()).toEqual([]);
  expect(await fixture.db.select().from(messagingConversations)).toHaveLength(1);
  expect(await fixture.db.select().from(messagingParticipants)).toMatchObject([
    { actorEntityId: fixture.alice, actorType: "human" },
  ]);
});
