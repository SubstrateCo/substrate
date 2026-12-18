import type { ActorType } from "@substrate/contracts/records";

import { joinedActorAvatar, joinedActorProvider } from "../../../core/actors/avatar";
import {
  joinActorProfile,
  joinedActorName,
  joinedActorPicture,
} from "../../../core/actors/joined-profile";
import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { user } from "../../../core/authentication/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { member } from "../../../core/organizations/schema";
import { entityGrants } from "../../../core/permissions/schema";
import type { SessionIdentity } from "../../../core/session/identity";
import { ValidationError } from "../../../errors";
import { revokeMeetingParticipation } from "../../meetings/repository";
import { approvedParticipant, denyDeletedConversation, type Conversation } from "../access";
import { messagingConversations, messagingParticipants } from "../schema";
import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";

export interface MemberActor {
  entityId: string;
  type: ActorType;
  /** The member's own organization. */
  organizationId: string;
}
type MemberChange = "join" | "leave" | "author" | "consent";

/**
 * - join: adds or restores members, and returns only the rows that changed. A person from another
 *   organization reaches a conversation only through a channel shared with their organization, so
 *   joining records that organization's approval as their consent.
 * - leave: records a departure. A public channel member may never have posted, so the row may
 *   not exist yet.
 * - author: an agent's post records authorship, but never changes membership. Only its owner
 *   adds or removes it.
 * - consent: a person from a partner organization joins a channel shared with it, approved by
 *   that organization's connection. Returns only the rows that changed.
 */
export async function writeMembers(
  db: DatabaseExecutor,
  conversationId: string,
  members: MemberActor[],
  change: MemberChange,
) {
  if (!members.length) return [];
  try {
    const changed = await upsertMembers(db, conversationId, members, change);
    if (change === "leave")
      for (const actor of changed)
        await revokeMeetingParticipation(db, actor.actorEntityId, conversationId);
    return changed;
  } catch (error) {
    if (error instanceof Error) denyDeletedConversation(error);
    throw error;
  }
}

async function upsertMembers(
  db: DatabaseExecutor,
  conversationId: string,
  members: MemberActor[],
  change: MemberChange,
) {
  const now = new Date();
  const partnerConsent = (actor: MemberActor) =>
    sql<Date | null>`case when ${actor.organizationId}::text = (
      select ${messagingConversations.organizationId} from ${messagingConversations}
      where ${messagingConversations.id} = ${conversationId}
    ) then null else now() end`;
  const consentFor = (actor: MemberActor) => {
    if (change === "consent") return now;
    if (change === "join" && actor.type === "human") return partnerConsent(actor);
    return null;
  };
  const insert = db.insert(messagingParticipants).values(
    members.map((actor) => ({
      conversationId,
      organizationId: actor.organizationId,
      actorEntityId: actor.entityId,
      actorType: actor.type,
      leftAt: change === "leave" || change === "author" ? now : null,
      consentedAt: consentFor(actor),
    })),
  );
  const target = [messagingParticipants.conversationId, messagingParticipants.actorEntityId];
  const excludedConsent = sql`excluded.consented_at`;
  switch (change) {
    case "join":
      return insert
        .onConflictDoUpdate({
          target,
          set: { leftAt: null, consentedAt: excludedConsent },
          setWhere: or(
            isNotNull(messagingParticipants.leftAt),
            and(isNull(messagingParticipants.consentedAt), sql`${excludedConsent} is not null`),
          ),
        })
        .returning();
    case "leave":
      return insert.onConflictDoUpdate({ target, set: { leftAt: now } }).returning();
    case "consent":
      return insert
        .onConflictDoUpdate({
          target,
          set: { leftAt: null, consentedAt: now },
          setWhere: or(
            isNotNull(messagingParticipants.leftAt),
            isNull(messagingParticipants.consentedAt),
          ),
        })
        .returning();
    case "author":
      return insert.onConflictDoNothing().returning();
  }
}

/** Ends the matching participations and clears their consent. Rejoining needs new consent. */
export async function endParticipation(db: DatabaseExecutor, condition: SQL | undefined) {
  const ended = await db
    .update(messagingParticipants)
    .set({ leftAt: new Date(), consentedAt: null })
    .where(condition)
    .returning();
  for (const participant of ended)
    await revokeMeetingParticipation(db, participant.actorEntityId, participant.conversationId);
  return ended;
}

/**
 * Live, approved members by conversation. `agentId` is set only for the viewer's own agents;
 * `ownerUserId` names an agent's owner only while that owner is a member too.
 * Pass `visible` only when the viewer sees every conversation: it shows the pictures of members
 * from other workspaces, which the viewer may see through the shared conversation.
 */
