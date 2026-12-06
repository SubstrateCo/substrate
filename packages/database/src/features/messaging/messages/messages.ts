import type { FileSource } from "@substrate/contracts/files/attachments";

import { joinedActorAvatar } from "../../../core/actors/avatar";
import {
  joinActorProfile,
  joinedActorName,
  joinedActorPicture,
} from "../../../core/actors/joined-profile";
import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { member } from "../../../core/organizations/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import type { MessagingReader, MessagingSessionResolver } from "../../../core/session/messaging";
import { storedFiles } from "../../../core/storage/schema";
import {
  AccessDeniedError,
  ConflictError,
  isForeignKeyViolation,
  ValidationError,
} from "../../../errors";
import { routeMessage } from "../../agent-work/admission/messages/router";
import { applyMessageEffects } from "../../context/message-references/message-effects";
import { resolveAgentAttachments } from "../../files/agent-attachments";
import { insertMessageAttachments, messageAttachmentMetadata } from "../../files/metadata";
import { publishFiles } from "../../files/publication";
import { messageAttachments } from "../../files/schema";
import { messageMeetings } from "../../meetings/messages";
import { messageChangeHints, reactionChangeHints } from "../../realtime/routing";
import {
  liveParticipants,
  loadConversation,
  requireThreadRoot,
  threadRoot,
  threadRootError,
  visibleConversations,
} from "../access";
import { writeMembers } from "../conversations/members";
import { requireDiscussionPost, hintDiscussionChange } from "../discussions";
import { validateBody, validateEmoji } from "../policy";
import { messagingProfile } from "../profiles";
import { readForViewers } from "../read-state/read-state";
import { messagingConversations, messagingMessages, messagingReactions } from "../schema";
import { joinSettler, settledByName } from "./settler";
import { and, asc, desc, eq, exists, inArray, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

/** `shared` shows the pictures of people outside the workspace, such as live participants. */
function messageAuthorColumns(shared?: SQL) {
  return {
    authorName: joinedActorName(),
    authorImage: joinedActorPicture(actors, shared),
    authorAvatar: joinedActorAvatar(),
    authorType: sql<"human" | "agent">`${actors.type}`,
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
          .select({ threadId: messagingMessages.threadId, count: sql<number>`count(*)::int` })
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
  const replyCounts = new Map(replies.map((reply) => [reply.threadId, reply.count]));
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
        replyCount: replyCounts.get(row.id) ?? 0,
        reactions: byMessage.get(row.id) ?? [],
      },
    ]),
  );
}

function messageView(message: typeof messagingMessages.$inferSelect, viewerActorEntityId: string) {
  return {
    id: message.id,
    conversationId: message.conversationId,
    authorActorEntityId: message.authorActorEntityId,
    body: message.body,
    requestId: message.authorActorEntityId === viewerActorEntityId ? message.requestId : null,
    threadId: message.threadId,
    originTurnId: message.originTurnId,
    editedAt: message.editedAt,
    deletedAt: message.deletedAt,
    settledAt: message.settledAt,
    settledByActorEntityId: message.settledByActorEntityId,
    createdAt: message.createdAt,
  };
}

