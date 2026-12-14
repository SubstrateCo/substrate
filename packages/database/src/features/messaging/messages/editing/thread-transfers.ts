import { realtimeKeys } from "@substrate/contracts/realtime";

import { actors } from "../../../../core/actors/schema";
import { entities } from "../../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import type { RepositoryContext } from "../../../../core/repository-context";
import type { SessionIdentity } from "../../../../core/session/identity";
import { ValidationError } from "../../../../errors";
import { messageEntityReferences } from "../../../context/schema";
import { meetingCalls } from "../../../meetings/schema";
import {
  messageChangeHints,
  referenceChangeHints,
  recordChangeHints,
} from "../../../realtime/routing";
import { visibleConversations, type Conversation } from "../../access";
import { writeMembers } from "../../conversations/members";
import { messagingThreadReadPositions } from "../../read-state/read-state.schema";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
  messagingReactions,
} from "../../schema";
import { messagingConnections } from "../../sharing.schema";
import { messagingThreadFollowers } from "../../threads/following.schema";
import { and, eq, exists, inArray, isNull, ne, not, or, sql, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

/** Cross-conversation moves never cross a workspace or partner-sharing boundary. */
export async function planConversationTransfer(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  source: Conversation,
  destination: Conversation,
  messageIds: string[],
) {
  const { db } = ctx;
  if (
    source.organizationId !== identity.organizationId ||
    destination.organizationId !== identity.organizationId
  )
    throw new ValidationError("Both conversations must belong to this workspace.");
  for (const conversation of [source, destination]) {
    const [share] = await db
      .select({ id: messagingConnections.conversationId })
      .from(messagingConnections)
      .where(
        and(
          eq(messagingConnections.conversationId, conversation.id),
          isNull(messagingConnections.disconnectedAt),
        ),
      )
      .limit(1);
    if (share)
      throw new ValidationError(
        `${conversation.name ? `#${conversation.name}` : "This conversation"} is shared with another organization, so messages cannot move into or out of it.`,
      );
    const [partner] = await db
      .select({ id: messagingParticipants.actorEntityId })
      .from(messagingParticipants)
      .where(
        and(
          eq(messagingParticipants.conversationId, conversation.id),
          ne(messagingParticipants.organizationId, identity.organizationId),
        ),
      )
      .limit(1);
    if (partner)
      throw new ValidationError(
        "This conversation has participants from another organization, so messages cannot move into or out of it.",
      );
  }
  const [call] = await db
    .select({ id: meetingCalls.id })
    .from(meetingCalls)
    .where(
      or(
        inArray(meetingCalls.messageId, messageIds),
        inArray(meetingCalls.threadId, messageIds),
        inArray(meetingCalls.scopeThreadId, messageIds),
      ),
    )
    .limit(1);
  if (call)
    throw new ValidationError(
      "A call took place in one of these threads, so it cannot move to another conversation. Leave it out.",
    );
  const messages = await db
    .select({
      author: messagingMessages.authorActorEntityId,
      settledBy: messagingMessages.settledByActorEntityId,
    })
    .from(messagingMessages)
    .where(inArray(messagingMessages.id, messageIds));
  const reactors = await db
    .selectDistinct({ id: messagingReactions.actorEntityId })
    .from(messagingReactions)
    .where(inArray(messagingReactions.messageId, messageIds));
  const involved = new Set([
    ...messages.flatMap((message) =>
      message.settledBy ? [message.author, message.settledBy] : [message.author],
    ),
    ...reactors.map((reactor) => reactor.id),
  ]);
  const people = await db
    .select({
      entityId: actors.entityId,
      type: actors.type,
      organizationId: actors.organizationId,
    })
    .from(actors)
    .where(inArray(actors.entityId, [...involved]));
  if (people.some((person) => person.organizationId !== identity.organizationId))
    throw new ValidationError(
      "Someone from another organization wrote or reacted in one of these threads, so it cannot move to another conversation. Leave it out.",
    );
  return people;
}

/** Authorship rows preserve attribution, but never grant membership or access. */
export async function prepareConversationTransfer(
  ctx: RepositoryContext,
  destination: Conversation,
  people: Awaited<ReturnType<typeof planConversationTransfer>>,
) {
  await writeMembers(ctx.db, destination.id, people, "author");
}

/** Remove state held by readers who cannot open the thread at its new location. */
export async function forgetUnreadableThreads(
  db: DatabaseExecutor,
  conversationId: string,
  roots: string[],
) {
  if (!roots.length) return;
  const reader = alias(actors, "thread_state_reader");
  const readable = (actorEntityId: SQLWrapper) =>
    exists(
      db
        .select({ id: messagingConversations.id })
        .from(messagingConversations)
        .innerJoin(reader, eq(reader.entityId, actorEntityId))
        .where(
          and(
            eq(messagingConversations.id, conversationId),
            or(
              isNull(reader.userId),
              visibleConversations(db, {
                userId: reader.userId,
                organizationId: reader.organizationId,
              }),
            ),
          ),
        ),
    );
  await db
    .delete(messagingThreadFollowers)
    .where(
      and(
        inArray(messagingThreadFollowers.threadId, roots),
        not(readable(messagingThreadFollowers.actorEntityId)),
      ),
    );
  await db
    .delete(messagingThreadReadPositions)
    .where(
      and(
        inArray(messagingThreadReadPositions.threadId, roots),
        not(readable(messagingThreadReadPositions.actorEntityId)),
      ),
    );
}

/** A merged thread keeps the destination's explicit choices, not its old read cursor. */
export async function mergeThreadState(
  db: DatabaseExecutor,
  roots: string[],
  destination: { conversationId: string; threadId: string },
) {
  if (!roots.length) return;
  await db
    .insert(messagingThreadFollowers)
    .select(
      db
        .select({
          conversationId: sql<string>`${destination.conversationId}::uuid`.as("conversation_id"),
          threadId: sql<string>`${destination.threadId}::uuid`.as("thread_id"),
          organizationId: messagingThreadFollowers.organizationId,
          actorEntityId: messagingThreadFollowers.actorEntityId,
          following: sql<boolean>`bool_or(${messagingThreadFollowers.following})`.as("following"),
        })
        .from(messagingThreadFollowers)
        .where(inArray(messagingThreadFollowers.threadId, roots))
        .groupBy(messagingThreadFollowers.organizationId, messagingThreadFollowers.actorEntityId),
    )
    .onConflictDoNothing();
  await db
    .delete(messagingThreadFollowers)
    .where(inArray(messagingThreadFollowers.threadId, roots));
  await db
    .delete(messagingThreadReadPositions)
    .where(inArray(messagingThreadReadPositions.threadId, roots));
}

export async function hintMessageMove(
  ctx: RepositoryContext,
  source: Conversation,
  destination: Conversation,
  messageIds: string[],
) {
  const referenced = await ctx.db
    .select({
      entityId: messageEntityReferences.entityId,
      accessEntityId: entities.accessEntityId,
      entityType: entities.entityType,
      discussion: sql<boolean>`bool_or(${messageEntityReferences.purpose} = 'discussion')`,
    })
    .from(messageEntityReferences)
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, messageEntityReferences.organizationId),
        eq(entities.entityId, messageEntityReferences.entityId),
      ),
    )
    .where(inArray(messageEntityReferences.messageId, messageIds))
    .groupBy(messageEntityReferences.entityId, entities.accessEntityId, entities.entityType);
  for (const hint of [
    ...messageChangeHints({ conversationId: source.id, organizationId: source.organizationId }),
    ...(source.id !== destination.id
      ? [{ audience: realtimeKeys.conversation(destination.id), domain: "messaging" as const }]
      : []),
    ...referenceChangeHints(destination.organizationId, referenced),
    ...referenced
      .filter((record) => record.discussion)
      .flatMap((record) => recordChangeHints(destination.organizationId, record, ["discussion"])),
  ])
    ctx.effects.hint(hint);
}
