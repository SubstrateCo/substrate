import type { FileSource } from "@substrate/contracts/files/attachments";
import type { ActorType } from "@substrate/contracts/records";

import { joinedActorAvatar, joinedActorProvider } from "../../../core/actors/avatar";
import {
  joinActorProfile,
  joinedActorName,
  joinedActorPicture,
} from "../../../core/actors/joined-profile";
import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { effectsFor } from "../../../core/effects";
import { inTransaction, type DatabaseExecutor } from "../../../core/executor";
import { member } from "../../../core/organizations/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import type { MessagingReader, MessagingSessionResolver } from "../../../core/session/messaging";
import { storedFiles } from "../../../core/storage/schema";
import { messageReferences } from "../../../core/text/references";
import {
  AccessDeniedError,
  ConflictError,
  isForeignKeyViolation,
  ValidationError,
} from "../../../errors";
import { mentionedAgents, addressedText } from "../../agent-work/admission/messages/addressing";
import { routeMessage } from "../../agent-work/admission/messages/router";
import { agentSessions } from "../../agent-work/queue/sessions.schema";
import { conversationSubscribed } from "../../agent-work/subscriptions/events/match";
import { agentTurns } from "../../agent-work/turns/turns.schema";
import { applyMessageEffects } from "../../context/message-references/message-effects";
import { recordSources } from "../../context/source";
import { resolveAgentAttachments } from "../../files/agent-attachments";
import { createAttachmentFiles } from "../../files/library/attachment-files";
import { insertMessageAttachments, messageAttachmentMetadata } from "../../files/metadata";
import { publishFiles } from "../../files/publication";
import { messageAttachments } from "../../files/schema";
import { messageMeeting, messageMeetingColumn, messageMeetings } from "../../meetings/messages";
import { notifyReaction } from "../../notifications/reactions";
import { membershipHints, messageChangeHints, reactionChangeHints } from "../../realtime/routing";
import {
  denyDeletedConversation,
  guardConversationWrite,
  liveParticipants,
  requireMessage,
  threadRoot,
  threadRootError,
  visibleConversations,
  visibleMessage,
} from "../access";
import { hasThreadDiscussions } from "../access";
import { channelArchivedAt } from "../channel-record";
import { writeMembers } from "../conversations/members";
import { requireDiscussionPost, hintDiscussionChange } from "../discussions";
import { validateBody, validateEmoji } from "../policy";
import { messagingProfile } from "../profiles";
import { readForViewers } from "../read-state/read-state";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
  messagingReactions,
} from "../schema";
import { trackMessages } from "./analytics";
import { joinSettler, settledByName } from "./settler";
import { and, asc, desc, eq, exists, inArray, isNotNull, isNull, sql, type SQL } from "drizzle-orm";

/** `shared` shows the pictures of people outside the workspace, such as live participants. */
function messageAuthorColumns(shared?: SQL) {
  return {
    authorName: joinedActorName(),
    authorImage: joinedActorPicture(actors, shared),
    authorAvatar: joinedActorAvatar(),
    authorProvider: joinedActorProvider(),
    authorType: sql<ActorType>`${actors.type}`,
    authorExternal: sql<boolean>`${actors.type} <> 'agent' AND ${member.id} is null`,
  };
}

