import type { DatabaseExecutor } from "../../../../core/executor";
import { messagingMessages } from "../../../messaging/schema";
import { sql, type SQLWrapper } from "drizzle-orm";

export type MessageRow = typeof messagingMessages.$inferSelect;

const fragmentWindowMs = 2_000;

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
    const head = messages[0]!;
    if (!fragmentPattern.test(head.body)) break;
    if (!prior.attentionDueAt || prior.editedAt || prior.threadId !== message.threadId) break;
    if (
      prior.authorActorEntityId !== message.authorActorEntityId ||
      prior.originTurnId !== message.originTurnId ||
      head.createdAt.getTime() - prior.createdAt.getTime() > fragmentWindowMs
    )
      break;
    messages.unshift(prior);
  }
  return messages;
}

/**
 * Clears `attention_due_at` on contiguous preceding pending fragments that belonged to `messageId`'s
 * burst, preventing the head request from being unblocked and dispatched without its tail fragment.
 */
export async function clearPriorPendingFragments(db: DatabaseExecutor, messageId: string) {
  await db.execute(sql`
    with recursive anchor as (
      select id, conversation_id, thread_id, author_actor_entity_id, origin_turn_id, created_at, body
      from ${messagingMessages}
      where id = ${messageId} and thread_id is not null
    ), recent as (
      select m.id, m.author_actor_entity_id, m.origin_turn_id, m.attention_due_at, m.created_at, m.body,
             row_number() over (order by m.created_at desc, m.id desc) as rn
      from ${messagingMessages} m
      join anchor a on m.conversation_id = a.conversation_id and m.thread_id = a.thread_id
      where m.deleted_at is null
        and (m.created_at, m.id) < (a.created_at, a.id)
      order by m.created_at desc, m.id desc limit 9
    ), chain as (
      select id, author_actor_entity_id, origin_turn_id, created_at, body, 0::bigint as rn
      from anchor
      union all
      select r.id, r.author_actor_entity_id, r.origin_turn_id, r.created_at, r.body, r.rn
      from recent r
      join chain c on r.rn = c.rn + 1
      where c.body ~* ${fragmentPattern.source}
        and r.attention_due_at is not null
        and r.author_actor_entity_id = c.author_actor_entity_id
        and r.origin_turn_id is not distinct from c.origin_turn_id
        and c.created_at <= r.created_at + interval '2 seconds'
    )
    update ${messagingMessages} m set attention_due_at = null
    where m.id in (select id from chain where rn > 0)`);
}

/**
 * Withdraw only an immediately preceding, still-undecided request by this person.
 * Never cancel a running turn, or reach past another speaker.
 */
export async function withdrawPendingFragments(db: DatabaseExecutor, message: MessageRow) {
  const rows = await db.execute(sql`
    with recursive recent as (
      select id, thread_id, author_actor_entity_id, origin_turn_id, attention_due_at, created_at, body,
             row_number() over (order by created_at desc, id desc) as rn
      from ${messagingMessages}
      where conversation_id = ${message.conversationId} and deleted_at is null
        and (thread_id = ${message.threadId} or id = ${message.threadId})
        and (created_at, id) < (select created_at, id from ${messagingMessages} where id = ${message.id})
      order by created_at desc, id desc limit 9
    ), chain as (
      select id, thread_id, author_actor_entity_id, origin_turn_id, created_at, body, rn
      from recent
      where rn = 1
        and attention_due_at is not null
        and author_actor_entity_id = ${message.authorActorEntityId}
      union all
      select r.id, r.thread_id, r.author_actor_entity_id, r.origin_turn_id, r.created_at, r.body, r.rn
      from recent r
      join chain c on r.rn = c.rn + 1
      where c.body ~* ${fragmentPattern.source}
        and r.attention_due_at is not null
        and r.thread_id is not distinct from c.thread_id
        and r.author_actor_entity_id = c.author_actor_entity_id
        and r.origin_turn_id is not distinct from c.origin_turn_id
        and c.created_at <= r.created_at + interval '2 seconds'
    )
    update ${messagingMessages} m set attention_due_at = null
    where m.id in (select id from chain)
    returning m.id`);
  return rows.length > 0;
}
