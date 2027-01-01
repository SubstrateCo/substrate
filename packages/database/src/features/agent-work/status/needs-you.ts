import {
  earliestRefresh,
  type AgentAttentionTurnView,
  type AgentNeedsYou,
  type AgentUncertainItemView,
  type AgentCollaborationCheckpoint,
} from "@substrate/contracts/agent-work";

import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { toIsoOrNull } from "../../../core/values";
import { collaborationCheckpointCondition } from "../owner/collaboration";
import { executionWarnings, heldReplies, pendingReply } from "../owner/execution-limits";
import { agentSessions } from "../queue/sessions.schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { answerableBy, ownedRequests, requestViews } from "../requests/request-views";
import { agentRequests } from "../requests/requests.schema";
import { routinesAwaitingApproval } from "../routines/awaiting-approval";
import { routineView } from "../routines/routines";
import { agentRoutines } from "../routines/routines.schema";
import { agentTurns } from "../turns/turns.schema";
import { visibleAmong, workPlace } from "./status";
import { and, desc, eq, exists, isNotNull, sql, type SQLWrapper } from "drizzle-orm";

/** The Needs you list shows at most this many requests, turns and uncertain items. */
const listLimit = sql.raw("100");

const sessionPlaceColumns = {
  originConversationId: agentSessions.originConversationId,
  originThreadId: agentSessions.originThreadId,
  destinationConversationId: agentSessions.destinationConversationId,
  destinationThreadId: agentSessions.destinationThreadId,
};

function attentionTurns(db: DatabaseExecutor, identity: SessionIdentity) {
  type Checkpoint = Pick<
    AgentCollaborationCheckpoint,
    "revision" | "steps" | "limit" | "pending" | "completed" | "reportedTokens" | "reason"
  >;
  const query = (checkpoint: boolean) =>
    db
      .select({
        collaboration: checkpoint
          ? sql<Checkpoint | null>`json_build_object(
        'revision',${agentTurns.collaborationRevision},
        'steps',${agentTurns.collaborationSteps}, 'limit',${agentTurns.collaborationLimit},
        'pending',(select count(*) from ${agentWorkItems} i where i.collaboration_root_turn_id=${agentTurns.id}
          and i.status in ('pending','confirmed_unconsumed')),
        'completed',(select count(*) from ${agentTurns} child where child.collaboration_root_turn_id=${agentTurns.id}
          and child.id<>${agentTurns.id} and child.status='completed'),
        'reportedTokens',case when exists (
          select 1 from ${agentTurns} child where
            (child.id=${agentTurns.id} or child.collaboration_root_turn_id=${agentTurns.id})
            and child.started_at is not null and
            (child.status in ('running','waiting','stopping') or
              (child.usage->>'totalTokens' is null and child.usage->>'inputTokens' is null and child.usage->>'outputTokens' is null))
          ) then null else ${agentTurns.goalTokens} end,
        'reason',case when ${agentTurns.collaborationSteps}>=${agentTurns.collaborationLimit}
          then 'step_limit' else 'queue_limit' end)`
          : sql<Checkpoint | null>`null`,
        turn: {
          id: agentTurns.id,
          userAgentId: agentTurns.userAgentId,
          sessionId: agentTurns.sessionId,
          kind: agentTurns.kind,
          attentionReason: agentTurns.attentionReason,
          error: sql<
            string | null
          >`case when ${agentSessions.kind} = 'memory' and ${agentTurns.attentionReason} = 'memory_capacity' then ${agentTurns.error} else left(${agentTurns.error}, 1024) end`,
          sessionKind: agentSessions.kind,
          quotaFailure: agentTurns.quotaFailure,
          createdAt: agentTurns.createdAt,
          finishedAt: agentTurns.finishedAt,
        },
        session: sessionPlaceColumns,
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
          checkpoint
            ? collaborationCheckpointCondition
            : sql`${agentTurns.status} = 'needs_attention'`,
        ),
      )
      .orderBy(desc(agentTurns.createdAt), desc(agentTurns.id))
      .limit(100);
  return query(false).unionAll(query(true));
}

function uncertainItems(db: DatabaseExecutor, identity: SessionIdentity) {
  return db
    .select({
      item: {
        id: agentWorkItems.id,
        userAgentId: agentWorkItems.userAgentId,
        turnId: agentWorkItems.turnId,
        source: agentWorkItems.source,
        createdAt: agentWorkItems.createdAt,
      },
      session: sessionPlaceColumns,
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
        sql`${agentWorkItems.status} = 'uncertain'`,
      ),
    )
    .orderBy(desc(agentWorkItems.createdAt), desc(agentWorkItems.id))
    .limit(100);
}

/**
 * The keys `needsYouItems(await queryNeedsYou(...), await statusViews(...))` counts, as
 * `(organization_id, key)` rows for
 * each of the owner's organizations, in one statement whose text does not depend on the work.
 * It selects only IDs: the Needs you list's joins to sessions, actors
 * and user agents always match through the provenance foreign keys, and redaction changes what a
 * row shows, not whether it is listed.
 * It repeats the rules of `queryNeedsYou` and `needsYouItems`; `needs-you.test.ts` checks that
 * both give the same keys, so change them together.
 */