async function messageSummaries(
  db: DatabaseExecutor,
  viewerActorEntityId: string,
  conversationId: string | string[],
  rows: { id: string; threadId: string | null; deletedAt: Date | null }[],
) {
  const roots = rows.flatMap((row) => (row.threadId ? [] : [row.id]));
  const live = rows.flatMap((row) => (row.deletedAt ? [] : [row.id]));
  const [allReactions, replies] = await Promise.all([
    live.length
      ? db
          .select({
            messageId: messagingReactions.messageId,
            emoji: messagingReactions.emoji,
            count: sql<number>`count(*)::int`,
            reacted: sql<boolean>`bool_or(${messagingReactions.actorEntityId} = ${viewerActorEntityId})`,
          })
          .from(messagingReactions)
          .where(inArray(messagingReactions.messageId, live))
          .groupBy(messagingReactions.messageId, messagingReactions.emoji)
      : [],
    roots.length
      ? db
          .select({
            threadId: messagingMessages.threadId,
            count: sql<number>`count(*)::int`,
            hasLiveReplies: sql<boolean>`bool_or(${messagingMessages.deletedAt} is null)`,
          })
          .from(messagingMessages)
          .where(
            and(
              Array.isArray(conversationId)
                ? inArray(messagingMessages.conversationId, conversationId)
                : eq(messagingMessages.conversationId, conversationId),
              inArray(messagingMessages.threadId, roots),
            ),
          )
          .groupBy(messagingMessages.threadId)
      : [],
  ]);
  const replyCounts = new Map(replies.map((reply) => [reply.threadId, reply]));
  const byMessage = new Map<string, { emoji: string; count: number; reacted: boolean }[]>();
  for (const { messageId, ...reaction } of allReactions) {
    const group = byMessage.get(messageId) ?? [];
    group.push(reaction);
    byMessage.set(messageId, group);
  }
  return new Map(
    rows.map((row) => [
      row.id,
      {
        replyCount: replyCounts.get(row.id)?.count ?? 0,
        hasLiveReplies: replyCounts.get(row.id)?.hasLiveReplies ?? false,
        reactions: byMessage.get(row.id) ?? [],
      },
    ]),
  );
}

function messageView(message: typeof messagingMessages.$inferSelect) {
  return {
    id: message.id,
    conversationId: message.conversationId,
    authorActorEntityId: message.authorActorEntityId,
    body: message.body,
    threadId: message.threadId,
    originTurnId: message.originTurnId,
    editedAt: message.editedAt,
    deletedAt: message.deletedAt,
    settledAt: message.settledAt,
    createdAt: message.createdAt,
  };
}

/** Combined reply count and live-reply check in one correlated scan per root message. */
function replySummary(conversationId: string, aliasName: string) {
  const ref = sql.raw(aliasName);
  return sql<{ count: number; hasLiveReplies: boolean }>`coalesce((
    select json_build_object(
      'count', count(*)::int,
      'hasLiveReplies', coalesce(bool_or(${ref}.deleted_at is null), false)
    )
    from ${messagingMessages} ${ref}
    where ${ref}.conversation_id = ${conversationId}
      and ${ref}.thread_id = ${messagingMessages.id}
  ), '{"count":0,"hasLiveReplies":false}'::json)`;
}

export function selectMessages(db: Pick<DatabaseExecutor, "select">, scope: SessionIdentity) {
  return joinActorProfile(
    joinSettler(
      db
        .select({
          message: messagingMessages,
          ...messageAuthorColumns(),
          settledByName: settledByName(),
          authorOwnerUserId: userAgents.userId,
        })
        .from(messagingMessages)
        .innerJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId))
        .$dynamic(),
    ),
    scope.organizationId,
  );
}

export async function messageViews(
  db: DatabaseExecutor,
  scope: SessionIdentity,
  viewerActorEntityId: string,
  conversationId: string | string[],
  rows: Awaited<ReturnType<typeof selectMessages>>,
) {
  const messageIds = rows.map((row) => row.message.id);
  const [attachments, summaries, meetings] = await Promise.all([
    messageAttachmentMetadata(db, messageIds),
    messageSummaries(
      db,
      viewerActorEntityId,
      conversationId,
      rows.map((row) => row.message),
    ),
    messageMeetings(db, messageIds),
  ]);
  return rows.map(({ message, authorOwnerUserId, ...author }) => ({
    ...messageView(message),
    canModify:
      !meetings.has(message.id) &&
      !scope.actorEntityId &&
      !message.deletedAt &&
      (message.authorActorEntityId === viewerActorEntityId || authorOwnerUserId === scope.userId),
    body: message.deletedAt ? "" : message.body,
    attachments: message.deletedAt
      ? []
      : attachments.filter((item) => item.messageId === message.id),
    originTurnId: authorOwnerUserId === scope.userId ? message.originTurnId : null,
    ...author,
    ...summaries.get(message.id)!,
    ...meetings.get(message.id),
  }));
}

