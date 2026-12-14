import { ensureHumanActor } from "../core/actors/provisioning/provisioning";
import { organizationPair } from "../core/connections/access";
import { organizationConnections } from "../core/connections/schema";
import { rootEntityValues } from "../core/entities/identity";
import { entities } from "../core/entities/schema";
import type { DatabaseExecutor } from "../core/executor";
import type { SessionIdentity } from "../core/session/identity";
import { messagingChannels } from "../features/messaging/channels.schema";
import { writeMembers } from "../features/messaging/conversations/members";
import { messagingConversations, messagingParticipants } from "../features/messaging/schema";
import { createMessagingService } from "../features/messaging/service";
import { messagingConnections } from "../features/messaging/sharing.schema";
import { createSharingService } from "../features/messaging/sharing/service";
import { member, user } from "../schema";
import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";

/** Resource identity for tests that insert conversation rows to exercise lower-level boundaries. */
export async function channelFixtureValues(
  db: DatabaseExecutor,
  organizationId: string,
  title: string,
  id = crypto.randomUUID(),
) {
  await db.insert(entities).values({ ...rootEntityValues(organizationId, "channel", id), title });
  await db.insert(messagingChannels).values({ organizationId, entityId: id });
  return { id, channelEntityId: id, name: null };
}

/** Connects two organizations, as accepting a connection invitation does. */
export async function connectOrganizations(db: DatabaseExecutor, a: string, b: string) {
  await db
    .insert(organizationConnections)
    .values({ ...organizationPair(a, b), approval: "active" })
    .onConflictDoUpdate({
      target: [
        organizationConnections.organizationId,
        organizationConnections.partnerOrganizationId,
      ],
      set: { approval: "active", disconnectedAt: null },
    });
}

/** The verified people behind the emails who are not members of the organization. */
async function outsiders(db: DatabaseExecutor, organizationId: string, emails: string[]) {
  if (!emails.length) return [];
  const insiders = new Set(
    (
      await db
        .select({ email: user.email })
        .from(user)
        .innerJoin(member, eq(member.userId, user.id))
        .where(and(inArray(user.email, emails), eq(member.organizationId, organizationId)))
    ).map((row) => row.email),
  );
  const people = await db
    .select({ userId: user.id, email: user.email, organizationId: member.organizationId })
    .from(user)
    .innerJoin(member, eq(member.userId, user.id))
    .where(
      and(
        inArray(
          user.email,
          emails.filter((email) => !insiders.has(email)),
        ),
        ne(member.organizationId, organizationId),
      ),
    )
    .orderBy(asc(member.organizationId));
  const first = new Map<string, (typeof people)[number]>();
  for (const person of people) if (!first.has(person.email)) first.set(person.email, person);
  return [...first.values()];
}

/**
 * Cross-organization DMs and groups come only from the earlier invitation flow. Tests that need
 * them build the rows the flow left: a limited connection, the conversation's share, and the
 * approved participant.
 */
async function attachLegacyPartners(
  db: DatabaseExecutor,
  conversation: typeof messagingConversations.$inferSelect,
  people: Awaited<ReturnType<typeof outsiders>>,
) {
  for (const person of people) {
    // Personal invitations left a limited connection unless the organizations were connected.
    await db
      .insert(organizationConnections)
      .values({
        ...organizationPair(conversation.organizationId, person.organizationId),
        approval: "limited",
      })
      .onConflictDoNothing();
    await db
      .insert(messagingConnections)
      .values({
        conversationId: conversation.id,
        hostOrganizationId: conversation.organizationId,
        organizationId: person.organizationId,
      })
      .onConflictDoUpdate({
        target: [messagingConnections.conversationId, messagingConnections.organizationId],
        set: { disconnectedAt: null },
      });
    const actor = await ensureHumanActor(db, person);
    await writeMembers(
      db,
      conversation.id,
      [{ entityId: actor.entityId, type: "human", organizationId: person.organizationId }],
      "consent",
    );
  }
}

