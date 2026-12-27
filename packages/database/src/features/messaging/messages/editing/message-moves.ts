import type { MessageMoveDestination } from "@substrate/contracts/messaging/input";

import type { DatabaseExecutor } from "../../../../core/executor";
import type { RepositoryContext } from "../../../../core/repository-context";
import type { SessionIdentity } from "../../../../core/session/identity";
import {
  AccessDeniedError,
  ConflictError,
  isForeignKeyViolation,
  postgresErrorCode,
  ValidationError,
  violatedConstraint,
} from "../../../../errors";
import { agentSessions } from "../../../agent-work/queue/sessions.schema";
import { agentRequests } from "../../../agent-work/requests/requests.schema";
import { agentRoutines } from "../../../agent-work/routines/routines.schema";
import { agentSubscriptions } from "../../../agent-work/subscriptions/subscriptions.schema";
import { messageEntityReferences } from "../../../context/schema";
import { requireMutableMeetingMessages } from "../../../meetings/messages";
import { notifications } from "../../../notifications/schema";
import { guardConversationWrite, loadConversation, requireMessage } from "../../access";
import { hintDiscussionChange, requireDiscussionPost } from "../../discussions";
import { messagingMessages } from "../../schema";
import {
  forgetUnreadableThreads,
  hintMessageMove,
  mergeThreadState,
  planConversationTransfer,
  prepareConversationTransfer,
} from "./thread-transfers";
import { and, asc, eq, inArray, isNull, notInArray, or, sql } from "drizzle-orm";

export interface MessageMove {
  messageIds: string[];
  to: MessageMoveDestination;
  /** The root message of the destination thread. Only with `to: "thread"`. */
  threadId?: string;
  /** Defaults to the source conversation, or the destination thread's conversation. */
  conversationId?: string;
}

const changed = "These messages changed. Read them again and retry.";

/** Each message's thread root, or null at the top level. The caller authorizes. */
export async function messagePlaces(db: DatabaseExecutor, messageIds: string[]) {
  const rows = messageIds.length
    ? await db
        .select({ id: messagingMessages.id, threadId: messagingMessages.threadId })
        .from(messagingMessages)
        .where(inArray(messagingMessages.id, messageIds))
    : [];
  return Object.fromEntries(rows.map((row) => [row.id, row.threadId]));
}

/** Task discussions and agent-work anchors must keep their root identity. */
async function requireMovableRoots(db: DatabaseExecutor, conversationId: string, ids: string[]) {
  if (!ids.length) return;
  const [discussion] = await db
    .select({ id: messageEntityReferences.messageId })
    .from(messageEntityReferences)
    .where(
      and(
        eq(messageEntityReferences.conversationId, conversationId),
        inArray(messageEntityReferences.messageId, ids),
        eq(messageEntityReferences.purpose, "discussion"),
      ),
    )
    .limit(1);
  if (discussion)
    throw new ValidationError(
      "This message is a task's fixed main discussion. Move the whole thread to another conversation instead.",
    );
  const [session, routine, request, subscription] = await Promise.all([
    db
      .select({ id: agentSessions.id })
      .from(agentSessions)
      .where(
        or(
          and(
            eq(agentSessions.originConversationId, conversationId),
            inArray(agentSessions.originThreadId, ids),
          ),
          and(
            eq(agentSessions.destinationConversationId, conversationId),
            inArray(agentSessions.destinationThreadId, ids),
          ),
        ),
      )
      .limit(1),
    db
      .select({ id: agentRoutines.id })
      .from(agentRoutines)
      .where(
        and(
          eq(agentRoutines.destinationConversationId, conversationId),
          inArray(agentRoutines.destinationThreadId, ids),
        ),
      )
      .limit(1),
    db
      .select({ id: agentRequests.id })
      .from(agentRequests)
      .where(
        and(eq(agentRequests.conversationId, conversationId), inArray(agentRequests.threadId, ids)),
      )
      .limit(1),
    db
      .select({ id: agentSubscriptions.id })
      .from(agentSubscriptions)
      .where(
        or(
          and(
            eq(agentSubscriptions.scopeConversationId, conversationId),
            inArray(agentSubscriptions.scopeThreadId, ids),
          ),
          and(
            eq(agentSubscriptions.destinationConversationId, conversationId),
            inArray(agentSubscriptions.destinationThreadId, ids),
          ),
        ),
      )
      .limit(1),
  ]);
  if ([session, routine, request, subscription].some((rows) => rows.length > 0))
    throw new ValidationError(
      "An agent works in the thread of one of these messages, so it cannot move into a thread. Leave it out.",
    );
}

/**
 * Checks a move without writing. A proposed move runs this check when it is proposed, so the
 * agent learns at once what is wrong.
 */
export async function checkMessageMove(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  move: MessageMove,
) {
  await planMessageMove(ctx, identity, move);
}

