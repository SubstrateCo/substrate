import { activeActorCondition } from "../../core/actors/access";
import { actors } from "../../core/actors/schema";
import { userAgents } from "../../core/actors/user-agents.schema";
import { connectedOrganizations } from "../../core/connections/access";
import { organizationConnections } from "../../core/connections/schema";
import { entities } from "../../core/entities/schema";
import type { DatabaseExecutor } from "../../core/executor";
import { member } from "../../core/organizations/schema";
import {
  entityReaders,
  precomputedEntityReadable,
  readableCondition,
  type PrecomputedAccessColumns,
} from "../../core/permissions/visibility";
import type { SessionIdentity } from "../../core/session/identity";
import {
  AccessDeniedError,
  ConflictError,
  isForeignKeyViolation,
  ValidationError,
} from "../../errors";
import { messageEntityReferences } from "../context/schema";
import { channelArchivedAt, conversationName } from "./channel-record";
import { messagingConversations, messagingMessages, messagingParticipants } from "./schema";
import { messagingConnections } from "./sharing.schema";
import {
  and,
  eq,
  exists,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  or,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

export function approvedParticipant(
  db: DatabaseExecutor,
  conversation: typeof messagingConversations = messagingConversations,
) {
  const ownerParticipant = alias(messagingParticipants, "sharing_owner_participant");
  const participantAgent = alias(actors, "sharing_participant_agent");
  const ownerActor = alias(actors, "sharing_owner_actor");
  const consentingHuman = exists(
    db
      .select({ id: actors.entityId })
      .from(actors)
      .innerJoin(
        member,
        and(eq(member.userId, actors.userId), eq(member.organizationId, actors.organizationId)),
      )
      .where(
        and(
          eq(actors.entityId, messagingParticipants.actorEntityId),
          lte(member.createdAt, messagingParticipants.consentedAt),
        ),
      ),
  );
  const consentingOwner = exists(
    db
      .select({ id: ownerParticipant.actorEntityId })
      .from(participantAgent)
      .innerJoin(userAgents, eq(userAgents.id, participantAgent.userAgentId))
      .innerJoin(
        ownerActor,
        and(
          eq(ownerActor.userId, userAgents.userId),
          eq(ownerActor.organizationId, messagingParticipants.organizationId),
          eq(ownerActor.type, "human"),
        ),
      )
      .innerJoin(
        ownerParticipant,
        and(
          eq(ownerParticipant.actorEntityId, ownerActor.entityId),
          eq(ownerParticipant.conversationId, messagingParticipants.conversationId),
        ),
      )
      .innerJoin(
        member,
        and(
          eq(member.userId, ownerActor.userId),
          eq(member.organizationId, ownerActor.organizationId),
        ),
      )
      .where(
        and(
          eq(participantAgent.entityId, messagingParticipants.actorEntityId),
          isNull(ownerParticipant.leftAt),
          isNotNull(ownerParticipant.consentedAt),
          lte(member.createdAt, ownerParticipant.consentedAt),
        ),
      ),
  );
  return or(
    eq(messagingParticipants.organizationId, conversation.organizationId),
    and(
      or(
        and(isNotNull(messagingParticipants.consentedAt), consentingHuman),
        and(eq(messagingParticipants.actorType, "agent"), consentingOwner),
      ),
      exists(
        db
          .select({ id: messagingConnections.conversationId })
          .from(messagingConnections)
          .innerJoin(
            organizationConnections,
            connectedOrganizations(
              conversation.organizationId,
              messagingConnections.organizationId,
              false,
            ),
          )
          .where(
            and(
              eq(messagingConnections.conversationId, messagingParticipants.conversationId),
              eq(messagingConnections.organizationId, messagingParticipants.organizationId),
              isNull(messagingConnections.disconnectedAt),
            ),
          ),
      ),
    ),
  );
}

/** The conversation is a public channel, which its own workspace sees. */
export function publicChannel(
  conversation: typeof messagingConversations = messagingConversations,
) {
  return sql<boolean>`(${eq(conversation.kind, "channel")} and ${eq(conversation.private, false)})`;
}

/** The conversation is shared with the organization, and the two organizations are connected. */
function sharedWithOrganization(
  db: DatabaseExecutor,
  organizationId: string | SQLWrapper,
  conversation: typeof messagingConversations = messagingConversations,
) {
  return exists(
    db
      .select({ id: messagingConnections.conversationId })
      .from(messagingConnections)
      .innerJoin(
        organizationConnections,
        connectedOrganizations(conversation.organizationId, messagingConnections.organizationId),
      )
      .where(
        and(
          eq(messagingConnections.conversationId, conversation.id),
          eq(messagingConnections.organizationId, organizationId),
          isNull(messagingConnections.disconnectedAt),
        ),
      ),
  );
}

/** The connected organizations a conversation is shared with. */
export async function sharedOrganizationIds(db: DatabaseExecutor, conversationId: string) {
  const rows = await sharedOrganizations(db, conversationId);
  return rows.map((row) => row.organizationId);
}

function sharedOrganizations(db: DatabaseExecutor, conversationId: string) {
  return db
    .select({ organizationId: messagingConnections.organizationId })
    .from(messagingConnections)
    .innerJoin(
      organizationConnections,
      connectedOrganizations(
        messagingConnections.hostOrganizationId,
        messagingConnections.organizationId,
      ),
    )
    .where(
      and(
        eq(messagingConnections.conversationId, conversationId),
        isNull(messagingConnections.disconnectedAt),
      ),
    );
}

/** A public channel is open to its own workspace and to each connected workspace it is shared with. */
function openPublicChannel(db: DatabaseExecutor, organizationId: string | SQLWrapper) {
  return and(
    publicChannel(),
    or(
      eq(messagingConversations.organizationId, organizationId),
      sharedWithOrganization(db, organizationId),
    ),
  );
}

/**
 * The participant row is live and approved, so the conversation is visible in the participant's
 * workspace. `conversation` is the participant's conversation row, or its alias.
 */
export function liveApprovedParticipant(
  db: DatabaseExecutor,
  conversation: typeof messagingConversations = messagingConversations,
) {
  return and(isNull(messagingParticipants.leftAt), approvedParticipant(db, conversation));
}

/**
 * The live, approved participants of one conversation, as a CTE that runs once. Join it only
 * where the viewer already sees the conversation.
 */
export function liveParticipants(db: DatabaseExecutor, conversationId: string) {
  return db.$with("live_participants").as(
    db
      .select({ actorEntityId: messagingParticipants.actorEntityId })
      .from(messagingParticipants)
      .innerJoin(
        messagingConversations,
        eq(messagingConversations.id, messagingParticipants.conversationId),
      )
      .where(
        and(eq(messagingParticipants.conversationId, conversationId), liveApprovedParticipant(db)),
      ),
  );
}

/** The viewer sees a conversation in which the person is a live, approved participant. */
export function sharesConversation(
  db: DatabaseExecutor,
  viewer: { userId: string; organizationId: string },
  personUserId: string,
) {
  return exists(
    db
      .select({ id: messagingParticipants.conversationId })
      .from(messagingParticipants)
      .innerJoin(
        actors,
        and(
          eq(actors.entityId, messagingParticipants.actorEntityId),
          eq(actors.userId, personUserId),
          eq(actors.type, "human"),
        ),
      )
      .innerJoin(
        messagingConversations,
        eq(messagingConversations.id, messagingParticipants.conversationId),
      )
      .where(and(liveApprovedParticipant(db), visibleConversations(db, viewer))),
  );
}

/** The message in that conversation, when the reader sees the joined conversation. */
export function visibleMessage(
  db: DatabaseExecutor,
  scope: Parameters<typeof visibleConversations>[1],
  conversationId: string,
  messageId: string,
) {
  return and(
    eq(messagingMessages.id, messageId),
    eq(messagingMessages.conversationId, conversationId),
    visibleConversations(db, scope),
  );
}

const participantActor = alias(actors, "participant_actor");

export function visibleConversations(
  db: DatabaseExecutor,
  scope: {
    userId: string | SQLWrapper;
    organizationId: string | SQLWrapper;
    actorEntityId?: string;
  },
) {
  const directParticipant = alias(messagingParticipants, "agent_dm_viewer");
  return and(
    or(
      ne(messagingConversations.kind, "agent_dm"),
      and(
        eq(messagingConversations.organizationId, scope.organizationId),
        eq(messagingConversations.createdBy, scope.userId),
        scope.actorEntityId
          ? exists(
              db
                .select({ id: directParticipant.actorEntityId })
                .from(directParticipant)
                .where(
                  and(
                    eq(directParticipant.conversationId, messagingConversations.id),
                    eq(directParticipant.actorEntityId, scope.actorEntityId),
                    isNull(directParticipant.leftAt),
                  ),
                ),
            )
          : undefined,
      ),
    ),
    or(
      discussionAccess(db, scope),
      and(
        isNull(messagingConversations.subjectEntityId),
        or(
          openPublicChannel(db, scope.organizationId),
          inArray(
            messagingConversations.id,
            db
              .select({ id: messagingParticipants.conversationId })
              .from(messagingParticipants)
              .innerJoin(
                participantActor,
                and(
                  eq(participantActor.entityId, messagingParticipants.actorEntityId),
                  eq(participantActor.userId, scope.userId),
                  eq(participantActor.organizationId, scope.organizationId),
                  eq(participantActor.type, "human"),
                ),
              )
              .innerJoin(
                messagingConversations,
                eq(messagingConversations.id, messagingParticipants.conversationId),
              )
              .where(
                and(
                  eq(messagingParticipants.organizationId, scope.organizationId),
                  liveApprovedParticipant(db),
                ),
              ),
          ),
        ),
      ),
    ),
  );
}

/**
 * Visibility predicate for a non-discussion conversation (`subject_entity_id IS NULL`) when the
 * viewer is a human session whose own `messaging_participants` row is already joined.
 * Equivalent to `and(liveApprovedParticipant(db), visibleConversations(db, scope),
 * isNull(messagingConversations.subjectEntityId))` without planning unused discussion access
 * subplans or re-scanning `messaging_participants`.
 */
export function visibleParticipantConversation(
  db: DatabaseExecutor,
  scope: { userId: string | SQLWrapper; organizationId: string | SQLWrapper },
  conversation: typeof messagingConversations = messagingConversations,
) {
  return and(
    liveApprovedParticipant(db, conversation),
    eq(messagingParticipants.organizationId, scope.organizationId),
    isNull(conversation.subjectEntityId),
    or(
      ne(conversation.kind, "agent_dm"),
      and(
        eq(conversation.organizationId, scope.organizationId),
        eq(conversation.createdBy, scope.userId),
      ),
    ),
  );
}

/**
 * Conversation visibility predicate reusing precomputed viewer/workspace access, disabled-app CTEs,
 * and an already-joined live `messaging_participants` row for the viewer's human actor.
 * Equivalent to `visibleConversations` without repeating correlated actor/member/app subqueries.
 */
export function precomputedConversationVisible(
  access: PrecomputedAccessColumns & {
    userId: string | SQLWrapper;
    memberCreatedAt: SQLWrapper;
    ownParticipant: {
      conversationId: SQLWrapper;
      organizationId: SQLWrapper;
      consentedAt: SQLWrapper;
    };
    agentActorEntityId?: string;
  },
  conversation: typeof messagingConversations = messagingConversations,
) {
  const agentParticipantCheck = access.agentActorEntityId
    ? sql`AND EXISTS (
        SELECT 1 FROM ${messagingParticipants} agent_dm_viewer
        WHERE agent_dm_viewer.conversation_id = ${conversation.id}
          AND agent_dm_viewer.actor_entity_id = ${access.agentActorEntityId}::uuid
          AND agent_dm_viewer.left_at IS NULL
      )`
    : sql``;
  return sql`(
    (${conversation.kind} <> 'agent_dm' OR (
      ${conversation.organizationId} = ${access.organizationId}
      AND ${conversation.createdBy} = ${access.userId}
      ${agentParticipantCheck}
    ))
    AND (
      (${conversation.subjectEntityId} IS NOT NULL
        AND ${conversation.organizationId} = ${access.organizationId}
        AND ${access.isMember}
        AND ${precomputedEntityReadable(access, conversation.subjectEntityId, "view")})
      OR (${conversation.subjectEntityId} IS NULL AND (
        (${conversation.kind} = 'channel' AND ${conversation.private} = false AND (
          ${conversation.organizationId} = ${access.organizationId}
          OR EXISTS (
            SELECT 1 FROM ${messagingConnections}
            JOIN ${organizationConnections}
              ON ${connectedOrganizations(conversation.organizationId, messagingConnections.organizationId, true)}
            WHERE ${messagingConnections.conversationId} = ${conversation.id}
              AND ${messagingConnections.organizationId} = ${access.organizationId}
              AND ${messagingConnections.disconnectedAt} IS NULL
          )
        ))
        OR (${access.ownParticipant.conversationId} IS NOT NULL
          AND ${access.ownParticipant.organizationId} = ${access.organizationId}
          AND (
            ${access.ownParticipant.organizationId} = ${conversation.organizationId}
            OR (${access.ownParticipant.consentedAt} IS NOT NULL
              AND ${access.memberCreatedAt} <= ${access.ownParticipant.consentedAt}
              AND EXISTS (
                SELECT 1 FROM ${messagingConnections}
                JOIN ${organizationConnections}
                  ON ${connectedOrganizations(conversation.organizationId, messagingConnections.organizationId, false)}
                WHERE ${messagingConnections.conversationId} = ${access.ownParticipant.conversationId}
                  AND ${messagingConnections.organizationId} = ${access.ownParticipant.organizationId}
                  AND ${messagingConnections.disconnectedAt} IS NULL
              ))
          ))
      ))
    )
  )`;
}

/** A person reads a record's discussion when they can read the record. Agents never do here. */
function discussionAccess(
  db: DatabaseExecutor,
  scope: { userId: string | SQLWrapper; organizationId: string | SQLWrapper },
) {
  const viewer = alias(actors, "discussion_viewer");
  const viewerEntity = alias(entities, "discussion_viewer_entity");
  return and(
    isNotNull(messagingConversations.subjectEntityId),
    eq(messagingConversations.organizationId, scope.organizationId),
    exists(
      db
        .select({ id: viewer.entityId })
        .from(viewer)
        .innerJoin(
          viewerEntity,
          and(
            eq(viewerEntity.entityId, viewer.entityId),
            eq(viewerEntity.organizationId, viewer.organizationId),
          ),
        )
        .where(
          and(
            eq(viewer.organizationId, scope.organizationId),
            eq(viewer.userId, scope.userId),
            eq(viewer.type, "human"),
            activeActorCondition(viewer),
            isNull(viewerEntity.deletedAt),
            readableCondition(
              { organizationId: scope.organizationId, actorEntityId: viewer.entityId },
              messagingConversations.subjectEntityId,
            ),
          ),
        ),
    ),
  );
}

/**
 * The set form of visibleConversations for one conversation: the workspaces that see it as a
 * public channel, and the people who see it, as user and organization pairs. A record discussion's
 * readers are the people who can view the record, computed once with entityReaders, not once per
 * person. Agent rows never grant access. A missing conversation has no readers. With
 * `actorIds`, only those human actors can be readers.
 */
export async function conversationReaders(
  db: DatabaseExecutor,
  conversationId: string,
  actorIds?: readonly string[],
): Promise<{ publicIn: string[]; readers: { userId: string; organizationId: string }[] }> {
  const candidate = (actorEntityId: SQLWrapper) =>
    actorIds && sql`${actorEntityId} = ANY(${sql.param(actorIds)}::uuid[])`;
  const rows = await db
    .select({
      organizationId: messagingConversations.organizationId,
      subjectEntityId: messagingConversations.subjectEntityId,
      publicChannel: publicChannel(),
      // Not correlated with the row, so PostgreSQL reads it once for the statement.
      sharedIn: sql<
        string[]
      >`CASE WHEN ${publicChannel()} THEN ARRAY${sharedOrganizations(db, conversationId)} ELSE '{}'::text[] END`,
      userId: actors.userId,
      participantOrganizationId: messagingParticipants.organizationId,
    })
    .from(messagingConversations)
    .leftJoin(
      messagingParticipants,
      and(
        eq(messagingParticipants.conversationId, messagingConversations.id),
        isNull(messagingConversations.subjectEntityId),
        liveApprovedParticipant(db),
        candidate(messagingParticipants.actorEntityId),
      ),
    )
    .leftJoin(
      actors,
      and(
        eq(actors.entityId, messagingParticipants.actorEntityId),
        eq(actors.organizationId, messagingParticipants.organizationId),
        eq(actors.type, "human"),
      ),
    )
    .where(eq(messagingConversations.id, conversationId));
  const [conversation] = rows;
  if (!conversation) return { publicIn: [], readers: [] };
  if (!conversation.subjectEntityId)
    return {
      publicIn: conversation.publicChannel
        ? [conversation.organizationId, ...conversation.sharedIn]
        : [],
      readers: rows.flatMap(({ userId, participantOrganizationId: organizationId }) =>
        userId && organizationId ? [{ userId, organizationId }] : [],
      ),
    };
  const readers = await db
    .select({ userId: actors.userId, organizationId: actors.organizationId })
    .from(actors)
    .innerJoin(
      entities,
      and(
        eq(entities.entityId, actors.entityId),
        eq(entities.organizationId, actors.organizationId),
      ),
    )
    .where(
      and(
        eq(actors.organizationId, conversation.organizationId),
        isNull(entities.deletedAt),
        candidate(actors.entityId),
        sql`${actors.entityId} IN (${entityReaders(conversation.organizationId, conversation.subjectEntityId)})`,
      ),
    );
  return {
    publicIn: [],
    readers: readers.flatMap(({ userId, organizationId }) =>
      userId ? [{ userId, organizationId }] : [],
    ),
  };
}

/** A subquery of the IDs of the conversations the scope can see. */
export function visibleConversationIds(
  db: DatabaseExecutor,
  scope: { userId: string; organizationId: string; actorEntityId?: string },
) {
  return db
    .select({ id: messagingConversations.id })
    .from(messagingConversations)
    .where(visibleConversations(db, scope));
}

/**
 * An active person who can see the outer `messaging_conversations` row, in the viewer's
 * organization or a live, approved conversation participant. `entity` is the actor's entity row.
 */
export function mentionablePerson(
  db: DatabaseExecutor,
  organizationId: string,
  { actor = actors, entity = entities }: { actor?: typeof actors; entity?: typeof entities } = {},
) {
  return and(
    or(
      eq(actor.organizationId, organizationId),
      exists(
        db
          .select({ id: messagingParticipants.actorEntityId })
          .from(messagingParticipants)
          .where(
            and(
              eq(messagingParticipants.conversationId, messagingConversations.id),
              eq(messagingParticipants.actorEntityId, actor.entityId),
              liveApprovedParticipant(db),
            ),
          ),
      ),
    ),
    isNotNull(actor.userId),
    activeActorCondition(actor),
    isNull(entity.deletedAt),
    visibleConversations(db, { userId: actor.userId, organizationId: actor.organizationId }),
  );
}

/**
 * A live, active agent member of the conversation. Agent rows never grant access; callers add
 * the owner when only the owner may address the agent. `actor` is the participant's actor.
 * `conversationId` is an ID or an outer conversation column.
 */
export function liveAgentMember(
  conversationId: string | SQLWrapper,
  {
    participant = messagingParticipants,
    actor = actors,
  }: { participant?: typeof messagingParticipants; actor?: typeof actors } = {},
) {
  return and(
    eq(participant.conversationId, conversationId),
    eq(participant.actorType, "agent"),
    isNull(participant.leftAt),
    activeActorCondition(actor),
  );
}

/** Posting joins that thread for routing, not the channel or its access grants. */
export function threadAgentParticipant(
  message: Pick<
    typeof messagingMessages.$inferSelect,
    "id" | "conversationId" | "threadId" | "createdAt"
  >,
) {
  const rootId = message.threadId ?? message.id;
  return and(
    eq(messagingParticipants.conversationId, message.conversationId),
    eq(messagingParticipants.actorType, "agent"),
    or(
      isNull(messagingParticipants.leftAt),
      sql`exists (
        select 1 from ${messagingMessages} thread_author
        where thread_author.conversation_id = ${message.conversationId}
          and thread_author.author_actor_entity_id = ${messagingParticipants.actorEntityId}
          and (thread_author.thread_id = ${rootId} or thread_author.id = ${rootId})
          and thread_author.deleted_at is null
          and thread_author.created_at <= ${message.createdAt.toISOString()}::timestamptz
      )`,
    ),
  );
}

/** Replies point to roots: a thread is a root message of this conversation. */
export const threadRoot = (conversationId: string, threadId: string) =>
  and(
    eq(messagingMessages.conversationId, conversationId),
    eq(messagingMessages.id, threadId),
    isNull(messagingMessages.threadId),
  );

export const threadRootError = "Thread must be a root message in this conversation.";

export async function requireThreadRoot(
  db: DatabaseExecutor,
  conversationId: string,
  threadId: string,
) {
  const [root] = await db
    .select({ id: messagingMessages.id })
    .from(messagingMessages)
    .where(threadRoot(conversationId, threadId));
  if (!root) throw new ValidationError(threadRootError);
}

export type Conversation = typeof messagingConversations.$inferSelect & {
  archivedAt?: Date | null;
  hasThreadDiscussions?: boolean;
};

/** Read with the conversation, so unrelated message writes need no extra lookup. */
export function hasThreadDiscussions() {
  return sql<boolean>`EXISTS (
    SELECT 1 FROM ${messageEntityReferences} r
    WHERE r.conversation_id = ${messagingConversations.id} AND r.purpose = 'discussion'
  )`;
}
/** Reads a conversation by ID. The caller authorizes. */
async function conversationRow(db: DatabaseExecutor, id: string): Promise<Conversation> {
  const [row] = await db
    .select({
      ...getTableColumns(messagingConversations),
      name: conversationName(),
      archivedAt: channelArchivedAt(),
    })
    .from(messagingConversations)
    .where(eq(messagingConversations.id, id));
  if (!row) throw new AccessDeniedError();
  return row;
}

/**
 * Claims the next version of a conversation for a membership, ownership, sharing or lifecycle
 * change. Such changes run one at a time: when another one committed since `conversation` was
 * read, this one fails with a conflict. Read the state the change depends on after the claim.
 * The caller authorizes.
 */
export async function claimConversationChange(
  db: DatabaseExecutor,
  conversation: ConversationVersion,
): Promise<Conversation> {
  const [claimed] = await db
    .update(messagingConversations)
    .set({ version: sql`${messagingConversations.version} + 1` })
    .where(
      and(
        eq(messagingConversations.id, conversation.id),
        eq(messagingConversations.version, conversation.version),
      ),
    )
    .returning({
      ...getTableColumns(messagingConversations),
      name: conversationName(),
      archivedAt: channelArchivedAt(),
    });
  if (claimed) return claimed;
  await conversationRow(db, conversation.id);
  throw new ConflictError("This conversation changed. Try again.");
}

type ConversationVersion = Pick<Conversation, "id" | "version">;

/** Reads a conversation by ID and claims its next version. The caller authorizes. */
export async function claimConversation(db: DatabaseExecutor, id: string) {
  return claimConversationChange(db, await conversationRow(db, id));
}

/** Serialize new channel activity against lifecycle changes without making other posts stale. */
export async function guardConversationWrite(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  conversation: ConversationVersion,
) {
  const [guarded] = await db
    .update(messagingConversations)
    .set({ version: sql`${messagingConversations.version}` })
    .where(
      and(
        eq(messagingConversations.id, conversation.id),
        eq(messagingConversations.version, conversation.version),
      ),
    )
    .returning({ id: messagingConversations.id });
  if (!guarded) {
    await loadConversation(db, scope, conversation.id);
    throw new ConflictError("The channel changed. Try again.");
  }
}

// PostgreSQL keeps the first 63 bytes of a constraint name.
const conversationForeignKeys = [
  "messaging_participants_conversation_id_messaging_conversations_id_fk",
  "messaging_read_positions_conversation_id_messaging_conversations_id_fk",
  "messaging_messages_conversation_id_messaging_conversations_id_fk",
].map((name) => name.slice(0, 63));

/** Denies a write whose conversation was deleted during the call, as a read would. */
export function denyDeletedConversation(error: Error): never {
  if (conversationForeignKeys.some((name) => isForeignKeyViolation(error, name)))
    throw new AccessDeniedError();
  throw error;
}

/**
 * Loads a conversation the scope can see. It takes no lock: a write that overlaps a removal or
 * a disconnect may commit. Foreign keys stop writes to a deleted conversation.
 */
export async function loadConversation(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  id: string,
): Promise<Conversation> {
  const [conversation] = await db
    .select({
      ...getTableColumns(messagingConversations),
      name: conversationName(),
      archivedAt: channelArchivedAt(),
      hasThreadDiscussions: hasThreadDiscussions(),
    })
    .from(messagingConversations)
    .where(and(eq(messagingConversations.id, id), visibleConversations(db, scope)));
  if (!conversation) throw new AccessDeniedError();
  return conversation;
}

export async function requireMessage(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  messageId: string,
) {
  const [row] = await db
    .select({
      message: messagingMessages,
      conversation: messagingConversations,
      archivedAt: channelArchivedAt(),
      hasThreadDiscussions: hasThreadDiscussions(),
    })
    .from(messagingMessages)
    .innerJoin(
      messagingConversations,
      eq(messagingConversations.id, messagingMessages.conversationId),
    )
    .where(and(eq(messagingMessages.id, messageId), visibleConversations(db, scope)));
  if (!row) throw new AccessDeniedError();
  return {
    message: row.message,
    conversation: {
      ...row.conversation,
      archivedAt: row.archivedAt,
      hasThreadDiscussions: row.hasThreadDiscussions,
    },
  };
}
