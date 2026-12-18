import { userAgents } from "../../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import { messagingMessages } from "../../../messaging/schema";
import { agentWorkItems } from "../../queue/work-items.schema";
import type { MessageTrigger } from "../admission";
import { sql } from "drizzle-orm";

/**
 * An accepted owner input, optionally followed by replies from that same agent.
 * Another speaker breaks the exchange. Never infer authority from speaking last.
 */
export async function recentAssignment(
  db: DatabaseExecutor,
  { message, organizationId }: MessageTrigger,
  userId: string,
) {
  const rows = await db.execute<{ actor: string; answered: boolean }>(sql`
    with recent as (
      select id, author_actor_entity_id, created_at, edited_at
      from ${messagingMessages}
      where conversation_id=${message.conversationId}
        and (thread_id=${message.threadId} or id=${message.threadId})
        and deleted_at is null
        and created_at >= ${message.createdAt.toISOString()}::timestamptz - interval '30 minutes'
        and (created_at,id) < (select created_at,id from ${messagingMessages} where id=${message.id})
      order by created_at desc,id desc limit 8
    ), assignment as (
      select * from recent where author_actor_entity_id=(select author_actor_entity_id from ${messagingMessages} where id=${message.id})
      order by created_at desc,id desc limit 1
    ), recipients as (
      select w.agent_actor_entity_id as actor, a.created_at, a.id from assignment a
      join ${userAgents} u on u.user_id=${userId} and u.organization_id=${organizationId}
      join ${agentWorkItems} w on w.user_agent_id=u.id and w.dedupe_key='msg:' || a.id::text
      where w.owner_user_id=${userId} and w.organization_id=${organizationId}
        and w.source='owner_message' and a.edited_at is null
        and w.status not in ('expired','dropped','superseded')
    )
    select a.actor, exists (
      select 1 from recent r where (r.created_at,r.id)>(a.created_at,a.id)
    ) as answered
    from recipients a
    where not exists (select 1 from recent r where (r.created_at,r.id)>(a.created_at,a.id)
        and r.author_actor_entity_id not in (select actor from recipients))
  `);
  return rows;
}

export function isWithdrawalMessage(body: string) {
  return /^(?:actually,? )?(?:don['’]t|never ?mind|cancel that|ignore that)[.! ]*$/i.test(
    body.trim(),
  );
}

export function acknowledgment(text: string) {
  return /^(?:thanks(?: a lot)?|thank you|got it|noted|👍|🙏)[.! ]*$/iu.test(text);
}

export function continuationIntent(text: string) {
  if (
    text.length > 1024 ||
    /\b(?:both|everyone|all of you|new topic|unrelated|someone|anyone)\b/i.test(text)
  )
    return;
  const request = text.replace(/^(?:(?:ok(?:ay)?|yes|please)[, ]+)+/i, "");
  if (/^(?:also|and|include|focus on|check|plus)\b/i.test(request)) return "supplement";
  if (
    /^(?:in [^,.?!\n]{1,48} )?(?:implement|continue|proceed|revise|update|fix|add|remove|change|show|make|use|keep|try|shorter|longer|go ahead|what about|status update|(?:can|could|would) (?:we|you))\b/i.test(
      request,
    )
  )
    return "follow-up";
}

/** A shortened name needs direct address and a unique match among participants. */
export function shortAddress(text: string) {
  return (
    /^(?:hey\s+)?([\p{L}\p{N}]{3,}),\s+/iu.exec(text)?.[1]?.toLowerCase() ??
    /,\s*([\p{L}\p{N}]{3,})[?!.]*$/u.exec(text)?.[1]?.toLowerCase()
  );
}