/** Shares a channel with each outsider's organization and adds them, as the product does. */
async function addChannelPartners(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  conversation: typeof messagingConversations.$inferSelect,
  people: Awaited<ReturnType<typeof outsiders>>,
) {
  if (!people.length) return 0;
  const owner = { userId: conversation.createdBy, organizationId: conversation.organizationId };
  for (const organizationId of new Set(people.map((person) => person.organizationId))) {
    await connectOrganizations(db, conversation.organizationId, organizationId);
    const [shared] = await db
      .select()
      .from(messagingConnections)
      .where(
        and(
          eq(messagingConnections.conversationId, conversation.id),
          eq(messagingConnections.organizationId, organizationId),
          isNull(messagingConnections.disconnectedAt),
        ),
      );
    if (!shared)
      await createSharingService(db, owner).shareWithOrganization(conversation.id, organizationId);
  }
  return (
    await createMessagingService(db, scope).addMembers(
      conversation.id,
      people.map((person) => person.email),
    )
  ).added;
}

async function conversationRow(db: DatabaseExecutor, id: string) {
  const [row] = await db
    .select()
    .from(messagingConversations)
    .where(eq(messagingConversations.id, id));
  if (!row) throw new Error("Missing fixture conversation.");
  return row;
}

/** Approves the outside participants of a conversation, as joining a shared channel does. */
export async function approveFixtureParticipants(db: DatabaseExecutor, conversationId: string) {
  const conversation = await conversationRow(db, conversationId);
  const partners = await db
    .selectDistinct({ organizationId: messagingParticipants.organizationId })
    .from(messagingParticipants)
    .where(
      and(
        eq(messagingParticipants.conversationId, conversationId),
        ne(messagingParticipants.organizationId, conversation.organizationId),
      ),
    );
  for (const { organizationId } of partners) {
    await connectOrganizations(db, conversation.organizationId, organizationId);
    await db
      .insert(messagingConnections)
      .values({
        conversationId,
        hostOrganizationId: conversation.organizationId,
        organizationId,
      })
      .onConflictDoUpdate({
        target: [messagingConnections.conversationId, messagingConnections.organizationId],
        set: { disconnectedAt: null },
      });
  }
  await db
    .update(messagingParticipants)
    .set({ consentedAt: new Date() })
    .where(
      and(
        eq(messagingParticipants.conversationId, conversationId),
        ne(messagingParticipants.organizationId, conversation.organizationId),
        isNull(messagingParticipants.leftAt),
      ),
    );
}

/**
 * The messaging service, with outside people added the way each conversation kind gets them:
 * channels through organization sharing, and DMs and groups as left by the earlier invitation
 * flow.
 */
export function createAcceptedMessagingService(db: DatabaseExecutor, scope: SessionIdentity) {
  const service = createMessagingService(db, scope);
  return {
    ...service,
    async createConversation(input: Parameters<typeof service.createConversation>[0]) {
      const people = await outsiders(db, scope.organizationId, input.emails ?? []);
      const external = new Set(people.map((person) => person.email));
      const emails = input.emails?.filter((email) => !external.has(email));
      if (input.kind === "channel" && people.length) {
        const created = await service.createConversation({ ...input, emails });
        await addChannelPartners(db, scope, await conversationRow(db, created.id), people);
        return created;
      }
      if (!people.length || (input.kind !== "dm" && input.kind !== "group"))
        return service.createConversation(input);
      const [conversation] = await db
        .insert(messagingConversations)
        .values({
          organizationId: scope.organizationId,
          createdBy: scope.userId,
          kind: input.kind,
          name: input.name?.trim() || null,
          private: true,
        })
        .returning();
      const creator = await ensureHumanActor(db, scope);
      await writeMembers(
        db,
        conversation!.id,
        [{ entityId: creator.entityId, type: "human", organizationId: scope.organizationId }],
        "join",
      );
      if (emails?.length) await service.addMembers(conversation!.id, emails);
      await attachLegacyPartners(db, conversation!, people);
      const { dmKey: _key, version: _version, ...view } = conversation!;
      return view;
    },
    async addMembers(id: string, emails: string[]) {
      const conversation = await conversationRow(db, id);
      const owner =
        conversation.createdBy === scope.userId &&
        conversation.organizationId === scope.organizationId &&
        !scope.actorEntityId;
      if (!owner || (conversation.kind !== "channel" && conversation.kind !== "group"))
        return service.addMembers(id, emails);
      const people = await outsiders(db, scope.organizationId, emails);
      const external = new Set(people.map((person) => person.email));
      const own = emails.filter((email) => !external.has(email));
      let added = own.length ? (await service.addMembers(id, own)).added : 0;
      if (conversation.kind === "channel")
        added += await addChannelPartners(db, scope, conversation, people);
      else {
        await attachLegacyPartners(db, conversation, people);
        added += people.length;
      }
      return { added };
    },
  };
}
