import { externalAssistants } from "../../core/actors/external-assistants.schema";
import { actors } from "../../core/actors/schema";
import { userAgents } from "../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../core/executor";
import { eq, sql, type SQLWrapper } from "drizzle-orm";

type AgentDefinition = { id: SQLWrapper; userId: SQLWrapper };

/**
 * The owner of an agent actor: the user of its agent or of its external assistant. Needs both
 * tables left-joined to the actor, as `joinActorAccount` joins them, or the given aliases.
 */
export function agentOwnerUserId(
  agent: AgentDefinition = userAgents,
  assistant: AgentDefinition = externalAssistants,
) {
  return sql<string | null>`coalesce(${agent.userId}, ${assistant.userId})`;
}

/**
 * The ID with which the user adds their own agent or external assistant, and null for anyone
 * else's actor. Needs the joins of `agentOwnerUserId`.
 */
export function ownAgentId(
  userId: string,
  agent: AgentDefinition = userAgents,
  assistant: AgentDefinition = externalAssistants,
) {
  return sql<string | null>`case when ${agentOwnerUserId(agent, assistant)} = ${userId}
    then coalesce(${agent.id}, ${assistant.id}) end`;
}

/** The actor IDs of the user's own agents and external assistants, as a subquery. */
export function ownedAgentActorIds(db: DatabaseExecutor, userId: string) {
  return db
    .select({ id: actors.entityId })
    .from(actors)
    .leftJoin(userAgents, eq(userAgents.id, actors.userAgentId))
    .leftJoin(externalAssistants, eq(externalAssistants.id, actors.externalAssistantId))
    .where(eq(agentOwnerUserId(), userId));
}
