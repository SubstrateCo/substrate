import type { DatabaseExecutor } from "../../../../core/executor";
import {
  pairKey,
  readablePairsQuery,
  type ReadPair,
} from "../../../../core/permissions/readable-pairs";
import {
  conversationPairKey,
  visibleConversationPairsQuery,
  type ConversationPair,
} from "../access";
import { objectBindingLive } from "../object-binding-live";
import { agentObjectBindings } from "../object-bindings.schema";
import { agentSubscriptions } from "../subscriptions.schema";
import type { SubscriptionMatch } from "./match";
import { sql } from "drizzle-orm";

/** Read source visibility and current binding authority together, including on replay. */
export async function matchVisibility(
  db: DatabaseExecutor,
  organizationId: string,
  matches: SubscriptionMatch[],
) {
  if (!matches.length)
    return {
      readable: new Set<string>(),
      visibleConversations: new Set<string>(),
      current: matches,
    };
  const records = new Map<string, ReadPair>();
  const conversations = new Map<string, ConversationPair>();
  for (const { subscription, events } of matches) {
    const { agentActorEntityId: actorEntityId, ownerUserId } = subscription;
    for (const event of events) {
      if (event.entityId !== undefined) {
        const pair = { actorEntityId, entityId: event.entityId };
        records.set(pairKey(pair), pair);
      } else {
        const pair = { actorEntityId, ownerUserId, conversationId: event.conversationId };
        conversations.set(conversationPairKey(pair), pair);
      }
    }
  }
  const readable = readablePairsQuery(db, organizationId, [...records.values()]);
  const visible = visibleConversationPairsQuery(db, organizationId, [...conversations.values()]);
  const currentMatches = db.select({ key: sql<string>`m.key` }).from(
    sql`jsonb_to_recordset(${JSON.stringify(
      matches.map(({ subscription, events }, index) => ({
        key: String(index),
        actorEntityId: subscription.agentActorEntityId,
        organizationId: subscription.organizationId,
        ref: {
          subscriptionId: subscription.id,
          revision: subscription.revision,
          activityIds: events.flatMap((event) => event.activityId ?? []),
        },
      })),
    )}::jsonb) as m(key text, "actorEntityId" uuid, "organizationId" text, ref jsonb)`,
  ).where(sql`not exists (
      select 1 from ${agentObjectBindings} b where b.organization_id=m."organizationId"
        and b.subscription_id=(m.ref->>'subscriptionId')::uuid
    ) or (
      ${objectBindingLive(sql`m."organizationId"`, sql`m."actorEntityId"`, sql`m.ref`)}
      and exists (select 1 from ${agentSubscriptions} sub
        where sub.organization_id=m."organizationId" and sub.id=(m.ref->>'subscriptionId')::uuid
          and sub.revision=(m.ref->>'revision')::integer and sub.status='active'
          and sub.created_by='owner')
    )`);
  const rows = await db.execute<{ kind: string; key: string }>(sql`
    select 'record' as kind, p."actorEntityId" || ':' || p."entityId" as key
      from (${readable}) p
    union all
    select 'conversation' as kind, p."actorEntityId" || ':' || p.id as key
      from (${visible}) p
    union all
    select 'match' as kind, p.key from (${currentMatches}) p
  `);
  const keys = (kind: string) =>
    new Set(rows.filter((row) => row.kind === kind).map((row) => row.key));
  const current = keys("match");
  return {
    readable: keys("record"),
    visibleConversations: keys("conversation"),
    current: matches.filter((_, index) => current.has(String(index))),
  };
}
