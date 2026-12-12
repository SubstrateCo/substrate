import type {
  AgentRequestPayload,
  ProposalAction,
  ProposalTargetBasis,
} from "@substrate/contracts/agent-work";

import type { DatabaseExecutor } from "../../../core/executor";
import { ValidationError } from "../../../errors";
import type { Place } from "../place";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentRequests } from "./requests.schema";
import { and, desc, eq, gt, isNull, or, sql } from "drizzle-orm";

export interface AsyncRequestInput {
  organizationId: string;
  userAgentId: string;
  ownerUserId: string;
  agentActorEntityId: string;
  sessionKey: string;
  turnId: string;
  place: Place;
  request:
    | { kind: "question"; payload: AgentRequestPayload }
    | {
        kind: "proposal";
        summary: string;
        action: ProposalAction;
        actionHash: string;
        targetBasis: ProposalTargetBasis;
      };
}

export async function createAsyncRequest(db: DatabaseExecutor, input: AsyncRequestInput) {
  const { request, place, ...scope } = input;
  if (request.kind === "proposal") {
    const [prior] = await db
      .select({
        id: agentRequests.id,
        status: agentRequests.status,
        resolvedAt: agentRequests.resolvedAt,
      })
      .from(agentRequests)
      .where(
        and(
          eq(agentRequests.organizationId, scope.organizationId),
          eq(agentRequests.userAgentId, scope.userAgentId),
          eq(agentRequests.sessionKey, scope.sessionKey),
          eq(agentRequests.actionHash, request.actionHash),
          eq(agentRequests.targetBasis, request.targetBasis),
          or(isNull(agentRequests.expiresAt), sql`${agentRequests.expiresAt}>now()`),
        ),
      )
      .orderBy(desc(agentRequests.createdAt), desc(agentRequests.id))
      .limit(1);
    if (prior?.status === "pending") return prior.id;
    if (prior?.resolvedAt && prior.status === "resolved") {
      const [reopened] = await db
        .select({ id: agentWorkItems.id })
        .from(agentWorkItems)
        .where(
          and(
            eq(agentWorkItems.turnId, scope.turnId),
            eq(agentWorkItems.source, "owner_message"),
            gt(agentWorkItems.createdAt, prior.resolvedAt),
          ),
        )
        .limit(1);
      if (!reopened)
        throw new ValidationError(
          "Your owner declined this action. Wait for a new instruction or a change to the target.",
        );
    }
  }
  const [created] = await db
    .insert(agentRequests)
    .values({
      ...scope,
      ...place,
      mode: "async",
      ...(request.kind === "question"
        ? { kind: "question", payload: request.payload }
        : {
            kind: "proposal",
            payload: { type: "proposal", summary: request.summary },
            proposedAction: request.action,
            actionHash: request.actionHash,
            targetBasis: request.targetBasis,
          }),
    })
    .returning({ id: agentRequests.id });
  return created!.id;
}
