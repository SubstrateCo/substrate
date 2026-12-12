import { userAgents } from "../../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import { agentTurns } from "../../turns/turns.schema";
import { runWorkflow, step } from "../../workflow";
import { liveStatuses } from "../held-turn";
import { and, eq, inArray } from "drizzle-orm";
import { Effect } from "effect";

/** The free slots below `limit`, given the slots of the live turns that share them. */
export function availableSlots(live: { slot: number }[], limit: number) {
  if (live.length >= limit || live.some((turn) => turn.slot >= limit)) return [];
  const occupied = new Set(live.map((turn) => turn.slot));
  return Array.from({ length: limit }, (_, slot) => slot).filter((slot) => !occupied.has(slot));
}

export const availableDeviceSlotsEffect = Effect.fn("availableDeviceSlots")(function* (
  db: DatabaseExecutor,
  deviceId: string,
  limit = 3,
) {
  const live = yield* step(() =>
    db
      .select({ slot: agentTurns.deviceSlot })
      .from(agentTurns)
      .where(and(eq(agentTurns.leaseDeviceId, deviceId), inArray(agentTurns.status, liveStatuses))),
  );
  return availableSlots(live, limit);
});

export function availableDeviceSlots(...args: Parameters<typeof availableDeviceSlotsEffect>) {
  return runWorkflow(availableDeviceSlotsEffect(...args));
}

/** `availableAgentSlots` of several agents in two reads. */
export const availableAgentSlotsOfEffect = Effect.fn("availableAgentSlotsOf")(function* (
  db: DatabaseExecutor,
  userAgentIds: string[],
) {
  if (!userAgentIds.length) return new Map<string, number[]>();
  const agents = yield* step(() =>
    db
      .select({ id: userAgents.id, limit: userAgents.maxConcurrentTurns })
      .from(userAgents)
      .where(inArray(userAgents.id, userAgentIds)),
  );
  const live = yield* step(() =>
    db
      .select({ userAgentId: agentTurns.userAgentId, slot: agentTurns.executionSlot })
      .from(agentTurns)
      .where(
        and(
          inArray(agentTurns.userAgentId, userAgentIds),
          inArray(agentTurns.status, liveStatuses),
        ),
      ),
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
});

/** The unique live-agent-slot index arbitrates concurrent claims of these candidates. */
export const availableAgentSlotsEffect = Effect.fn("availableAgentSlots")(function* (
  db: DatabaseExecutor,
  userAgentId: string,
) {
  const [agent] = yield* step(() =>
    db
      .select({ limit: userAgents.maxConcurrentTurns })
      .from(userAgents)
      .where(eq(userAgents.id, userAgentId)),
  );
  if (!agent) return [];
  const live = yield* step(() =>
    db
      .select({ slot: agentTurns.executionSlot })
      .from(agentTurns)
      .where(
        and(eq(agentTurns.userAgentId, userAgentId), inArray(agentTurns.status, liveStatuses)),
      ),
  );
  return availableSlots(live, agent.limit);
});

export function availableAgentSlots(...args: Parameters<typeof availableAgentSlotsEffect>) {
  return runWorkflow(availableAgentSlotsEffect(...args));
}
