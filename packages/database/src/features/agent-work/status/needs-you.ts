import {
  earliestRefresh,
  type AgentAttentionTurnView,
  type AgentNeedsYou,
  type AgentUncertainItemView,
} from "@substrate/contracts/agent-work";

import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { externalRequests } from "../../external-assistants/requests/requests.schema";
import { externalNeedsYou, openExternalRequest } from "../../external-assistants/requests/views";
import { agentSessions } from "../queue/sessions.schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { answerableBy, requestViews } from "../requests/request-views";
import { agentRequests } from "../requests/requests.schema";
import { agentTurns } from "../turns/turns.schema";
import { visibleAmong, workPlace } from "./status";
import { and, desc, eq, sql } from "drizzle-orm";

const iso = (value: Date | null) => value?.toISOString() ?? null;
/** The Needs you list shows at most this many requests, turns and uncertain items. */
const listLimit = sql.raw("100");

async function attentionTurns(db: DatabaseExecutor, identity: SessionIdentity) {
  return db
    .select({
      turn: agentTurns,
      session: agentSessions,
      agent: { actorId: actors.entityId, name: userAgents.name },
    })
    .from(agentTurns)
    .innerJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
    .innerJoin(actors, eq(actors.entityId, agentTurns.agentActorEntityId))
    .innerJoin(userAgents, eq(userAgents.id, agentTurns.userAgentId))
    .where(
      and(
        eq(agentTurns.ownerUserId, identity.userId),
        eq(agentTurns.organizationId, identity.organizationId),
        eq(agentTurns.status, "needs_attention"),
      ),
    )
    .orderBy(desc(agentTurns.createdAt), desc(agentTurns.id))
    .limit(100);
}

async function uncertainItems(db: DatabaseExecutor, identity: SessionIdentity) {
  return db
    .select({
      item: agentWorkItems,
      session: agentSessions,
      agent: { actorId: actors.entityId, name: userAgents.name },
    })
    .from(agentWorkItems)
    .innerJoin(agentSessions, eq(agentSessions.id, agentWorkItems.sessionId))
    .innerJoin(actors, eq(actors.entityId, agentWorkItems.agentActorEntityId))
    .innerJoin(userAgents, eq(userAgents.id, agentWorkItems.userAgentId))
    .where(
      and(
        eq(agentWorkItems.ownerUserId, identity.userId),
        eq(agentWorkItems.organizationId, identity.organizationId),
        eq(agentWorkItems.status, "uncertain"),
      ),
    )
    .orderBy(desc(agentWorkItems.createdAt), desc(agentWorkItems.id))
    .limit(100);
}

/**
 * The keys `needsYouItems(await queryNeedsYou(...), await statusViews(...))` counts, as
 * `(organization_id, key)` rows for
 * each of the owner's organizations, in one statement whose text does not depend on the work.
 * It reads each table once and selects only IDs: the Needs you list's joins to sessions, actors
 * and user agents always match through the provenance foreign keys, and redaction changes what a
 * row shows, not whether it is listed.
 * It repeats the rules of `queryNeedsYou` and `needsYouItems`; `needs-you.test.ts` checks that
 * both give the same keys, so change them together.
 */