export async function activeMembers(
  db: DatabaseExecutor,
  conversationIds: string[],
  scope: SessionIdentity,
  visible = false,
  /** Channels list only their agents; their people load on demand. */
  channelAgentsOnly = false,
) {
  const name = joinedActorName();
  const rows = conversationIds.length
    ? await joinActorProfile(
        db
          .select({
            conversationId: messagingParticipants.conversationId,
            actorId: actors.entityId,
            type: actors.type,
            userId: actors.userId,
            agentId: sql<
              string | null
            >`case when ${userAgents.userId} = ${scope.userId} then ${userAgents.id} end`,
            ownerUserId: sql<string | null>`${userAgents.userId}`,
            name,
            image: joinedActorPicture(actors, visible ? sql`true` : undefined),
            avatar: joinedActorAvatar(),
            provider: joinedActorProvider(),
            organizationId: messagingParticipants.organizationId,
          })
          .from(messagingParticipants)
          .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
          .$dynamic(),
        scope.organizationId,
      )
        .innerJoin(
          messagingConversations,
          eq(messagingConversations.id, messagingParticipants.conversationId),
        )
        .where(
          and(
            inArray(messagingParticipants.conversationId, conversationIds),
            isNull(messagingParticipants.leftAt),
            approvedParticipant(db),
            channelAgentsOnly
              ? or(ne(messagingConversations.kind, "channel"), eq(actors.type, "agent"))
              : undefined,
          ),
        )
        .orderBy(asc(actors.type), name, asc(actors.entityId))
    : [];
  const byConversation = new Map<string, typeof rows>();
  for (const row of rows) {
    const group = byConversation.get(row.conversationId) ?? [];
    group.push(row);
    byConversation.set(row.conversationId, group);
  }
  for (const [conversationId, group] of byConversation) {
    const people = new Set(group.map((row) => row.userId));
    byConversation.set(
      conversationId,
      group.map((row) =>
        row.ownerUserId && !people.has(row.ownerUserId) ? { ...row, ownerUserId: null } : row,
      ),
    );
  }
  return byConversation;
}

/** Live, approved member counts by conversation, and whether the user is one of them. */
export async function memberCounts(
  db: DatabaseExecutor,
  conversationIds: string[],
  userId: string,
) {
  const rows = conversationIds.length
    ? await db
        .select({
          conversationId: messagingParticipants.conversationId,
          count: sql<number>`count(*)::int`,
          joined: sql<boolean>`coalesce(bool_or(${actors.userId} = ${userId}), false)`,
        })
        .from(messagingParticipants)
        .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
        .innerJoin(
          messagingConversations,
          eq(messagingConversations.id, messagingParticipants.conversationId),
        )
        .where(
          and(
            inArray(messagingParticipants.conversationId, conversationIds),
            isNull(messagingParticipants.leftAt),
            approvedParticipant(db),
          ),
        )
        .groupBy(messagingParticipants.conversationId)
    : [];
  return new Map(rows.map(({ conversationId, ...row }) => [conversationId, row]));
}

/** Whether another live, approved person is a member. Agents cannot own conversations. */
export async function hasOtherPerson(db: DatabaseExecutor, conversationId: string, userId: string) {
  const [other] = await db
    .select({ id: messagingParticipants.actorEntityId })
    .from(messagingParticipants)
    .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
    .innerJoin(
      messagingConversations,
      eq(messagingConversations.id, messagingParticipants.conversationId),
    )
    .where(
      and(
        eq(messagingParticipants.conversationId, conversationId),
        isNull(messagingParticipants.leftAt),
        isNotNull(actors.userId),
        ne(actors.userId, userId),
        approvedParticipant(db),
      ),
    )
    .limit(1);
  return !!other;
}

/** The new owner must be a current member with a verified account and live host membership. */
export async function setOwner(db: DatabaseExecutor, conversation: Conversation, userId: string) {
  const [candidate] = await db
    .select({ userId: user.id, actorEntityId: actors.entityId })
    .from(messagingParticipants)
    .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
    .innerJoin(user, and(eq(user.id, actors.userId), eq(user.emailVerified, true)))
    .innerJoin(
      member,
      and(
        eq(member.userId, user.id),
        eq(member.organizationId, messagingParticipants.organizationId),
      ),
    )
    .where(
      and(
        eq(messagingParticipants.conversationId, conversation.id),
        eq(actors.userId, userId),
        eq(messagingParticipants.organizationId, conversation.organizationId),
        isNull(messagingParticipants.leftAt),
      ),
    );
  if (!candidate) throw new ValidationError("The new owner must be a current member.");
  await db
    .update(messagingConversations)
    .set({ createdBy: userId })
    .where(eq(messagingConversations.id, conversation.id));
  if (conversation.channelEntityId) {
    await db
      .delete(entityGrants)
      .where(
        and(
          eq(entityGrants.organizationId, conversation.organizationId),
          eq(entityGrants.entityId, conversation.channelEntityId),
        ),
      );
    await db.insert(entityGrants).values({
      organizationId: conversation.organizationId,
      entityId: conversation.channelEntityId,
      actorEntityId: candidate.actorEntityId,
      level: "owner",
    });
  }
}