export async function sendMessageAs(
  ctx: RepositoryContext,
  scope: SessionIdentity,
  author: { actor: { entityId: string; type: ActorType }; authorName: string },
  message: {
    conversationId: string;
    body: string;
    threadId?: string;
    requestId?: string;
    /** The agent turn that published this reply. Agents only. */
    originTurnId?: string;
    attachmentFileIds?: string[];
    replyToMessageId?: string;
    attachmentSources?: FileSource[];
    /**
     * No message holds the request ID yet, as a tool call's claimed ledger row proves, so the
     * insert needs no read first; a conflicting insert still reads and replays it.
     */
    freshRequest?: true;
  },
) {
  const { db: tx } = ctx;
  const { actor, authorName } = author;
  const { conversationId, body, threadId, requestId, originTurnId } = message;
  if (message.attachmentSources && (actor.type !== "agent" || message.attachmentFileIds))
    throw new ValidationError(
      "Attachment sources are only for agent replies, without attachmentFileIds.",
    );
  const resolved = message.attachmentSources
    ? await resolveAgentAttachments(ctx, scope, message.attachmentSources)
    : null;
  const fileIds = resolved?.fileIds ?? message.attachmentFileIds ?? [];
  if (originTurnId && actor.type !== "agent")
    throw new ValidationError("Only agent replies record a turn.");
  const [authored] = await tx
    .select({
      conversation: messagingConversations,
      archivedAt: channelArchivedAt(),
      joined: sql<boolean>`exists (select 1 from ${messagingParticipants} p
        where p.conversation_id = ${messagingConversations.id}
          and p.actor_entity_id = ${actor.entityId}
          and p.left_at is null
          and (p.consented_at is not null
            or ${scope.organizationId}::text = ${messagingConversations.organizationId}))`,
      recorded: sql<boolean>`exists (select 1 from ${messagingParticipants} p
        where p.conversation_id = ${messagingConversations.id}
          and p.actor_entity_id = ${actor.entityId})`,
      subscribed: conversationSubscribed(),
      checkAddress:
        threadId || actor.type === "agent"
          ? sql<boolean>`${actor.type !== "agent" || !!originTurnId}::boolean`
          : sql<boolean>`exists (
        select 1 from ${messagingParticipants} p join ${actors} a on a.entity_id=p.actor_entity_id
        where p.conversation_id=${messagingConversations.id} and p.left_at is null and a.type='agent'
      )`,
      hasThreadDiscussions: hasThreadDiscussions(),
    })
    .from(messagingConversations)
    .where(and(eq(messagingConversations.id, conversationId), visibleConversations(tx, scope)));
  if (!authored) throw new AccessDeniedError();
  const conversation = {
    ...authored.conversation,
    hasThreadDiscussions: authored.hasThreadDiscussions,
  };
  const archived = !!authored.archivedAt;
  let completing = false;
  if (archived && actor.type === "agent" && originTurnId) {
    const [turn] = await tx
      .select({ id: agentTurns.id })
      .from(agentTurns)
      .innerJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
      .where(
        and(
          eq(agentTurns.id, originTurnId),
          eq(agentTurns.agentActorEntityId, actor.entityId),
          eq(agentTurns.ownerUserId, scope.userId),
          inArray(agentTurns.status, ["assigned", "running", "waiting"]),
          sql`coalesce(${agentSessions.destinationConversationId}, ${agentSessions.originConversationId}) = ${conversationId}`,
        ),
      );
    completing = !!turn;
  }
  validateBody(body, fileIds.length);
  const findRequest = async (id: string) => {
    const [existing] = await tx
      .select()
      .from(messagingMessages)
      .where(
        and(
          eq(messagingMessages.authorActorEntityId, actor.entityId),
          eq(messagingMessages.requestId, id),
        ),
      );
    return existing;
  };
  const replay = async (existing: typeof messagingMessages.$inferSelect) => {
    if (existing.deletedAt || existing.editedAt)
      throw new ConflictError("This message has changed since it was sent.");
    const attachments = await messageAttachmentMetadata(tx, [existing.id]);
    const sameAttachments =
      JSON.stringify(attachments.map((item) => item.fileId)) === JSON.stringify(fileIds);
    const sameContent =
      existing.body === body &&
      sameAttachments &&
      existing.replyToMessageId === (message.replyToMessageId ?? null);
    if (
      existing.conversationId !== conversationId ||
      !sameContent ||
      existing.threadId !== (threadId ?? null)
    )
      throw new ConflictError("This request was already used for another message.");
    const reactions: { emoji: string; count: number; reacted: boolean }[] = [];
    ctx.effects.replay(
      messageChangeHints({
        conversationId,
        organizationId: scope.organizationId,
        messageId: existing.id,
        threadId: existing.threadId,
      }),
    );
    return {
      ...messageView(existing),
      attachments,
      authorName,
      authorType: actor.type,
      reactions,
      replyCount: 0,
      hasLiveReplies: false,
      settledByName: null,
    };
  };
  if (requestId && !message.freshRequest) {
    const existing = await findRequest(requestId);
    if (existing) return replay(existing);
  }
  if (conversation.channelEntityId) {
    await guardConversationWrite(tx, scope, conversation);
  }
  if (archived && !completing) throw new ValidationError("Restore the archived channel first.");
  await requireDiscussionPost(ctx, conversation, true);
  if (message.replyToMessageId) {
    if (!threadId) throw new ValidationError("Select a thread before replying to a message.");
    const [target] = await tx
      .select({ threadId: messagingMessages.threadId })
      .from(messagingMessages)
      .where(
        and(
          eq(messagingMessages.id, message.replyToMessageId),
          eq(messagingMessages.conversationId, conversationId),
          isNull(messagingMessages.deletedAt),
        ),
      );
    if (!target || (target.threadId ?? message.replyToMessageId) !== threadId)
      throw new ValidationError("Choose a visible message in this thread.");
  }
  let joined = false;
  const self = { ...actor, organizationId: scope.organizationId };
  if (actor.type === "agent") {
    if (!authored.recorded) await writeMembers(tx, conversationId, [self], "author");
  } else if (!authored.joined)
    joined = (await writeMembers(tx, conversationId, [self], "join")).length > 0;
  const [created] = await tx
    .insert(messagingMessages)
    .values({
      conversationId,
      authorActorEntityId: actor.entityId,
      authorOrganizationId: scope.organizationId,
      body,
      threadId,
      replyToMessageId: message.replyToMessageId,
      requestId,
      originTurnId,
    })
    .onConflictDoNothing({
      target: [messagingMessages.authorActorEntityId, messagingMessages.requestId],
    })
    .returning()
    .catch((error: Error) => {
      if (isForeignKeyViolation(error, "messaging_thread_root_fk"))
        throw new ValidationError(threadRootError);
      return denyDeletedConversation(error);
    });
  if (!created) {
    const existing = requestId ? await findRequest(requestId) : undefined;
    if (!existing) throw new ConflictError("This request is being retried. Try again.");
    return replay(existing);
  }
  const reused = new Set(resolved?.reusedFileIds);
  const uploaded = fileIds.filter((id) => !reused.has(id));
  await publishFiles(ctx, conversation, uploaded);
  const attachments = await insertMessageAttachments(
    tx,
    {
      conversationId,
      messageId: created.id,
      fileOrganizationId: scope.organizationId,
      addedByActorEntityId: actor.entityId,
    },
    fileIds,
  );
  const files = await createAttachmentFiles(ctx, uploaded);
  if (conversation.organizationId === scope.organizationId)
    await recordSources(ctx, { messageId: created.id }, files, {
      conversation: { ...conversation, archivedAt: authored.archivedAt },
      message: created,
    });
  const seenBy = await readForViewers(tx, created);
  const peerAttention =
    actor.type === "agent" &&
    mentionedAgents(body).size > 0 &&
    !messageReferences(addressedText(body)).some((reference) => reference.kind === "person");
  const effects = await applyMessageEffects(ctx, scope, created, conversation, {
    seenBy,
    delivery: !peerAttention,
  });
  trackMessages(ctx, "message_sent", [created], conversation, {
    attachmentCount: attachments.length,
    referencedAgentIds: effects.referencedAgentIds,
  });
  await hintDiscussionChange(ctx, conversation, created);
  const wakeHints = archived
    ? []
    : await routeMessage(
        tx,
        scope,
        created,
        conversation.kind,
        authored.subscribed,
        authored.hasThreadDiscussions ? conversation.organizationId : undefined,
        authored.checkAddress,
      );
  for (const hint of [
    ...messageChangeHints(
      {
        conversationId,
        organizationId: scope.organizationId,
        messageId: created.id,
        threadId: created.threadId,
      },
      effects,
    ),
    ...(joined
      ? membershipHints(conversation, {
          joined: [
            { entityId: actor.entityId, organizationId: scope.organizationId, type: actor.type },
          ],
        })
      : []),
    ...wakeHints,
  ])
    ctx.effects.hint(hint);
  const initialReactions: { emoji: string; count: number; reacted: boolean }[] = [];
  return {
    ...messageView(created),
    attachments,
    authorName,
    authorType: actor.type,
    replyCount: 0,
    hasLiveReplies: false,
    reactions: initialReactions,
    settledByName: null,
  };
}

