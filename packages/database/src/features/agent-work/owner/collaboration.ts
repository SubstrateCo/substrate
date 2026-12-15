import {
  collaborationLimits,
  collaborationMachine,
  type CollaborationDecision,
} from "@substrate/contracts/agent-work";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { AccessDeniedError, ConflictError } from "../../../errors";
import { setItemStatus } from "../queue/items";
import { agentWorkItems } from "../queue/work-items.schema";
import { stopTurnsWorkflow } from "../turns/stop";
import { agentTurns } from "../turns/turns.schema";
import { runWorkflow } from "../workflow";
import { dismissTurn } from "./commands";
import { and, eq, inArray, sql } from "drizzle-orm";

/** A failed final step can retain submitted inputs without a queued callback. */
export const collaborationCheckpointCondition = sql`(
  ${agentTurns.collaborationState}='active' and
  (${agentTurns.collaborationDeliveries} >= ${collaborationLimits.deliveries} or
    (${agentTurns.collaborationSteps} >= ${agentTurns.collaborationLimit} and (
      exists (select 1 from ${agentWorkItems} pending
        where pending.collaboration_root_turn_id=${agentTurns.id}
          and pending.status in ('pending','confirmed_unconsumed'))
      or exists (select 1 from ${agentTurns} retry
        where retry.collaboration_root_turn_id=${agentTurns.id}
          and retry.status='needs_attention')
    )))
)`;

export async function decideCollaboration(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  rootId: string,
  revision: number,
  action: CollaborationDecision,
) {
  if (identity.actorEntityId) throw new AccessDeniedError();
  const [root] = await db
    .update(agentTurns)
    .set({
      collaborationRevision: sql`${agentTurns.collaborationRevision}+1`,
      collaborationState: collaborationMachine.events[action].to,
      collaborationLimit:
        action === "continue"
          ? sql`${agentTurns.collaborationLimit}+${collaborationLimits.steps}`
          : undefined,
      collaborationDeliveries: action === "continue" ? 0 : undefined,
    })
    .where(
      and(
        eq(agentTurns.id, rootId),
        eq(agentTurns.organizationId, identity.organizationId),
        eq(agentTurns.ownerUserId, identity.userId),
        eq(agentTurns.collaborationRevision, revision),
        inArray(agentTurns.collaborationState, collaborationMachine.from(action)),
        collaborationCheckpointCondition,
      ),
    )
    .returning({ id: agentTurns.id });
  if (!root) throw new ConflictError("This checkpoint has changed. Refresh Needs you.");
  if (action === "stop") {
    const pending = await db
      .select({ id: agentWorkItems.id })
      .from(agentWorkItems)
      .where(
        and(
          eq(agentWorkItems.collaborationRootTurnId, rootId),
          inArray(agentWorkItems.status, ["pending", "confirmed_unconsumed", "uncertain"]),
        ),
      );
    await setItemStatus(
      db,
      pending.map((item) => item.id),
      "discard",
    );
    await runWorkflow(
      stopTurnsWorkflow(db, eq(agentTurns.collaborationRootTurnId, rootId), "stop"),
    );
    const retries = await db
      .select({ id: agentTurns.id })
      .from(agentTurns)
      .where(
        and(
          eq(agentTurns.collaborationRootTurnId, rootId),
          eq(agentTurns.status, "needs_attention"),
        ),
      );
    for (const turn of retries) await dismissTurn(db, identity, turn.id);
  }
  effectsFor(db).hint({
    audience: realtimeKeys.user(identity.userId),
    domain: "agent-work",
    workOrganizationId: identity.organizationId,
  });
}
