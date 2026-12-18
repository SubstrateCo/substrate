import { collaborationLimits, type InboxSource } from "@substrate/contracts/agent-work";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { agentTurns } from "../turns/turns.schema";
import { and, eq, sql } from "drizzle-orm";

/** Owner responses keep their root and step limit, but do not spend automatic deliveries. */
export async function reserveDelivery(db: DatabaseExecutor, rootId: string, source: InboxSource) {
  const response = source === "answer" || source === "approval_result";
  const [reserved] = await db
    .update(agentTurns)
    .set({
      collaborationDeliveries: sql`case when ${agentTurns.collaborationState}='active' and not ${response}
        then ${agentTurns.collaborationDeliveries}+1 else ${agentTurns.collaborationDeliveries} end`,
    })
    .where(
      and(
        eq(agentTurns.id, rootId),
        sql`(${agentTurns.collaborationState} is null or
        (${agentTurns.collaborationState}='active' and
          (${response} or ${agentTurns.collaborationDeliveries}<${collaborationLimits.deliveries})))`,
      ),
    )
    .returning({ state: agentTurns.collaborationState });
  if (!reserved) return "refused";
  return !response && reserved.state === "active" ? "charged" : "free";
}

/** A concurrent insert can win the dedupe key after reservation. */
export function refundDelivery(db: DatabaseExecutor, rootId: string) {
  return db
    .update(agentTurns)
    .set({ collaborationDeliveries: sql`greatest(0, ${agentTurns.collaborationDeliveries}-1)` })
    .where(eq(agentTurns.id, rootId));
}

/** A successful assigned -> running transition and its charge share a transaction. */
export async function chargeCollaborationStart(
  db: DatabaseExecutor,
  turn: Pick<
    typeof agentTurns.$inferSelect,
    "collaborationRootTurnId" | "id" | "attempt" | "kind" | "ownerUserId" | "organizationId"
  >,
) {
  const rootId = turn.collaborationRootTurnId;
  if (!rootId) return true;
  if (rootId === turn.id && turn.attempt === 1 && turn.kind === "interactive") return true;
  const [charged] = await db
    .update(agentTurns)
    .set({ collaborationSteps: sql`${agentTurns.collaborationSteps}+1` })
    .where(
      and(
        eq(agentTurns.id, rootId),
        eq(agentTurns.ownerUserId, turn.ownerUserId),
        sql`(${agentTurns.collaborationState} is null or
          (${agentTurns.collaborationState}='active' and ${agentTurns.collaborationSteps}<${agentTurns.collaborationLimit}))`,
      ),
    )
    .returning({ state: agentTurns.collaborationState });
  if (!charged) return false;
  if (charged.state === "active")
    effectsFor(db).hint({
      audience: realtimeKeys.user(turn.ownerUserId),
      domain: "agent-work",
      workOrganizationId: turn.organizationId,
    });
  return true;
}
