import { userAgents } from "../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { agentTurns } from "../turns.schema";
import { liveStatuses } from "./held-turn";
import { and, eq, inArray } from "drizzle-orm";

export async function availableDeviceSlots(db: DatabaseExecutor, deviceId: string, limit = 3) {
  const live = await db
    .select({ slot: agentTurns.deviceSlot })
    .from(agentTurns)
    .where(and(eq(agentTurns.leaseDeviceId, deviceId), inArray(agentTurns.status, liveStatuses)));
  if (live.length >= limit || live.some((turn) => turn.slot >= limit)) return [];
  const occupied = new Set(live.map((turn) => turn.slot));
  return Array.from({ length: limit }, (_, slot) => slot).filter((slot) => !occupied.has(slot));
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
  // Lowering the limit lets existing turns drain, including slots above the new limit.
  if (live.length >= agent.limit || live.some((turn) => turn.slot >= agent.limit)) return [];
  const occupied = new Set(live.map((turn) => turn.slot));
  return Array.from({ length: agent.limit }, (_, slot) => slot).filter(
    (slot) => !occupied.has(slot),
  );
}
