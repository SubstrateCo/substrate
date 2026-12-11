import { realtimeKeys } from "@substrate/contracts/realtime";

import { actors } from "../../../../core/actors/schema";
import { entities } from "../../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import type { RepositoryContext } from "../../../../core/repository-context";
import type { SessionIdentity } from "../../../../core/session/identity";
import {
  AccessDeniedError,
  ConflictError,
  isForeignKeyViolation,
  ValidationError,
} from "../../../../errors";
import { messageEntityReferences } from "../../../context/schema";
import { meetingCalls } from "../../../meetings/schema";
import {
  messageChangeHints,
  referenceChangeHints,
  recordChangeHints,
} from "../../../realtime/routing";
import {
  claimConversationChange,
  loadConversation,
  sharedOrganizationIds,
  visibleConversations,
} from "../../access";
import { writeMembers } from "../../conversations/members";
import { messagingThreadReadPositions } from "../../read-state/read-state.schema";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
  messagingReactions,
} from "../../schema";
import { messagingThreadFollowers } from "../../threads/following.schema";
import { and, eq, exists, inArray, isNull, not, or, sql, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

export interface ThreadTransfer {
  /** Top-level messages. Each moves with all its replies. */
  messageIds: string[];
  /** The destination channel. */
  conversationId?: string;
  threadId?: string;
}

const changed = "These messages changed. Read them again and retry.";

/**
 * Checks a move of whole threads to the top level of another channel and plans it, without
 * writing. Both channels belong to the caller's workspace, are shared with no other
 * organization, and the caller can post in both.
 */
export async function planThreadTransfer(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  move: ThreadTransfer,
) {
  const { db } = ctx;
  if (move.threadId) throw new ValidationError('Leave out threadId unless to is "thread".');
  if (!move.conversationId)
    throw new ValidationError(
      "Set conversationId to the channel to move the threads to, from list_conversations.",
    );
  const roots = [...new Set(move.messageIds)];
  const rows = await db
    .select({
      conversationId: messagingMessages.conversationId,
      threadId: messagingMessages.threadId,
      deletedAt: messagingMessages.deletedAt,
    })
    .from(messagingMessages)
    .where(inArray(messagingMessages.id, roots));
  if (rows.length !== roots.length) throw new AccessDeniedError();
  const sources = [];
  for (const id of new Set(rows.map((row) => row.conversationId)))
    sources.push(await loadConversation(db, identity, id));
  if (rows.some((row) => row.deletedAt)) throw new AccessDeniedError();
  if (sources.length > 1)
    throw new ValidationError(
      "All messages must be in one conversation. Move the threads of each conversation with its own call.",
    );
  const source = sources[0]!;
  if (rows.some((row) => row.threadId !== null))
    throw new ValidationError(
      "Only top-level messages move to another channel, and their replies move with them. Leave the replies out of messageIds.",
    );
  const destination = await loadConversation(db, identity, move.conversationId);
  if (destination.id === source.id)
    throw new ValidationError(
      'These messages are already in that channel. To move them into a thread there, use to "thread".',
    );
  if (source.kind !== "channel" || destination.kind !== "channel")
    throw new ValidationError(
      "Threads move only from one channel to another, not into or out of a direct message, group or record discussion.",
    );
  if (
    source.organizationId !== identity.organizationId ||
    destination.organizationId !== identity.organizationId
  )
    throw new ValidationError("Both channels must belong to this workspace.");
  for (const channel of [source, destination])
    if ((await sharedOrganizationIds(db, channel.id)).length)
      throw new ValidationError(
        `#${channel.name} is shared with another organization, so threads cannot move into or out of it.`,
      );

  const messages = await db
    .select({
      id: messagingMessages.id,
      author: messagingMessages.authorActorEntityId,
      settledBy: messagingMessages.settledByActorEntityId,
    })
    .from(messagingMessages)
    .where(
      and(
        eq(messagingMessages.conversationId, source.id),
        or(inArray(messagingMessages.id, roots), inArray(messagingMessages.threadId, roots)),
      ),
    );
  const messageIds = messages.map((message) => message.id);
  const [call] = await db
    .select({ id: meetingCalls.id })
    .from(meetingCalls)
    .where(
      or(
        inArray(meetingCalls.messageId, messageIds),
        inArray(meetingCalls.threadId, messageIds),
        inArray(meetingCalls.scopeThreadId, roots),
      ),
    )
    .limit(1);
  if (call)
    throw new ValidationError(
      "A call took place in one of these threads, so it cannot move to another channel. Leave it out.",
    );
  const reactors = await db
    .selectDistinct({ id: messagingReactions.actorEntityId })
    .from(messagingReactions)
    .where(
      and(
        eq(messagingReactions.conversationId, source.id),
        inArray(messagingReactions.messageId, messageIds),
      ),
    );
  const involved = new Set([
    ...messages.flatMap((message) =>
      message.settledBy ? [message.author, message.settledBy] : [message.author],
    ),
    ...reactors.map((reactor) => reactor.id),
  ]);
  const people = await db
    .select({
      entityId: messagingParticipants.actorEntityId,
      type: messagingParticipants.actorType,
      organizationId: messagingParticipants.organizationId,
    })
    .from(messagingParticipants)
    .where(
      and(
        eq(messagingParticipants.conversationId, source.id),
        inArray(messagingParticipants.actorEntityId, [...involved]),
      ),
    );
  if (people.some((person) => person.organizationId !== source.organizationId))
    throw new ValidationError(
      "Someone from another organization wrote or reacted in one of these threads, so it cannot move to another channel. Leave it out.",
    );
  return { source, destination, roots, messageIds, people };
}

/**
 * Removes follows and thread read positions of people who cannot read the destination. Agent
 * rows stay: an agent reads through its owner.
 */
async function forgetUnreadableThreads(
  db: DatabaseExecutor,
  conversationId: string,
  roots: string[],
) {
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

/**
 * Moves whole threads to the top level of another channel. Replies, reactions, files, record
 * references, read state and agent work follow the root through the foreign keys. Messages keep
 * their author and time. People in the threads who are not members of the destination become
 * former members there, which keeps authorship and grants no access. A move wakes no agent and
 * notifies no one.
 */
export async function transferThreads(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  move: ThreadTransfer,
) {
  const { db } = ctx;
  const { source, destination, roots, messageIds, people } = await planThreadTransfer(
    ctx,
    identity,
    move,
  );
  await claimConversationChange(db, destination);
  await writeMembers(db, destination.id, people, "author");
  try {
    const moved = await db
      .update(messagingMessages)
      .set({ conversationId: destination.id })
      .where(
        and(
          eq(messagingMessages.conversationId, source.id),
          inArray(messagingMessages.id, roots),
          isNull(messagingMessages.threadId),
          isNull(messagingMessages.deletedAt),
        ),
      )
      .returning({ id: messagingMessages.id });
    if (moved.length !== roots.length) throw new ConflictError(changed);
  } catch (error) {
    if (error instanceof Error && isForeignKeyViolation(error)) throw new ConflictError(changed);
    throw error;
  }
  await forgetUnreadableThreads(db, destination.id, roots);

  const referenced = await db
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
    { audience: realtimeKeys.conversation(destination.id), domain: "messaging" as const },
    ...referenceChangeHints(destination.organizationId, referenced),
    ...referenced
      .filter((record) => record.discussion)
      .flatMap((record) => recordChangeHints(destination.organizationId, record, ["discussion"])),
  ])
    ctx.effects.hint(hint);
  return { conversationId: destination.id, threadId: null, messageIds: roots };
}
