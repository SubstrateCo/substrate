import { requestMachine, type AgentRequestView } from "@substrate/contracts/agent-work";
import type { AgentAvatarCode } from "@substrate/contracts/agents";

import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { visibleConversations } from "../../messaging/access";
import { conversationDisplayName } from "../../messaging/display-name";
import { messagingConversations } from "../../messaging/schema";
import { inStates } from "../machine-sql";
import { deletedTargets, toRequestView } from "../views";
import { agentRequests } from "./requests.schema";
import { and, desc, eq, gt, or, sql, type SQL } from "drizzle-orm";

export function ownedRequests(identity: SessionIdentity) {
  return and(
    eq(agentRequests.ownerUserId, identity.userId),
    eq(agentRequests.organizationId, identity.organizationId),
  );
}

/**
 * The owner's request views. The statement checks conversation visibility once, in a CTE that the
 * join, the target check and `visibleConversationId` share. The CTE checks only the conversations
 * that the selected requests name. With `visibleConversationId`, there are no rows unless the owner
 * can see that conversation.
 */
export async function requestViews(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  where: SQL | undefined,
  { visibleConversationId }: { visibleConversationId?: string } = {},
): Promise<AgentRequestView[]> {
  const selected = and(ownedRequests(identity), where);
  const targets = sql`jsonb_object_keys(coalesce(${agentRequests.targetBasis}->'conversations', '{}'::jsonb))`;
  // An OR of hashed subqueries: Postgres filters by it before it runs the costly visibility check.
  const named = or(
    sql`${messagingConversations.id} IN (SELECT ${agentRequests.conversationId} FROM ${agentRequests} WHERE ${selected})`,
    sql`${messagingConversations.id}::text IN (SELECT ${targets} FROM ${agentRequests} WHERE ${selected})`,
    visibleConversationId ? eq(messagingConversations.id, visibleConversationId) : undefined,
  );
  const visible = db.$with("visible_conversations").as(
    db
      .select({ id: messagingConversations.id })
      .from(messagingConversations)
      .where(and(named, visibleConversations(db, identity))),
  );
  const visibleIds = sql`(SELECT ${visible.id} FROM ${visible})`;
  const rows = await db
    .with(visible)
    .select({
      request: agentRequests,
      agent: {
        actorId: actors.entityId,
        name: userAgents.name,
        avatar: sql<AgentAvatarCode>`${userAgents.avatarCode}`,
        provider: userAgents.provider,
      },
      conversationName: sql<
        string | null
      >`case when ${messagingConversations.id} is null then null else ${conversationDisplayName(db, identity)} end`,
      conversationKind: messagingConversations.kind,
      targetVisible: sql<boolean>`NOT EXISTS (SELECT 1 FROM ${targets} AS target(id) WHERE NOT target.id IN (SELECT ${visible.id}::text FROM ${visible}))`,
      deletedRecordIds: deletedTargets(agentRequests.targetBasis, agentRequests.organizationId),
    })
    .from(agentRequests)
    .innerJoin(
      actors,
      and(
        eq(actors.entityId, agentRequests.agentActorEntityId),
        eq(actors.organizationId, agentRequests.organizationId),
      ),
    )
    .innerJoin(userAgents, eq(userAgents.id, actors.userAgentId))
    .leftJoin(
      messagingConversations,
      and(
        eq(messagingConversations.id, agentRequests.conversationId),
        sql`${messagingConversations.id} IN ${visibleIds}`,
      ),
    )
    .where(
      and(
        selected,
        visibleConversationId ? sql`${visibleConversationId}::uuid IN ${visibleIds}` : undefined,
      ),
    )
    .orderBy(desc(agentRequests.createdAt), desc(agentRequests.id))
    .limit(100);
  return rows.map(toRequestView);
}

export const answerableBy = (event: "answer" | "decline" | "approve") =>
  and(
    inStates(agentRequests.status, requestMachine.from(event)),
    or(sql`${agentRequests.expiresAt} IS NULL`, gt(agentRequests.expiresAt, sql`now()`)),
  );
const answerableRequest = answerableBy("answer");

export function queryConversationRequests(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  conversationId: string,
) {
  return requestViews(
    db,
    identity,
    or(
      and(
        eq(agentRequests.conversationId, conversationId),
        or(answerableRequest, gt(agentRequests.createdAt, sql`now() - interval '1 day'`)),
      ),
      and(
        eq(agentRequests.status, "executed"),
        sql`${agentRequests.outcome}->'receipt'->>'kind' = 'message'`,
        sql`${agentRequests.outcome}->'receipt'->>'conversationId' = ${conversationId}`,
      ),
    ),
    { visibleConversationId: conversationId },
  );
}
