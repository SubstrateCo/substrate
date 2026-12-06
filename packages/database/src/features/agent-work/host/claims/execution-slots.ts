import { userAgents } from "../../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import { agentTurns } from "../../turns/turns.schema";
import { liveStatuses } from "../held-turn";
import { and, eq, inArray } from "drizzle-orm";

/** The free slots below `limit`, given the slots of the live turns that share them. */
export function availableSlots(live: { slot: number }[], limit: number) {
  // Lowering the limit lets existing turns drain, including slots above the new limit.
  if (live.length >= limit || live.some((turn) => turn.slot >= limit)) return [];
  const occupied = new Set(live.map((turn) => turn.slot));
  return Array.from({ length: limit }, (_, slot) => slot).filter((slot) => !occupied.has(slot));
}

export async function availableDeviceSlots(db: DatabaseExecutor, deviceId: string, limit = 3) {
  const live = await db
    .select({ slot: agentTurns.deviceSlot })
    .from(agentTurns)
    .where(and(eq(agentTurns.leaseDeviceId, deviceId), inArray(agentTurns.status, liveStatuses)));
  return availableSlots(live, limit);
}

/** `availableAgentSlots` of several agents in two reads. */
export async function availableAgentSlotsOf(db: DatabaseExecutor, userAgentIds: string[]) {
  if (!userAgentIds.length) return new Map<string, number[]>();
  const agents = await db
    .select({ id: userAgents.id, limit: userAgents.maxConcurrentTurns })
    .from(userAgents)
    .where(inArray(userAgents.id, userAgentIds));
  const live = await db
    .select({ userAgentId: agentTurns.userAgentId, slot: agentTurns.executionSlot })
    .from(agentTurns)
    .where(
      and(inArray(agentTurns.userAgentId, userAgentIds), inArray(agentTurns.status, liveStatuses)),
    );
  return new Map(
    agents.map((agent) => [
      agent.id,
      availableSlots(
        live.filter((turn) => turn.userAgentId === agent.id),
        agent.limit,
      ),
    ]),
  );
}

/** The unique live-agent-slot index arbitrates concurrent claims of these candidates. */
export async function availableAgentSlots(db: DatabaseExecutor, userAgentId: string) {
  const [agent] = await db
    .select({ limit: userAgents.maxConcurrentTurns })
    .from(userAgents)
    .where(eq(userAgents.id, userAgentId));
  if (!agent) return [];
  const live = await db
    .select({ slot: agentTurns.executionSlot })
    .from(agentTurns)
    .where(and(eq(agentTurns.userAgentId, userAgentId), inArray(agentTurns.status, liveStatuses)));
  return availableSlots(live, agent.limit);
}