/** Plan both the conversation transfer and the final thread shape without writing. */
async function planMessageMove(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  move: MessageMove,
) {
  const { db } = ctx;
  const ids = [...new Set(move.messageIds)];
  if (!ids.length) throw new ValidationError("Select at least one message to move.");
  const rows = await db
    .select({
      id: messagingMessages.id,
      conversationId: messagingMessages.conversationId,
      threadId: messagingMessages.threadId,
      deletedAt: messagingMessages.deletedAt,
    })
    .from(messagingMessages)
    .where(inArray(messagingMessages.id, ids))
    .orderBy(asc(messagingMessages.createdAt), asc(messagingMessages.id));
  if (rows.length !== ids.length || rows.some((row) => row.deletedAt))
    throw new AccessDeniedError();
  const conversationIds = [...new Set(rows.map((row) => row.conversationId))];
  const conversations = [];
  for (const id of conversationIds) conversations.push(await loadConversation(db, identity, id));
  const conversation = conversations[0]!;
  if (conversations.length > 1)
    throw new ValidationError(
      "All messages must be in one conversation. Move each conversation's messages with its own call.",
    );
  const source = rows[0]!.threadId;
  if (rows.some((row) => row.threadId !== source))
    throw new ValidationError(
      "All messages must be in the same place: the top level or one thread. Move each group with its own call.",
    );

  if (move.to === "channel" && source !== null)
    throw new ValidationError(
      'With to "channel", select only top-level messages. To move individual replies, use "top_level" or "thread".',
    );
  const children =
    source === null
      ? await db
          .select({
            id: messagingMessages.id,
            threadId: messagingMessages.threadId,
          })
          .from(messagingMessages)
          .where(
            and(
              eq(messagingMessages.conversationId, conversation.id),
              inArray(messagingMessages.threadId, ids),
            ),
          )
      : [];
  const allIds = [...ids, ...children.map((row) => row.id)];
  const steps: { ids: string[]; threadId: string | null }[] = [];
  let destination: string | null;
  let destinationConversation = conversation;
  if (move.to === "thread") {
    const threadId = move.threadId;
    if (!threadId)
      throw new ValidationError("Set threadId to the root message ID of the thread to move into.");
    if (ids.includes(threadId))
      throw new ValidationError("threadId cannot be one of the messages to move.");
    if (threadId === source)
      throw new ValidationError("These messages are already in that thread.");
    const target = await requireMessage(db, identity, threadId);
    if (target.message.threadId || target.message.deletedAt)
      throw new ValidationError("threadId must be a live top-level message.");
    destinationConversation = target.conversation;
    if (move.conversationId && move.conversationId !== destinationConversation.id)
      throw new ValidationError("conversationId must name the destination thread's conversation.");
    destination = threadId;
    if (children.length) steps.push({ ids: children.map((row) => row.id), threadId });
    steps.push({ ids, threadId });
  } else {
    if (move.threadId) throw new ValidationError('Leave out threadId unless to is "thread".');
    if (move.to === "channel" && !move.conversationId)
      throw new ValidationError(
        "Set conversationId to the destination conversation from list_conversations.",
      );
    if (move.conversationId)
      destinationConversation = await loadConversation(db, identity, move.conversationId);
    if (move.to === "top_level" || move.to === "channel") {
      if (source === null && destinationConversation.id === conversation.id)
        throw new ValidationError("These messages are already at the top level.");
      destination = null;
      steps.push({ ids, threadId: null });
    } else {
      if (rows.length < 2)
        throw new ValidationError(
          'A new thread needs at least two messages: the earliest starts it. To move one reply out of its thread, use to "top_level".',
        );
      const [first, ...rest] = rows.map((row) => row.id);
      destination = first!;
      if (source !== null) steps.push({ ids: [first!], threadId: null });
      const otherChildren = children.filter((row) => row.threadId !== first).map((row) => row.id);
      if (otherChildren.length) steps.push({ ids: otherChildren, threadId: first! });
      steps.push({ ids: rest, threadId: first! });
    }
  }
  const demotedRoots =
    source === null ? ids.filter((id) => destination !== null && id !== destination) : [];
  await requireMovableRoots(db, conversation.id, demotedRoots);
  await requireDiscussionPost(ctx, conversation);
  await requireDiscussionPost(ctx, destinationConversation);
  const people =
    destinationConversation.id !== conversation.id
      ? await planConversationTransfer(ctx, identity, conversation, destinationConversation, allIds)
      : undefined;
  if (!people) await requireMutableMeetingMessages(db, allIds);
  return {
    conversation,
    destinationConversation,
    ids,
    allIds,
    rows,
    children,
    steps,
    destination,
    demotedRoots,
    people,
  };
}

/**
 * Moves messages and whole threads within the workspace. A selected root takes its replies.
 * Moves preserve identity and attribution, wake no agent and notify no one.
 */