/** A message's reactions as a history page shows them; a deleted message shows none. */
function reactionSummary(viewerActorEntityId: string) {
  return sql<{ emoji: string; count: number; reacted: boolean }[]>`coalesce((
    select json_agg(reaction) from (
      select ${messagingReactions.emoji} as emoji, count(*)::int as count,
        bool_or(${messagingReactions.actorEntityId} = ${viewerActorEntityId}) as reacted
      from ${messagingReactions}
      where ${messagingReactions.messageId} = ${messagingMessages.id}
        and ${messagingMessages.deletedAt} is null
      group by ${messagingReactions.emoji}
    ) reaction
  ), '[]'::json)`;
}

interface PageOptions {
  beforeMessageId?: string;
  aroundMessageId?: string;
  afterMessageId?: string;
  startAfterMessageId?: string;
}

export function messageOperations(
  db: DatabaseExecutor,
  scope: Readonly<SessionIdentity>,
  authenticate: MessagingSessionResolver,
  read: MessagingReader,
) {
  /**
   * The statements a page reads: the anchor, the authorized conversation with whether the thread
   * and anchor are valid, and the IDs of the page's messages.
   */
  function pageParts(
    conversationId: string,
    threadId: string | undefined,
    options: PageOptions,
    size: number,
  ) {
    const pageCondition = and(
      eq(messagingMessages.conversationId, conversationId),
      threadId ? eq(messagingMessages.threadId, threadId) : isNull(messagingMessages.threadId),
    );
    const anchorId =
      options.beforeMessageId ??
      options.aroundMessageId ??
      options.afterMessageId ??
      options.startAfterMessageId;
    const anchor = db.$with("page_anchor").as(
      db
        .select({ id: messagingMessages.id, at: messagingMessages.createdAt })
        .from(messagingMessages)
        .where(and(pageCondition, anchorId ? eq(messagingMessages.id, anchorId) : sql`false`)),
    );
    const conversation = db.$with("authorized_conversation").as(
      db
        .select({
          id: messagingConversations.id,
          validThread: (threadId
            ? sql<boolean>`${exists(db.select({ id: messagingMessages.id }).from(messagingMessages).where(threadRoot(conversationId, threadId)))}`
            : sql<boolean>`true`
          ).as("valid_thread"),
          validAnchor: (anchorId
            ? sql<boolean>`${exists(db.select({ id: anchor.id }).from(anchor))}`
            : sql<boolean>`true`
          ).as("valid_anchor"),
        })
        .from(messagingConversations)
        .where(and(eq(messagingConversations.id, conversationId), visibleConversations(db, scope))),
    );
    let boundary;
    if (anchorId) {
      const position = sql`(${messagingMessages.createdAt}, ${messagingMessages.id})`;
      const at = sql`(select ${anchor.at}, ${anchor.id} from ${anchor})`;
      if (options.beforeMessageId) boundary = sql`${position} < ${at}`;
      else if (options.aroundMessageId) boundary = sql`${position} <= ${at}`;
      else boundary = sql`${position} > ${at}`;
    }
    const page = db.$with("message_page").as(
      db
        .select({ id: messagingMessages.id })
        .from(messagingMessages)
        .where(
          and(
            pageCondition,
            exists(
              db
                .select({ id: conversation.id })
                .from(conversation)
                .where(and(conversation.validThread, conversation.validAnchor)),
            ),
            boundary,
          ),
        )
        .orderBy(
          ...(options.startAfterMessageId
            ? [asc(messagingMessages.createdAt), asc(messagingMessages.id)]
            : [desc(messagingMessages.createdAt), desc(messagingMessages.id)]),
        )
        .limit(size),
    );
    return { anchor, conversation, page };
  }

  /** Throws the errors of a page whose thread or anchor is not valid for the reader. */
  function requireValidPage(rows: { validThread: boolean; validAnchor: boolean }[]) {
    if (!rows.length) throw new AccessDeniedError();
    if (!rows[0]!.validThread)
      throw new ValidationError("Thread must be a root message in this conversation.");
    if (!rows[0]!.validAnchor) throw new AccessDeniedError();
  }

  /** One page of a timeline or thread, oldest first: the newest `size` messages unless a cursor moves it. */
  async function readPage(
    conversationId: string,
    threadId: string | undefined,
    options: PageOptions,
    size = 50,
    includeRoot = false,
  ) {
    const { actor } = await authenticate(db);
    const { anchor, conversation, page } = pageParts(conversationId, threadId, options, size);
    // Limit replies before adding the validated root, even for an empty thread.
    const selected = includeRoot
      ? db
          .select({ id: page.id })
          .from(page)
          .unionAll(
            db
              .select({ id: sql<string>`${threadId}::uuid`.as("id") })
              .from(conversation)
              .where(sql`${conversation.validThread}`),
          )
          .as("thread_preview")
      : page;
    const participants = liveParticipants(db, conversationId);
    function rootOnly<T>(summary: () => SQL<T>, fallback: SQL<T>) {
      if (!threadId) return summary();
      if (!includeRoot) return fallback;
      return sql<T>`case when ${messagingMessages.threadId} is null then ${summary()} else ${fallback} end`;
    }
    // Keep the target lookup's member-only picture rule for the preview root.
    const shared = and(
      isNotNull(participants.actorEntityId),
      includeRoot ? isNotNull(messagingMessages.threadId) : undefined,
    );
    const query = db
      .with(anchor, conversation, page, participants)
      .select({
        validThread: conversation.validThread,
        validAnchor: conversation.validAnchor,
        message: messagingMessages,
        ...messageAuthorColumns(shared),
        settledByName: settledByName(),
        authorOwnerUserId: userAgents.userId,
        attachments: sql<Awaited<ReturnType<typeof messageAttachmentMetadata>>>`coalesce((
            select json_agg(json_build_object(
              'id', ${messageAttachments.id}, 'messageId', ${messageAttachments.messageId},
              'position', ${messageAttachments.position}, 'fileId', ${storedFiles.id},
              'filename', ${storedFiles.filename}, 'size', ${storedFiles.size},
               'contentType', ${storedFiles.contentType},
               'transcription', ${messageAttachments.transcription}
            ) order by ${messageAttachments.position})
            from ${messageAttachments}
            inner join ${storedFiles} on ${storedFiles.id} = ${messageAttachments.fileId}
            where ${messageAttachments.messageId} = ${messagingMessages.id}
              and ${messagingMessages.deletedAt} is null
          ), '[]'::json)`,
        reactions: reactionSummary(actor.entityId),
        meeting: messageMeetingColumn(messagingMessages.id),
        replies: rootOnly(
          () => replySummary(conversationId, "page_reply"),
          sql<{
            count: number;
            hasLiveReplies: boolean;
          }>`'{"count":0,"hasLiveReplies":false}'::json`,
        ),
      })
      .from(conversation)
      .leftJoin(selected, sql`true`)
      .leftJoin(messagingMessages, eq(messagingMessages.id, selected.id))
      .leftJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId))
      .leftJoin(participants, eq(participants.actorEntityId, actors.entityId))
      .$dynamic();
    const rows = await joinActorProfile(joinSettler(query), scope.organizationId).orderBy(
      ...(includeRoot ? [asc(isNull(messagingMessages.threadId))] : []),
      desc(messagingMessages.createdAt),
      desc(messagingMessages.id),
    );
    requireValidPage(rows);
    return rows
      .reverse()
      .flatMap(
        ({
          message,
          authorOwnerUserId,
          meeting,
          replies,
          validThread: _thread,
          validAnchor: _anchor,
          ...view
        }) =>
          message
            ? [
                {
                  ...messageView(message),
                  canModify:
                    !meeting &&
                    !scope.actorEntityId &&
                    !message.deletedAt &&
                    (message.authorActorEntityId === actor.entityId ||
                      authorOwnerUserId === scope.userId),
                  body: message.deletedAt ? "" : message.body,
                  originTurnId: authorOwnerUserId === scope.userId ? message.originTurnId : null,
                  replyCount: replies.count,
                  hasLiveReplies: replies.hasLiveReplies,
                  ...view,
                  ...(meeting && { meeting: messageMeeting(meeting) }),
                },
              ]
            : [],
      );
  }
  return {
    /** A record discussion's newest roots, bounded before author, attachment and summary joins. */
    listMessagePreview: (conversationId: string) => readPage(conversationId, undefined, {}, 5),
    listThreadPreview: (conversationId: string, threadId: string) =>
      readPage(conversationId, threadId, {}, 4, true),
    listMessages: (conversationId: string, threadId?: string, options: PageOptions = {}) =>
      readPage(conversationId, threadId, options),
    /**
     * A page's message IDs and times, without their content, under the same access rule: what the
     * agent host compares with the cursor of its native session.
     */
    async listMessageTimes(conversationId: string, threadId?: string, options: PageOptions = {}) {
      await authenticate(db);
      const { anchor, conversation, page } = pageParts(conversationId, threadId, options, 50);
      const rows = await db
        .with(anchor, conversation, page)
        .select({
          validThread: conversation.validThread,
          validAnchor: conversation.validAnchor,
          id: messagingMessages.id,
          createdAt: messagingMessages.createdAt,
        })
        .from(conversation)
        .leftJoin(page, sql`true`)
        .leftJoin(messagingMessages, eq(messagingMessages.id, page.id))
        .orderBy(desc(messagingMessages.createdAt), desc(messagingMessages.id));
      requireValidPage(rows);
      return rows
        .reverse()
        .flatMap(({ id, createdAt }) => (id && createdAt ? [{ id, createdAt }] : []));
    },
    async getProfile(conversationId: string, actorEntityId: string) {
      return read(async (tx) => {
        const { actor } = await authenticate(tx);
        return messagingProfile(tx, scope, actor.entityId, conversationId, actorEntityId);
      });
    },
    async sendMessage(
      conversationId: string,
      body: string,
      threadId?: string,
      requestId?: string,
      attachmentFileIds?: string[],
      replyToMessageId?: string,
    ) {
      return inTransaction(db, async (tx) => {
        const { context, ...author } = await authenticate(tx);
        return sendMessageAs(context, scope, author, {
          conversationId,
          body,
          threadId,
          requestId,
          attachmentFileIds,
          replyToMessageId,
        });
      });
    },
    /**
     * A sent message as a history page shows it, with the message that precedes it there, so the
     * sender's page can append it instead of reading again. Undefined when it is not readable.
     */
    async sentMessageRow(message: { id: string; conversationId: string; threadId: string | null }) {
      const page = await readPage(
        message.conversationId,
        message.threadId ?? undefined,
        { aroundMessageId: message.id },
        2,
      ).catch((error: Error) => {
        if (error instanceof AccessDeniedError) return [];
        throw error;
      });
      const row = page.at(-1);
      if (row?.id !== message.id) return undefined;
      return { ...row, previousMessageId: page.length > 1 ? page[0]!.id : null };
    },
    /**
     * What a history page shows of a message that other people change: its reactions, and for a
     * root its reply count. Pages that show the message read it instead of the whole message.
     */
    async messageSummary(conversationId: string, messageId: string) {
      const { actor } = await authenticate(db);
      const [summary] = await db
        .select({
          reactions: reactionSummary(actor.entityId),
          replies: replySummary(conversationId, "summary_reply"),
        })
        .from(messagingMessages)
        .innerJoin(
          messagingConversations,
          eq(messagingConversations.id, messagingMessages.conversationId),
        )
        .where(visibleMessage(db, scope, conversationId, messageId));
      if (!summary) throw new AccessDeniedError();
      return {
        reactions: summary.reactions,
        replyCount: summary.replies.count,
        hasLiveReplies: summary.replies.hasLiveReplies,
      };
    },
    async toggleReaction(messageId: string, emoji: string) {
      if (scope.actorEntityId) throw new AccessDeniedError();
      return inTransaction(db, async (tx) => {
        const { actor, context } = await authenticate(tx);
        validateEmoji(emoji);
        const { message, conversation } = await requireMessage(tx, scope, messageId);
        if (message.deletedAt) throw new AccessDeniedError();
        await requireDiscussionPost(context, conversation);
        const joined =
          (
            await writeMembers(
              tx,
              message.conversationId,
              [{ ...actor, organizationId: scope.organizationId }],
              "join",
            )
          ).length > 0;
        const hints = [
          ...reactionChangeHints({
            conversationId: message.conversationId,
            threadId: message.threadId,
            messageId,
            organizationId: scope.organizationId,
            actorId: actor.entityId,
            emoji,
          }),
          ...(joined
            ? membershipHints(conversation, {
                joined: [
                  {
                    entityId: actor.entityId,
                    organizationId: scope.organizationId,
                    type: actor.type,
                  },
                ],
              })
            : []),
        ];
        for (const hint of hints) effectsFor(tx).hint(hint);
        const key = and(
          eq(messagingReactions.messageId, messageId),
          eq(messagingReactions.actorEntityId, actor.entityId),
          eq(messagingReactions.emoji, emoji),
        );
        // The statement reads the reactions before its own write, so it applies that write itself.
        const summarized = async (write: SQL, change: "removed" | "added") => {
          const [row] = await tx.execute<{
            changed: boolean;
            reactions: { emoji: string; count: number; reacted: boolean }[];
          }>(sql`WITH changed AS (${write}),
            current AS (
              SELECT ${messagingReactions.emoji} AS emoji,
                ${messagingReactions.actorEntityId} AS actor_entity_id
              FROM ${messagingReactions}
              WHERE ${messagingReactions.messageId} = ${messageId}
                ${
                  change === "removed"
                    ? sql`AND NOT (${messagingReactions.actorEntityId} = ${actor.entityId}
                        AND ${messagingReactions.emoji} = ${emoji}
                        AND EXISTS (SELECT 1 FROM changed))`
                    : sql``
                }
              ${change === "added" ? sql`UNION ALL SELECT emoji, actor_entity_id FROM changed` : sql``}
            )
            SELECT EXISTS (SELECT 1 FROM changed) AS changed, coalesce((
              SELECT json_agg(reaction) FROM (
                SELECT emoji, count(*)::int AS count,
                  bool_or(actor_entity_id = ${actor.entityId}) AS reacted
                FROM current GROUP BY emoji
              ) reaction
            ), '[]'::json) AS reactions`);
          return row!;
        };
        const remove = () =>
          summarized(tx.delete(messagingReactions).where(key).returning().getSQL(), "removed");
        const removed = await remove();
        const actorId = actor.entityId;
        if (removed.changed) return { active: false, reactions: removed.reactions, actorId };
        const added = await summarized(
          tx
            .insert(messagingReactions)
            .select(
              tx
                .select({
                  conversationId: messagingMessages.conversationId,
                  messageId: messagingMessages.id,
                  actorEntityId: sql<string>`${actor.entityId}::uuid`.as("actor_entity_id"),
                  emoji: sql<string>`${emoji}::text`.as("emoji"),
                })
                .from(messagingMessages)
                .where(
                  and(eq(messagingMessages.id, messageId), isNull(messagingMessages.deletedAt)),
                ),
            )
            .onConflictDoNothing()
            .returning()
            .getSQL(),
          "added",
        );
        if (added.changed) {
          await notifyReaction(context, message, conversation.organizationId, emoji);
          return { active: true, reactions: added.reactions, actorId };
        }
        return { active: false, reactions: (await remove()).reactions, actorId };
      });
    },
  };
}