export function needsYouKeys(ownerUserId: string, organizationIds: string[]) {
  const organizations = sql`${sql.param(organizationIds)}::text[]`;
  const owned = (table: typeof agentRequests | typeof agentTurns | typeof agentWorkItems) =>
    sql`${table.ownerUserId} = ${ownerUserId} AND ${table.organizationId} = ANY(${organizations})`;
  // The list's order and limit, applied in each organization.
  const position = (table: typeof agentRequests | typeof agentTurns | typeof agentWorkItems) =>
    sql`row_number() OVER (PARTITION BY ${table.organizationId}
      ORDER BY ${table.createdAt} DESC, ${table.id} DESC)`;
  return sql`
    WITH requests AS (
      SELECT ${agentRequests.organizationId} AS organization_id, ${agentRequests.id} AS id,
        ${agentRequests.userAgentId} AS user_agent_id, ${position(agentRequests)} AS position
      FROM ${agentRequests}
      WHERE ${owned(agentRequests)} AND ${answerableBy("answer")}
    ), turns AS (
      SELECT ${agentTurns.organizationId} AS organization_id, ${agentTurns.id} AS id,
        ${agentTurns.userAgentId} AS user_agent_id, ${position(agentTurns)} AS position
      FROM ${agentTurns}
      WHERE ${owned(agentTurns)} AND ${agentTurns.status} = 'needs_attention'
    ), items AS (
      SELECT ${agentWorkItems.organizationId} AS organization_id, ${agentWorkItems.id} AS id,
        ${agentWorkItems.userAgentId} AS user_agent_id, ${agentWorkItems.turnId} AS turn_id,
        ${position(agentWorkItems)} AS position
      FROM ${agentWorkItems}
      WHERE ${owned(agentWorkItems)} AND ${agentWorkItems.status} = 'uncertain'
    ), assistant_requests AS (
      -- The owner's assistants' open requests, the Needs you list's assistantRequests.
      SELECT ${externalRequests.organizationId} AS organization_id, ${externalRequests.id} AS id,
        row_number() OVER (PARTITION BY ${externalRequests.organizationId}
          ORDER BY ${externalRequests.createdAt} DESC, ${externalRequests.id} DESC) AS position
      FROM ${externalRequests}
      WHERE ${externalRequests.ownerUserId} = ${ownerUserId}
        AND ${externalRequests.organizationId} = ANY(${organizations}) AND ${openExternalRequest}
    ), listed AS (
      SELECT organization_id, 'request:' || id::text AS key, user_agent_id
      FROM requests WHERE position <= ${listLimit}
      UNION ALL
      SELECT organization_id, 'request:' || id::text, NULL
      FROM assistant_requests WHERE position <= ${listLimit}
      UNION ALL
      SELECT organization_id, 'turn:' || id::text, user_agent_id
      FROM turns WHERE position <= ${listLimit}
      UNION ALL
      -- An uncertain item of a listed turn is shown with that turn.
      SELECT organization_id, 'item:' || id::text, user_agent_id
      FROM items WHERE position <= ${listLimit} AND NOT EXISTS (
        SELECT 1 FROM turns WHERE turns.position <= ${listLimit}
          AND turns.organization_id = items.organization_id AND turns.id = items.turn_id)
    )
    SELECT organization_id, key FROM listed
    UNION ALL
    -- An agent that needs the owner for work the list does not show.
    SELECT ${actors.organizationId}, 'agent:' || ${userAgents.id}::text
    FROM ${userAgents}
    INNER JOIN ${actors} ON ${actors.userAgentId} = ${userAgents.id}
      AND ${actors.organizationId} = ${userAgents.organizationId}
      AND ${actors.organizationId} = ANY(${organizations})
    WHERE ${userAgents.userId} = ${ownerUserId} AND ${userAgents.deletedAt} IS NULL
      AND (EXISTS (SELECT 1 FROM requests WHERE requests.organization_id = ${actors.organizationId}
          AND requests.user_agent_id = ${userAgents.id})
        OR EXISTS (SELECT 1 FROM turns WHERE turns.organization_id = ${actors.organizationId}
          AND turns.user_agent_id = ${userAgents.id}))
      AND NOT EXISTS (SELECT 1 FROM listed WHERE listed.organization_id = ${actors.organizationId}
        AND listed.user_agent_id = ${userAgents.id})`;
}

/**
 * Attention counts this list through `needsYouKeys`, which repeats its rules in SQL;
 * `needs-you.test.ts` checks that both give the same keys, so change them together.
 */
export async function queryNeedsYou(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  /** Whether the owner has an external assistant here, from the workspace read. Only then are its requests read. */
  { externalAssistants = false }: { externalAssistants?: boolean } = {},
): Promise<AgentNeedsYou> {
  const now = Date.now();
  const [requests, turns, items, assistantRequests] = await Promise.all([
    requestViews(db, identity, answerableBy("answer")),
    attentionTurns(db, identity),
    uncertainItems(db, identity),
    externalAssistants ? externalNeedsYou(db, identity) : [],
  ]);
  const visible = await visibleAmong(
    db,
    identity,
    [...turns, ...items].flatMap(({ session }) => [
      session.originConversationId,
      session.destinationConversationId,
    ]),
  );
  return {
    requests,
    assistantRequests,
    turns: turns.map(({ turn, session, agent }): AgentAttentionTurnView => ({
      id: turn.id,
      userAgentId: turn.userAgentId,
      agent,
      sessionId: turn.sessionId,
      attentionReason: turn.attentionReason,
      place: workPlace(session, turn.kind, visible),
      createdAt: turn.createdAt.toISOString(),
      finishedAt: iso(turn.finishedAt),
    })),
    items: items.map(({ item, session, agent }): AgentUncertainItemView => ({
      id: item.id,
      userAgentId: item.userAgentId,
      agent,
      turnId: item.turnId,
      source: item.source,
      place: workPlace(session, "interactive", visible),
      createdAt: item.createdAt.toISOString(),
    })),
    // A request leaves the list when it expires. Agents come from the status list, which carries
    // its own refresh time.
    refreshInMs: earliestRefresh(
      [...requests, ...assistantRequests].map((request) =>
        request.expiresAt ? Math.max(0, Date.parse(request.expiresAt) - now) : null,
      ),
    ),
  };
}