export async function moveMessages(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  move: MessageMove,
) {
  const { db } = ctx;
  const {
    conversation,
    destinationConversation,
    ids,
    allIds,
    rows,
    children,
    steps,
    destination,
    demotedRoots,
    people,
  } = await planMessageMove(ctx, identity, move);
  const crossConversation = conversation.id !== destinationConversation.id;
  for (const place of [conversation, ...(crossConversation ? [destinationConversation] : [])].sort(
    (a, b) => a.id.localeCompare(b.id),
  ))
    await guardConversationWrite(db, identity, place);
  if (move.to === "thread" && destination) {
    const [root] = await db
      .update(messagingMessages)
      .set({ threadId: null })
      .where(
        and(
          eq(messagingMessages.id, destination),
          eq(messagingMessages.conversationId, destinationConversation.id),
          isNull(messagingMessages.threadId),
          isNull(messagingMessages.deletedAt),
        ),
      )
      .returning({ id: messagingMessages.id });
    if (!root) throw new ConflictError(changed);
  }
  const currentThreads = new Map([...rows, ...children].map((row) => [row.id, row.threadId]));
  const initialThreads = new Map(currentThreads);
  // Reply-to links must not pull messages across conversations through ON UPDATE CASCADE.
  // Clear links crossing the selection, and clear reply-only links on promoted messages.
  if (
    crossConversation ||
    steps.some((step) => step.ids.some((id) => currentThreads.get(id) !== step.threadId))
  ) {
    await db
      .update(messagingMessages)
      .set({ replyToMessageId: null })
      .where(
        and(
          eq(messagingMessages.conversationId, conversation.id),
          or(
            and(
              inArray(messagingMessages.id, allIds),
              notInArray(messagingMessages.replyToMessageId, allIds),
            ),
            and(
              notInArray(messagingMessages.id, allIds),
              inArray(messagingMessages.replyToMessageId, allIds),
            ),
          ),
        ),
      );
  }
  const [anchored] = await Promise.all([
    db
      .update(agentRequests)
      .set({ threadId: null })
      .where(
        and(
          inArray(agentRequests.anchorMessageId, allIds),
          or(isNull(agentRequests.threadId), notInArray(agentRequests.threadId, allIds)),
        ),
      )
      .returning({ id: agentRequests.id }),
    people ? prepareConversationTransfer(ctx, destinationConversation, people) : Promise.resolve(),
  ]);
  const writeStep = async (
    stepIds: string[],
    threadId: string | null,
    fromConversationId = destinationConversation.id,
  ) => {
    for (const from of new Set(stepIds.map((id) => currentThreads.get(id) ?? null))) {
      const group = stepIds.filter((id) => currentThreads.get(id) === from);
      const values: Partial<typeof messagingMessages.$inferInsert> = {
        conversationId: destinationConversation.id,
        threadId,
      };
      if (threadId === null) values.replyToMessageId = null;
      else {
        values.settledAt = null;
        values.settledByActorEntityId = null;
      }
      const moved = await db
        .update(messagingMessages)
        .set(values)
        .where(
          and(
            eq(messagingMessages.conversationId, fromConversationId),
            inArray(messagingMessages.id, group),
            from === null
              ? isNull(messagingMessages.threadId)
              : eq(messagingMessages.threadId, from),
            or(notInArray(messagingMessages.id, ids), isNull(messagingMessages.deletedAt)),
          ),
        )
        .returning({ id: messagingMessages.id });
      if (moved.length !== group.length) throw new ConflictError(changed);
      for (const id of group) currentThreads.set(id, threadId);
    }
  };
  try {
    if (crossConversation) {
      await writeStep(ids, null, conversation.id);
    }
    for (const step of steps) {
      // The guarded transfer above already promoted every selected message.
      if (crossConversation && step.threadId === null) continue;
      await writeStep(step.ids, step.threadId);
    }
  } catch (error) {
    if (
      error instanceof Error &&
      (isForeignKeyViolation(error, "messaging_thread_root_fk") ||
        (postgresErrorCode(error) === "23514" &&
          violatedConstraint(error) === "messaging_thread_root_check"))
    )
      throw new ConflictError(changed);
    throw error;
  }
  const rethreadedIds = allIds.filter((id) => initialThreads.get(id) !== currentThreads.get(id));
  if (rethreadedIds.length)
    await db.execute(sql`
      UPDATE ${notifications}
      SET group_key = 'thread:' || coalesce(${messagingMessages.threadId}, ${messagingMessages.id})::text
      FROM ${messagingMessages}
      WHERE ${notifications.messageId} = ${messagingMessages.id}
        AND ${notifications.messageId} IS NOT NULL
        AND ${notifications.messageId} = ANY(${sql.param(rethreadedIds)}::uuid[])
        AND ${notifications.entityId} IS NULL
        AND ${notifications.kind} <> 'reaction'
    `);
  if (anchored.length)
    await db
      .update(agentRequests)
      .set({ threadId: destination })
      .where(
        inArray(
          agentRequests.id,
          anchored.map((row) => row.id),
        ),
      );
  if (destination)
    await mergeThreadState(db, demotedRoots, {
      conversationId: destinationConversation.id,
      threadId: destination,
    });
  await forgetUnreadableThreads(db, destinationConversation.id, destination ? [destination] : ids);
  await hintMessageMove(ctx, conversation, destinationConversation, allIds);
  await hintDiscussionChange(ctx, conversation);
  if (crossConversation) await hintDiscussionChange(ctx, destinationConversation);
  return { conversationId: destinationConversation.id, threadId: destination, messageIds: ids };
}
