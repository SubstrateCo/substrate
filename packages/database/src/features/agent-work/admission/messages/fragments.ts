import type { DatabaseExecutor } from "../../../../core/executor";
import { messagingMessages } from "../../../messaging/schema";
import { sql, type SQLWrapper } from "drizzle-orm";

export type MessageRow = typeof messagingMessages.$inferSelect;

export const fragmentWindowMs = 2_000;

/**
 * Shared by the SQL lease, withdrawal, and evidence collection. Time alone cannot tell whether
 * two consecutive messages from the same speaker belong to one request.
 */
export const fragmentPattern =
  /^(also|and|only|including|include|group|except|plus|with|without|specifically|especially|focus on|but|using)([ ,:]|$)/i;

export const bareAgentMention = "^(@\\[agent:[^]]+\\]\\s*)+$";

/**
 * Keeps older fragments pending until the newest decision commits, including during lease recovery.
 */
export const hasLaterFragmentSql = sql`exists (
  select 1 from ${messagingMessages} newer
  where newer.thread_id = ${messagingMessages.threadId}
    and newer.conversation_id = ${messagingMessages.conversationId}
    and newer.author_actor_entity_id = ${messagingMessages.authorActorEntityId}
    and newer.origin_turn_id is not distinct from ${messagingMessages.originTurnId}
    and newer.attention_due_at is not null
    and newer.body ~* ${fragmentPattern.source}
    and not exists (
      select 1 from ${messagingMessages} between_posts
      where between_posts.thread_id = newer.thread_id and between_posts.deleted_at is null
        and (between_posts.created_at, between_posts.id) > (${messagingMessages.createdAt}, ${messagingMessages.id})
        and (between_posts.created_at, between_posts.id) < (newer.created_at, newer.id)
        and (between_posts.author_actor_entity_id <> newer.author_actor_entity_id
          or between_posts.attention_due_at is null
          or between_posts.body !~* ${fragmentPattern.source})
    )
    and (newer.created_at, newer.id) > (${messagingMessages.createdAt}, ${messagingMessages.id})
    and newer.created_at <= ${messagingMessages.createdAt} + interval '2 seconds'
)`;

/** Window expression checking if the same human author has a pending fragment within 2 seconds. */
export function hasPendingFragmentWindowSql(
  authorUserIdColumn: SQLWrapper,
  authorUserId: string,
  message: Pick<MessageRow, "id" | "createdAt">,
) {
  return sql<boolean>`bool_or(
    ${authorUserIdColumn} = ${authorUserId}
    and ${messagingMessages.id} <> ${message.id}
    and ${messagingMessages.attentionDueAt} is not null
    and ${messagingMessages.createdAt} >= ${message.createdAt.toISOString()}::timestamptz - interval '2 seconds'
  ) over ()`;
}

/** Collects contiguous pending continuation fragments immediately preceding `message`. */
export function collectPendingFragments(message: MessageRow, historyNewestFirst: MessageRow[]) {
  const messages = [message];
  for (const prior of historyNewestFirst) {
    if (!fragmentPattern.test(messages[0]!.body)) break;
    if (!prior.attentionDueAt || prior.editedAt || prior.threadId !== message.threadId) break;
    if (
      prior.authorActorEntityId !== message.authorActorEntityId ||
      prior.originTurnId !== message.originTurnId ||
      message.createdAt.getTime() - prior.createdAt.getTime() > fragmentWindowMs
    )
      break;
    messages.unshift(prior);
  }
  return messages;
}

/**
 * Withdraw only an immediately preceding, still-undecided request by this person.
 * Never cancel a running turn, or reach past another speaker.
 */
export async function withdrawPendingFragments(db: DatabaseExecutor, message: MessageRow) {
  const rows = await db.execute(sql`
    with recent as (
      select id, author_actor_entity_id, attention_due_at, created_at, body
      from ${messagingMessages}
      where conversation_id = ${message.conversationId} and deleted_at is null
        and (thread_id = ${message.threadId} or id = ${message.threadId})
        and (created_at, id) < (select created_at, id from ${messagingMessages} where id = ${message.id})
      order by created_at desc, id desc limit 9
    ), latest as (select * from recent order by created_at desc, id desc limit 1)
    update ${messagingMessages} m set attention_due_at = null
    from latest l where m.id in (select id from recent)
      and m.attention_due_at is not null
      and m.author_actor_entity_id = ${message.authorActorEntityId}
      and m.created_at >= l.created_at - interval '2 seconds'
      and not exists (
        select 1 from recent r
        where (r.created_at, r.id) > (m.created_at, m.id)
          and (r.author_actor_entity_id <> m.author_actor_entity_id
            or r.attention_due_at is null
            or r.body !~* ${fragmentPattern.source})
      )
    returning m.id`);
  return rows.length > 0;
}
