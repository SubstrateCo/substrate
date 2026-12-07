import {
  proposalAction,
  proposalActionHash,
  requestMachine,
  responseMatchesPayload,
  type AgentRequestKind,
  type AgentRequestResponse,
  type ProposalOutcome,
} from "@substrate/contracts/agent-work";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { workspaceContext } from "../../../core/session/workspace";
import {
  AccessDeniedError,
  AppDisabledError,
  ConflictError,
  ValidationError,
} from "../../../errors";
import { admit } from "../admission/admission";
import { inStates } from "../machine-sql";
import { declinedOutcome } from "../views";
import { runProposalAction } from "./proposals";
import { answerableBy, ownedRequests } from "./request-views";
import { agentRequests } from "./requests.schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";

const closed = "This request was already answered or has closed.";

async function requireOwnedRequest(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  requestId: string,
  kinds: AgentRequestKind[],
) {
  const [request] = await db
    .select()
    .from(agentRequests)
    .where(
      and(
        eq(agentRequests.id, requestId),
        ownedRequests(identity),
        inArray(agentRequests.kind, kinds),
      ),
    );
  if (!request) throw new AccessDeniedError();
  return request;
}

/**
 * Decides one of the owner's proposals in one guarded update. When it matches nothing, the owner
 * check decides the error: access denied for another's request, conflict for a closed one.
 */
async function decideOwnedProposal(
  tx: DatabaseExecutor,
  identity: SessionIdentity,
  requestId: string,
  event: "approve" | "decline",
  values: PgUpdateSetSource<typeof agentRequests>,
) {
  const [decided] = await tx
    .update(agentRequests)
    .set({ status: requestMachine.events[event].to, ...values })
    .where(
      and(
        eq(agentRequests.id, requestId),
        ownedRequests(identity),
        eq(agentRequests.kind, "proposal"),
        answerableBy(event),
      ),
    )
    .returning();
  if (decided) return decided;
  await requireOwnedRequest(tx, identity, requestId, ["proposal"]);
  throw new ConflictError(closed);
}

export async function respondToRequestInTransaction(
  tx: DatabaseExecutor,
  identity: SessionIdentity,
  requestId: string,
  response: AgentRequestResponse,
) {
  const request = await requireOwnedRequest(tx, identity, requestId, ["permission", "question"]);
  if (!responseMatchesPayload(request.payload, response))
    throw new ValidationError("Choose one of the offered answers.");
  const [resolved] = await tx
    .update(agentRequests)
    .set({
      status: requestMachine.events.answer.to,
      response,
      resolvedAt: sql`now()`,
    })
    .where(and(eq(agentRequests.id, requestId), answerableBy("answer")))
    .returning();
  if (!resolved) throw new ConflictError(closed);
  if (resolved.mode === "async")
    await admit(tx, [{ type: "request", source: "answer", request: resolved }]);
  effectsFor(tx).hint({
    audience: realtimeKeys.user(identity.userId),
    domain: "agent-work",
    workOrganizationId: identity.organizationId,
  });
  return { status: resolved.status };
}

export async function declineProposalInTransaction(
  tx: DatabaseExecutor,
  identity: SessionIdentity,
  requestId: string,
  now = new Date(),
) {
  const resolved = await decideOwnedProposal(tx, identity, requestId, "decline", {
    outcome: declinedOutcome(agentRequests.targetBasis, agentRequests.organizationId),
    resolvedAt: now,
  });
  const outcome = resolved.outcome!;
  await admit(tx, [{ type: "request", source: "approval_result", request: resolved }]);
  effectsFor(tx).hint({
    audience: realtimeKeys.user(identity.userId),
    domain: "agent-work",
    workOrganizationId: identity.organizationId,
  });
  return { status: resolved.status, outcome };
}

export function proposalFailure(error: Error): ProposalOutcome | null {
  if (error instanceof AccessDeniedError)
    return { status: "failed", error: "The target no longer exists or is no longer available." };
  if (
    error instanceof ValidationError ||
    error instanceof ConflictError ||
    error instanceof AppDisabledError
  )
    return { status: "failed", error: error.message };
  return null;
}

export async function approveProposalInTransaction(
  tx: DatabaseExecutor,
  identity: SessionIdentity,
  requestId: string,
  now = new Date(),
) {
  const claimed = await decideOwnedProposal(tx, identity, requestId, "approve", {
    resolvedAt: now,
  });
  let outcome: ProposalOutcome;
  const parsed = proposalAction.safeParse(claimed.proposedAction);
  if (!parsed.success || (await proposalActionHash(parsed.data)) !== claimed.actionHash)
    outcome = { status: "failed", error: "The proposed action changed after it was proposed." };
  else {
    const agent = {
      organizationId: claimed.organizationId,
      userId: claimed.ownerUserId,
      actorEntityId: claimed.agentActorEntityId,
    };
    try {
      const result = await tx.transaction(async (sp) => {
        const { context, actor, userName } = await workspaceContext(sp, agent);
        // Records the approved action creates name the turn that proposed it.
        return runProposalAction(
          context.forTurn(claimed.turnId),
          agent,
          { ...actor, userName },
          { id: claimed.id, action: parsed.data, targetBasis: claimed.targetBasis },
          { kind: "proposal", id: claimed.id, turnId: claimed.turnId },
        );
      });
      outcome = { status: "executed", receipt: result.receipt, result: result.output };
    } catch (error) {
      const failure = error instanceof Error ? proposalFailure(error) : null;
      if (!failure) throw error;
      outcome = failure;
    }
  }
  const ended = outcome.status === "executed" ? "execute" : "fail";
  const [finished] = await tx
    .update(agentRequests)
    .set({ status: requestMachine.events[ended].to, outcome })
    .where(
      and(
        eq(agentRequests.id, requestId),
        inStates(agentRequests.status, requestMachine.from(ended)),
      ),
    )
    .returning();
  await admit(tx, [{ type: "request", source: "approval_result", request: finished! }]);
  effectsFor(tx).hint({
    audience: realtimeKeys.user(identity.userId),
    domain: "agent-work",
    workOrganizationId: identity.organizationId,
  });
  return { status: finished!.status, outcome };
}
