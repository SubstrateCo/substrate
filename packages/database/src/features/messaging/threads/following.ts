import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import type { MessagingSessionResolver } from "../../../core/session/messaging";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { loadConversation, threadRoot } from "../access";
import { messagingMessages } from "../schema";
import { messagingThreadFollowers } from "./following.schema";
import { and, eq, exists, is, isNull, or, sql, type SQLWrapper } from "drizzle-orm";
import { alias, PgTransaction } from "drizzle-orm/pg-core";

type Value = string | SQLWrapper;

/** Whether a message body mentions the actor, as `@[person:<actor>]` in any case. */
export const mentionsActor = (body: SQLWrapper, actorEntityId: Value) =>
  sql`strpos(lower(${body}), '@[person:' || lower(${actorEntityId}::text) || ']') > 0`;

/**
 * Whether the actor follows the thread. An explicit follow or unfollow wins. Otherwise a person
 * follows every thread of a direct message, and a thread they wrote in or were mentioned in.
 * Unread counts and reply notifications both use this rule.
 */
export function threadFollowed(
  db: DatabaseExecutor,
  thread: { conversationId: Value; threadId: Value; kind: Value },
  actorEntityId: Value,
) {
  const inThread = alias(messagingMessages, "followed_in_thread");
  const choice = db
    .select({ following: messagingThreadFollowers.following })
    .from(messagingThreadFollowers)
    .where(
      and(
        eq(messagingThreadFollowers.threadId, thread.threadId),
        eq(messagingThreadFollowers.actorEntityId, actorEntityId),
      ),
    );
  const implicit = or(
    sql`${thread.kind} IN ('dm', 'agent_dm')`,
    exists(
      db
        .select({ one: sql`1` })
        .from(inThread)
        .where(
          and(
            eq(inThread.conversationId, thread.conversationId),
            or(eq(inThread.id, thread.threadId), eq(inThread.threadId, thread.threadId)),
            isNull(inThread.deletedAt),
            or(
              eq(inThread.authorActorEntityId, actorEntityId),
              mentionsActor(inThread.body, actorEntityId),
            ),
          ),
        ),
    ),
  );
  return sql<boolean>`coalesce((${choice}), ${implicit})`;
}

export function threadFollowingOperations(
  db: DatabaseExecutor,
  scope: Readonly<SessionIdentity>,
  authenticate: MessagingSessionResolver,
) {
  /** The thread root the person may see, with their following state. */
  async function threadState(tx: DatabaseExecutor, conversationId: string, threadId: string) {
    if (scope.actorEntityId) throw new AccessDeniedError();
    const { actor } = await authenticate(tx);
    const conversation = await loadConversation(tx, scope, conversationId);
    if (conversation.subjectEntityId)
      throw new ValidationError("Follow the record to follow its discussion.");
    const [state] = await tx
      .select({
        following: threadFollowed(
          tx,
          { conversationId, threadId, kind: conversation.kind },
          actor.entityId,
        ),
        explicit: sql<boolean>`EXISTS (SELECT 1 FROM ${messagingThreadFollowers}
          WHERE ${messagingThreadFollowers.threadId} = ${threadId}::uuid
            AND ${messagingThreadFollowers.actorEntityId} = ${actor.entityId}::uuid)`,
      })
      .from(messagingMessages)
      .where(threadRoot(conversationId, threadId));
    if (!state) throw new ValidationError("Thread must be a root message in this conversation.");
    return { actor, state };
  }
  return {
    /** Whether the person follows the thread, and whether by their own choice. */
    async threadFollowing(
      conversationId: string,
      threadId: string,
    ): Promise<{ following: boolean; explicit: boolean }> {
      return (await threadState(db, conversationId, threadId)).state;
    },
    /** Follows or unfollows a thread. The choice stands until the person changes it. */
    async setThreadFollowing(conversationId: string, threadId: string, following: boolean) {
      const work = async (tx: DatabaseExecutor) => {
        const { actor } = await threadState(tx, conversationId, threadId);
        // The same explicit choice again writes nothing and sends no hint. A first explicit
        // choice is written even when it matches the implicit state: it then stands.
        const changed = await tx
          .insert(messagingThreadFollowers)
          .values({
            conversationId,
            threadId,
            organizationId: scope.organizationId,
            actorEntityId: actor.entityId,
            following,
          })
          .onConflictDoUpdate({
            target: [messagingThreadFollowers.threadId, messagingThreadFollowers.actorEntityId],
            set: { following },
            setWhere: sql`${messagingThreadFollowers.following} IS DISTINCT FROM excluded.following`,
          })
          .returning({ threadId: messagingThreadFollowers.threadId });
        if (!changed.length) return { following, explicit: true };
        // Unread counts and the thread's following state change.
        effectsFor(tx).hint({
          audience: realtimeKeys.actor(scope.organizationId, actor.entityId),
          domain: "messaging",
          scope: "read",
          conversationId,
          threadId,
        });
        return { following, explicit: true };
      };
      return is(db, PgTransaction) ? work(db) : db.transaction(work);
    },
  };
}
