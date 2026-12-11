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
import { messageEntityReferences } from "../../../context/schema";
import { requireMutableMeetingMessages } from "../../../meetings/messages";
import { messageChangeHints } from "../../../realtime/routing";
import { loadConversation } from "../../access";
import { hintDiscussionChange, requireDiscussionPost } from "../../discussions";
import { messagingMessages } from "../../schema";
import { planThreadTransfer, transferThreads } from "./thread-transfers";
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";

export interface MessageMove {
  messageIds: string[];
  to: MessageMoveDestination;
  /** The root message of the destination thread. Only with `to: "thread"`. */
  threadId?: string;
  /** The destination channel. Only with `to: "channel"`. */
  conversationId?: string;
}

const changed = "These messages changed. Read them again and retry.";
const startsThread =
  "A message that has replies cannot move into a thread. Move its replies first.";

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

/** Each message's conversation. The caller authorizes. */
export async function messageConversations(db: DatabaseExecutor, messageIds: string[]) {
  const rows = messageIds.length
    ? await db
        .select({ id: messagingMessages.id, conversationId: messagingMessages.conversationId })
        .from(messagingMessages)
        .where(inArray(messagingMessages.id, messageIds))
    : [];
  return Object.fromEntries(rows.map((row) => [row.id, row.conversationId]));
}

/** Fails while a message that would become a reply starts a thread or is a place of agent work. */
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
      "This message is a task's fixed main discussion. Move the whole thread to another channel instead.",
    );
  const [reply] = await db
    .select({ id: messagingMessages.id })
    .from(messagingMessages)
    .where(
      and(
        eq(messagingMessages.conversationId, conversationId),
        inArray(messagingMessages.threadId, ids),
      ),
    )
    .limit(1);
  if (reply) throw new ValidationError(startsThread);
  const [session, routine, request] = await Promise.all([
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
  ]);
  if (session.length || routine.length || request.length)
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
  if (move.to === "channel") await planThreadTransfer(ctx, identity, move);
  else await planMessageMove(ctx, identity, move);
}

/** Checks a move inside one conversation and plans its writes, without writing. */
async function planMessageMove(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  move: MessageMove,
) {
  const { db } = ctx;
  if (move.conversationId)
    throw new ValidationError('Leave out conversationId unless to is "channel".');
  const ids = [...new Set(move.messageIds)];
  const rows = await db
    .select({
      id: messagingMessages.id,
      conversationId: messagingMessages.conversationId,
      threadId: messagingMessages.threadId,
    })
    .from(messagingMessages)
    .where(inArray(messagingMessages.id, ids))
    .orderBy(asc(messagingMessages.createdAt), asc(messagingMessages.id));
  if (rows.length !== ids.length) throw new AccessDeniedError();
  const conversationIds = [...new Set(rows.map((row) => row.conversationId))];
  const conversations = [];
  for (const id of conversationIds) conversations.push(await loadConversation(db, identity, id));
  const conversation = conversations[0]!;
  if (conversations.length > 1)
    throw new ValidationError(
      "All messages must be in one conversation. Messages cannot move to another conversation.",
    );
  await requireDiscussionPost(ctx, conversation);
  await requireMutableMeetingMessages(db, ids);
  const source = rows[0]!.threadId;
  if (rows.some((row) => row.threadId !== source))
    throw new ValidationError(
      "All messages must be in the same place: the top level or one thread. Move each group with its own call.",
    );

  const steps: { ids: string[]; threadId: string | null }[] = [];
  let destination: string | null;
  if (move.to === "thread") {
    const threadId = move.threadId;
    if (!threadId)
      throw new ValidationError("Set threadId to the root message ID of the thread to move into.");
    if (ids.includes(threadId))
      throw new ValidationError("threadId cannot be one of the messages to move.");
    if (threadId === source)
      throw new ValidationError("These messages are already in that thread.");
    const [root] = await db
      .select({ deletedAt: messagingMessages.deletedAt })
      .from(messagingMessages)
      .where(
        and(
          eq(messagingMessages.conversationId, conversation.id),
          eq(messagingMessages.id, threadId),
          isNull(messagingMessages.threadId),
        ),
      );
    if (!root || root.deletedAt)
      throw new ValidationError(
        "threadId must be a live top-level message in the same conversation as the messages.",
      );
    destination = threadId;
    steps.push({ ids, threadId });
  } else {
    if (move.threadId) throw new ValidationError('Leave out threadId unless to is "thread".');
    if (move.to === "top_level") {
      if (source === null)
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
      steps.push({ ids: rest, threadId: first! });
    }
  }
  const replies = steps.flatMap((step) => (step.threadId ? step.ids : []));
  await requireMovableRoots(db, conversation.id, replies);
  return { conversation, ids, source, steps, destination };
}

/**
 * Moves messages inside one conversation: into a thread, to the top level, or into a new thread
 * that starts at the earliest message. With `to: "channel"`, moves whole threads to another
 * channel. Messages keep their author, time, reactions, files and references. A move wakes no
 * agent and notifies no one.
 */
export async function moveMessages(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  move: MessageMove,
) {
  if (move.to === "channel") return transferThreads(ctx, identity, move);
  const { db } = ctx;
  const { conversation, ids, source, steps, destination } = await planMessageMove(
    ctx,
    identity,
    move,
  );
  try {
    for (const step of steps) {
      const moved = await db
        .update(messagingMessages)
        .set({ threadId: step.threadId })
        .where(
          and(
            eq(messagingMessages.conversationId, conversation.id),
            inArray(messagingMessages.id, step.ids),
            source === null
              ? isNull(messagingMessages.threadId)
              : eq(messagingMessages.threadId, source),
            isNull(messagingMessages.deletedAt),
          ),
        )
        .returning({ id: messagingMessages.id });
      if (moved.length !== step.ids.length) throw new ConflictError(changed);
    }
  } catch (error) {
    if (
      error instanceof Error &&
      (isForeignKeyViolation(error, "messaging_thread_root_fk") ||
        (postgresErrorCode(error) === "23514" &&
          violatedConstraint(error) === "messaging_thread_root_check"))
    )
      throw new ValidationError(startsThread);
    throw error;
  }

  for (const hint of messageChangeHints({
    conversationId: conversation.id,
    organizationId: conversation.organizationId,
  }))
    ctx.effects.hint(hint);
  await hintDiscussionChange(ctx, conversation);
  return { conversationId: conversation.id, threadId: destination, messageIds: ids };
}
