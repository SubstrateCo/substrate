import type {
  HostReconcileInput,
  HostReconcileResult,
} from "@substrate/contracts/agent-work/control";

import type { DatabaseExecutor } from "../../../core/executor";
import type { ResolvedDeviceIdentity } from "../../../core/session/device";
import { agentTurns } from "../turns.schema";
import { claimTurns } from "./claim";
import { liveStatuses } from "./held-turn";
import { steerTurn } from "./steer";
import { hostTurns } from "./views";
import { and, eq, inArray } from "drizzle-orm";

export async function syncTurns(db: DatabaseExecutor, identity: ResolvedDeviceIdentity) {
  const live = await db
    .select({ id: agentTurns.id })
    .from(agentTurns)
    .where(
      and(
        eq(agentTurns.leaseDeviceId, identity.deviceId),
        eq(agentTurns.ownerUserId, identity.userId),
        eq(agentTurns.organizationId, identity.organizationId),
        inArray(agentTurns.status, liveStatuses),
      ),
    );
  return hostTurns(
    db,
    live.map((turn) => turn.id),
  );
}

/** One transaction chooses new work and input for the device's current attempts. */
export async function reconcileHost(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
  input: Omit<HostReconcileInput, "organizationId" | "installationId">,
  now = new Date(),
): Promise<HostReconcileResult> {
  await claimTurns(db, identity, { busySessionIds: input.busySessionIds }, now);
  const live = await syncTurns(db, identity);
  const reported = new Map(input.turns.map((turn) => [turn.turnId, turn]));
  const inputs: HostReconcileResult["inputs"] = [];
  for (const { turn } of live) {
    const facts = reported.get(turn.id);
    if (!facts || facts.attempt !== turn.attempt || turn.status === "stopping") continue;
    const result = await steerTurn(db, identity, turn.id, facts, now);
    if (result.items.length || result.waiting)
      inputs.push({ turnId: turn.id, attempt: turn.attempt, ...result });
  }
  // Steering can request a stop when owner work has waited beyond the grace period.
  return { turns: await syncTurns(db, identity), inputs };
}
