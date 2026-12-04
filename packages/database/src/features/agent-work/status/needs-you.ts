import type {
  AgentAttentionTurnView,
  AgentNeedsYou,
  AgentUncertainItemView,
} from "@substrate/contracts/agent-work";

import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { agentSessions } from "../queue/sessions.schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { answerableBy, requestViews } from "../requests/request-views";
import { agentTurns } from "../turns/turns.schema";
import { statusViews, visibleAmong, workPlace } from "./status";
import { and, desc, eq } from "drizzle-orm";

const iso = (value: Date | null) => value?.toISOString() ?? null;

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

export async function queryNeedsYou(
  db: DatabaseExecutor,
  identity: SessionIdentity,
): Promise<AgentNeedsYou> {
  const [requests, statuses, turns, items] = await Promise.all([
    requestViews(db, identity, answerableBy("answer")),
    statusViews(db, identity),
    attentionTurns(db, identity),
    uncertainItems(db, identity),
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
    agents: statuses.filter((status) => status.state === "needs_you"),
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
  };
}