export function selectMessages(db: DatabaseExecutor, scope: SessionIdentity) {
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
  const attachments = await messageAttachmentMetadata(
    db,
    rows.map((row) => row.message.id),
  );
  const summaries = await messageSummaries(
    db,
    viewerActorEntityId,
    conversationId,
    rows.map((row) => row.message),
  );
  const meetings = await messageMeetings(
    db,
    rows.map((row) => row.message.id),
  );
  return rows.map(({ message, authorOwnerUserId, ...author }) => ({
    ...messageView(message, viewerActorEntityId),
    canModify:
      !meetings.has(message.id) &&
      !scope.actorEntityId &&
      !message.deletedAt &&
      message.authorActorEntityId === viewerActorEntityId,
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
  author: { actor: { entityId: string; type: "human" | "agent" }; authorName: string },
  message: {
    conversationId: string;
    body: string;
    threadId?: string;
    requestId?: string;
    /** The agent turn that published this reply. Agents only. */
    originTurnId?: string;
    attachmentFileIds?: string[];
    attachmentSources?: FileSource[];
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
  const conversation = await loadConversation(tx, scope, conversationId);
  await requireDiscussionPost(ctx, conversation);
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
    const sameContent = existing.body === body && sameAttachments;
    if (
      existing.conversationId !== conversationId ||
      !sameContent ||
      existing.threadId !== (threadId ?? null)
    )
      throw new ConflictError("This request was already used for another message.");
    const reactions: { emoji: string; count: number; reacted: boolean }[] = [];
    ctx.effects.replay(
      messageChangeHints(
        {
          conversationId,
          organizationId: scope.organizationId,
          messageId: existing.id,
          threadId: existing.threadId,
        },
        { joined: false },
      ),
    );
    return {
      ...messageView(existing, actor.entityId),
      attachments,
      authorName,
      authorType: actor.type,
      reactions,
      replyCount: 0,
      settledByName: null,
    };
  };
  if (requestId) {
    const existing = await findRequest(requestId);
    if (existing) return replay(existing);
  }
  if (threadId) await requireThreadRoot(tx, conversationId, threadId);
  let joined = false;
  const self = { ...actor, organizationId: scope.organizationId };
  if (actor.type === "agent") await writeMembers(tx, conversationId, [self], "author");
  else joined = (await writeMembers(tx, conversationId, [self], "join")).length > 0;
  let created: typeof messagingMessages.$inferSelect | undefined;
  try {
    [created] = await tx
      .insert(messagingMessages)
      .values({
        conversationId,
        authorActorEntityId: actor.entityId,
        authorOrganizationId: scope.organizationId,
        body,
        threadId,
        requestId,
        originTurnId,
      })
      .onConflictDoNothing({
        target: [messagingMessages.authorActorEntityId, messagingMessages.requestId],
      })
      .returning();
  } catch (error) {
    // The thread moved to another channel after the check above.
    if (error instanceof Error && isForeignKeyViolation(error, "messaging_thread_root_fk"))
      throw new ValidationError(threadRootError);
    throw error;
  }
  if (!created) {
    const existing = requestId ? await findRequest(requestId) : undefined;
    if (!existing) throw new ConflictError("This request is being retried. Try again.");
    return replay(existing);
  }
  const reused = new Set(resolved?.reusedFileIds);
  await publishFiles(
    ctx,
    conversation,
    fileIds.filter((id) => !reused.has(id)),
  );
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
  const seenBy = await readForViewers(tx, created);
  const effects = await applyMessageEffects(ctx, scope, created, conversation, { seenBy });
  await hintDiscussionChange(ctx, conversation);
  const wakeHints = await routeMessage(tx, scope, created, conversation.kind);
  for (const hint of [
    ...messageChangeHints(
      {
        conversationId,
        organizationId: scope.organizationId,
        messageId: created.id,
        threadId: created.threadId,
      },
      { joined, ...effects },
    ),
    ...wakeHints,
  ])
    ctx.effects.hint(hint);
  const initialReactions: { emoji: string; count: number; reacted: boolean }[] = [];
  return {
    ...messageView(created, actor.entityId),
    attachments,
    authorName,
    authorType: actor.type,
    replyCount: 0,
    reactions: initialReactions,
    settledByName: null,
  };
}

export function messageOperations(
  db: DatabaseExecutor,
  scope: Readonly<SessionIdentity>,
  authenticate: MessagingSessionResolver,
  read: MessagingReader,
) {
  return {
    async listMessages(
      conversationId: string,
      threadId?: string,
      options: {
        beforeMessageId?: string;
        aroundMessageId?: string;
        afterMessageId?: string;
        startAfterMessageId?: string;
      } = {},
    ) {
      const { actor } = await authenticate(db);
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
          .where(
            and(eq(messagingConversations.id, conversationId), visibleConversations(db, scope)),
          ),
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
          // A start-after page takes the oldest newer messages; every other page takes the newest.
          .orderBy(
            ...(options.startAfterMessageId
              ? [asc(messagingMessages.createdAt), asc(messagingMessages.id)]
              : [desc(messagingMessages.createdAt), desc(messagingMessages.id)]),
          )
          .limit(50),
      );
      const reply = alias(messagingMessages, "page_reply");
      const participants = liveParticipants(db, conversationId);
      const query = db
        .with(anchor, conversation, page, participants)
        .select({
          validThread: conversation.validThread,
          validAnchor: conversation.validAnchor,
          message: messagingMessages,
          ...messageAuthorColumns(isNotNull(participants.actorEntityId)),
          settledByName: settledByName(),
          authorOwnerUserId: userAgents.userId,
          attachments: sql<Awaited<ReturnType<typeof messageAttachmentMetadata>>>`coalesce((
            select json_agg(json_build_object(
              'id', ${messageAttachments.id}, 'messageId', ${messageAttachments.messageId},
              'position', ${messageAttachments.position}, 'fileId', ${storedFiles.id},
              'filename', ${storedFiles.filename}, 'size', ${storedFiles.size},
              'contentType', ${storedFiles.contentType}
            ) order by ${messageAttachments.position})
            from ${messageAttachments}
            inner join ${storedFiles} on ${storedFiles.id} = ${messageAttachments.fileId}
            where ${messageAttachments.messageId} = ${messagingMessages.id}
              and ${messagingMessages.deletedAt} is null
          ), '[]'::json)`,
          reactions: sql<{ emoji: string; count: number; reacted: boolean }[]>`coalesce((
            select json_agg(reaction) from (
              select ${messagingReactions.emoji} as emoji, count(*)::int as count,
                bool_or(${messagingReactions.actorEntityId} = ${actor.entityId}) as reacted
              from ${messagingReactions}
              where ${messagingReactions.messageId} = ${messagingMessages.id}
                and ${messagingMessages.deletedAt} is null
              group by ${messagingReactions.emoji}
            ) reaction
          ), '[]'::json)`,
          replyCount: threadId
            ? sql<number>`0`
            : sql<number>`(${db
                .select({ count: sql<number>`count(*)::int` })
                .from(reply)
                .where(
                  and(
                    eq(reply.conversationId, conversationId),
                    eq(reply.threadId, messagingMessages.id),
                  ),
                )})`,
        })
        .from(conversation)
        .leftJoin(page, sql`true`)
        .leftJoin(messagingMessages, eq(messagingMessages.id, page.id))
        .leftJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId))
        .leftJoin(participants, eq(participants.actorEntityId, actors.entityId))
        .$dynamic();
      const rows = await joinActorProfile(joinSettler(query), scope.organizationId).orderBy(
        desc(messagingMessages.createdAt),
        desc(messagingMessages.id),
      );
      if (!rows.length) throw new AccessDeniedError();
      if (!rows[0]!.validThread)
        throw new ValidationError("Thread must be a root message in this conversation.");
      if (!rows[0]!.validAnchor) throw new AccessDeniedError();
      const meetings = await messageMeetings(
        db,
        rows.flatMap((row) => (row.message ? [row.message.id] : [])),
      );
      return rows
        .reverse()
        .flatMap(
          ({ message, authorOwnerUserId, validThread: _thread, validAnchor: _anchor, ...view }) =>
            message
              ? [
                  {
                    ...messageView(message, actor.entityId),
                    canModify:
                      !meetings.has(message.id) &&
                      !scope.actorEntityId &&
                      !message.deletedAt &&
                      message.authorActorEntityId === actor.entityId,
                    body: message.deletedAt ? "" : message.body,
                    originTurnId: authorOwnerUserId === scope.userId ? message.originTurnId : null,
                    ...view,
                    ...meetings.get(message.id),
                  },
                ]
              : [],
        );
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
    ) {
      return db.transaction(async (tx) => {
        const { context, ...author } = await authenticate(tx);
        return sendMessageAs(context, scope, author, {
          conversationId,
          body,
          threadId,
          requestId,
          attachmentFileIds,
        });
      });
    },
    async toggleReaction(messageId: string, emoji: string) {
      if (scope.actorEntityId) throw new AccessDeniedError();
      return db.transaction(async (tx) => {
        const { actor, context } = await authenticate(tx);
        validateEmoji(emoji);
        const [message] = await tx
          .select({
            conversationId: messagingMessages.conversationId,
            threadId: messagingMessages.threadId,
            deletedAt: messagingMessages.deletedAt,
          })
          .from(messagingMessages)
          .where(eq(messagingMessages.id, messageId));
        if (!message || message.deletedAt) throw new AccessDeniedError();
        const conversation = await loadConversation(tx, scope, message.conversationId);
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
        const hints = reactionChangeHints(
          {
            conversationId: message.conversationId,
            threadId: message.threadId,
            messageId,
            organizationId: scope.organizationId,
          },
          joined,
        );
        for (const hint of hints) effectsFor(tx).hint(hint);
        const key = and(
          eq(messagingReactions.messageId, messageId),
          eq(messagingReactions.actorEntityId, actor.entityId),
          eq(messagingReactions.emoji, emoji),
        );
        const removed = await tx.delete(messagingReactions).where(key).returning();
        if (removed.length) return { active: false };
        const added = await tx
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
              .where(and(eq(messagingMessages.id, messageId), isNull(messagingMessages.deletedAt))),
          )
          .onConflictDoNothing()
          .returning();
        if (added.length) return { active: true };
        await tx.delete(messagingReactions).where(key);
        return { active: false };
      });
    },
  };
}