export function needsYouKeys(
  ownerUserId: string | SQLWrapper,
  organizationIds: string[] | SQLWrapper,
) {
  const organizations = sql`${Array.isArray(organizationIds) ? sql.param(organizationIds) : organizationIds}::text[]`;
  const owned = (table: typeof agentRequests | typeof agentTurns | typeof agentWorkItems) =>
    sql`${table.ownerUserId} = ${ownerUserId} AND ${table.organizationId} = ANY(${organizations})`;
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
    ), collaborations AS (
      SELECT ${agentTurns.organizationId} AS organization_id, ${agentTurns.id} AS id,
        ${agentTurns.userAgentId} AS user_agent_id, ${position(agentTurns)} AS position
      FROM ${agentTurns}
      WHERE ${owned(agentTurns)} AND ${collaborationCheckpointCondition}
    ), listed AS (
      SELECT organization_id, 'request:' || id::text AS key, user_agent_id
      FROM requests WHERE position <= ${listLimit}
      UNION ALL
      SELECT organization_id, 'turn:' || id::text, user_agent_id
      FROM turns WHERE position <= ${listLimit}
      UNION ALL
      SELECT organization_id, 'collaboration:' || id::text, user_agent_id
      FROM collaborations WHERE position <= ${listLimit}
      UNION ALL
      SELECT organization_id, 'item:' || id::text, user_agent_id
      FROM items WHERE position <= ${listLimit} AND NOT EXISTS (
        SELECT 1 FROM turns WHERE turns.position <= ${listLimit}
          AND turns.organization_id = items.organization_id AND turns.id = items.turn_id)
    )
    SELECT organization_id, key FROM listed
    UNION ALL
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
): Promise<AgentNeedsYou> {
  const now = Date.now();
  const answerable = answerableBy("answer");
  const open = db
    .select({ id: agentRequests.id })
    .from(agentRequests)
    .where(and(ownedRequests(identity), answerable));
  const replies = db
    .select({ id: agentWorkItems.id })
    .from(agentWorkItems)
    .where(and(pendingReply(identity), isNotNull(agentWorkItems.goalTurnId)));
  const attention = attentionTurns(db, identity);
  const uncertain = uncertainItems(db, identity);
  const approval = routinesAwaitingApproval(db, identity.userId, [identity.organizationId], {
    routine: agentRoutines,
    agent: { name: userAgents.name, actorId: agentRoutines.agentActorEntityId },
  })
    .orderBy(desc(agentRoutines.updatedAt), desc(agentRoutines.id))
    .limit(100);
  // Check all sources together before loading details or resolving conversation access.
  const found = (
    await db.execute<{
      requests: boolean;
      work: boolean;
      items: boolean;
      routines: boolean;
      limits: boolean;
    }>(sql`SELECT ${exists(open)} AS requests, ${exists(attention)} AS work,
    ${exists(uncertain)} AS items, ${exists(approval)} AS routines, ${exists(replies)} AS limits`)
  )[0]!;
  const [requests, work, items, routines, limits] = await Promise.all([
    found.requests ? requestViews(db, identity, answerable) : [],
    found.work ? attention : [],
    found.items ? uncertain : [],
    found.routines ? approval : [],
    found.limits ? heldReplies(db, { kind: "owner", identity }).limit(100) : [],
  ]);
  const turns = work.filter((row) => !row.collaboration);
  const visible = await visibleAmong(
    db,
    identity,
    [...work, ...items]
      .flatMap(({ session }) => [session.originConversationId, session.destinationConversationId])
      .concat(limits.map((row) => row.conversationId)),
  );
  return {
    routines: routines.map(({ routine, agent }) => ({
      routine: routineView(routine),
      agent,
      updatedAt: routine.updatedAt.toISOString(),
    })),
    limits: limits.map((row) => ({
      id: row.itemId,
      userAgentId: row.userAgentId,
      agent: { actorId: row.agentActorId, name: row.name },
      warning: { name: row.name, owner: executionWarnings(identity, [row])[0]!.owner },
      place:
        row.conversationId && visible.has(row.conversationId)
          ? { conversationId: row.conversationId, threadId: row.threadId }
          : null,
      createdAt: row.createdAt.toISOString(),
    })),
    collaborations: work.flatMap(({ collaboration, session, turn, agent }) =>
      collaboration
        ? [
            {
              ...collaboration,
              id: turn.id,
              userAgentId: turn.userAgentId,
              agent,
              place: workPlace(session, "interactive", visible),
              createdAt: turn.createdAt.toISOString(),
            },
          ]
        : [],
    ),
    requests,
    turns: turns.map(({ turn, session, agent }): AgentAttentionTurnView => {
      const place = workPlace(session, turn.kind, visible);
      const showDetails =
        place || (!session.originConversationId && !session.destinationConversationId);
      return {
        id: turn.id,
        userAgentId: turn.userAgentId,
        agent,
        sessionId: turn.sessionId,
        attentionReason: turn.attentionReason,
        ...(turn.sessionKind === "memory" && { memoryReview: true }),
        error: showDetails ? turn.error : null,
        quotaFailure: showDetails ? turn.quotaFailure : null,
        place,
        createdAt: turn.createdAt.toISOString(),
        finishedAt: toIsoOrNull(turn.finishedAt),
      };
    }),
    items: items.map(({ item, session, agent }): AgentUncertainItemView => ({
      id: item.id,
      userAgentId: item.userAgentId,
      agent,
      turnId: item.turnId,
      source: item.source,
      place: workPlace(session, "interactive", visible),
      createdAt: item.createdAt.toISOString(),
    })),
    refreshInMs: earliestRefresh([
      ...requests.map((request) =>
        request.expiresAt ? Math.max(0, Date.parse(request.expiresAt) - now) : null,
      ),
      ...routines.map(({ routine }) =>
        routine.expiresAt ? Math.max(0, routine.expiresAt.getTime() - now) : null,
      ),
    ]),
  };
}
