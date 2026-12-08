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
import { deliverRequestResultToInbox } from "../../external-assistants/inbox/delivery";
import { admit } from "../admission/admission";
import { inStates } from "../machine-sql";
import { declinedOutcome } from "../views";
import { runProposalAction } from "./proposals";
import { answerableBy, ownedRequests } from "./request-views";
import { agentRequests } from "./requests.schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";

const closed = "This request was already answered or has closed.";

type RequestRow = typeof agentRequests.$inferSelect;

/**
 * The one branch point for a decision's result, by the request's origin: a harness agent asked in
 * a turn, and admission queues the result as its work item; an external agent asked without one,
 * for an inbox item or not, and the result is an `answer` or `approval_result` inbox item.
 */
async function deliverResult(
  tx: DatabaseExecutor,
  request: RequestRow,
  source: "answer" | "approval_result",
) {
  // A request has a session exactly when it has a turn (agent_request_origin_check).
  const { sessionKey } = request;
  if (sessionKey === null) await deliverRequestResultToInbox(tx, request, source);
  else await admit(tx, [{ type: "request", source, request: { ...request, sessionKey } }]);
}

/**
 * Cancels every open request of an agent, as the request machine's cancel event in one guarded
 * update: none can be answered after its agent is turned off or removed.
 */
export async function cancelAgentRequests(
  db: DatabaseExecutor,
  agent: { userAgentId: string; userId: string; organizationId: string },
) {
  const cancelled = await db
    .update(agentRequests)
    .set({ status: requestMachine.events.cancel.to })
    .where(
      and(
        eq(agentRequests.userAgentId, agent.userAgentId),
        inStates(agentRequests.status, requestMachine.from("cancel")),
      ),
    )
    .returning({ id: agentRequests.id });
  if (cancelled.length)
    effectsFor(db).hint({
      audience: realtimeKeys.user(agent.userId),
      domain: "agent-work",
      workOrganizationId: agent.organizationId,
    });
}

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
  if (resolved.mode === "async") await deliverResult(tx, resolved, "answer");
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
  await deliverResult(tx, resolved, "approval_result");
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
      const { turnId } = claimed;
      const result = await tx.transaction(async (sp) => {
        const { context, actor, userName } = await workspaceContext(sp, agent);
        // Records the approved action creates name the turn that proposed it. An external
        // agent's proposal has no turn: it runs as that agent's own call.
        return runProposalAction(
          turnId ? context.forTurn(turnId) : context,
          agent,
          { ...actor, userName },
          { id: claimed.id, action: parsed.data, targetBasis: claimed.targetBasis },
          turnId
            ? { kind: "proposal", id: claimed.id, turnId }
            : { kind: "external", userAgentId: claimed.userAgentId },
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
  await deliverResult(tx, finished!, "approval_result");
  effectsFor(tx).hint({
    audience: realtimeKeys.user(identity.userId),
    domain: "agent-work",
    workOrganizationId: identity.organizationId,
  });
  return { status: finished!.status, outcome };
}
