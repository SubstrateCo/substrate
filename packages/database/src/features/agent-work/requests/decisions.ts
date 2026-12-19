import {
  proposalAction,
  proposalActionHash,
  requestMachine,
  responseMatchesPayload,
  type AgentRequestKind,
  type AgentRequestResponse,
  type ProposalAction,
  type ProposalOutcome,
  type ProposalDecision,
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
import { admitEffect } from "../admission/admission";
import { inStates } from "../machine-sql";
import { declinedOutcome } from "../views";
import { runWorkflow, step, failWork } from "../workflow";
import { runProposalAction } from "./proposals";
import { answerableBy, ownedRequests } from "./request-views";
import { agentRequests } from "./requests.schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { Effect } from "effect";

const closed = "This request was already answered or has closed.";

const deliverResult = Effect.fn("deliverResult")(function* (
  tx: DatabaseExecutor,
  request: typeof agentRequests.$inferSelect,
  source: "answer" | "approval_result",
) {
  const { sessionKey, turnId } = request;
  if (turnId === null) yield* step(() => deliverRequestResultToInbox(tx, request, source));
  else if (source === "answer" || request.outcome?.status === "executed")
    yield* admitEffect(tx, [
      { type: "request", source, request: { ...request, sessionKey: sessionKey!, turnId } },
    ]);
});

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

const requireOwnedRequest = Effect.fn("requireOwnedRequest")(function* (
  db: DatabaseExecutor,
  identity: SessionIdentity,
  requestId: string,
  kinds: AgentRequestKind[],
) {
  const [request] = yield* step(() =>
    db
      .select()
      .from(agentRequests)
      .where(
        and(
          eq(agentRequests.id, requestId),
          ownedRequests(identity),
          inArray(agentRequests.kind, kinds),
        ),
      ),
  );
  if (!request) return yield* failWork(new AccessDeniedError());
  return request;
});

/**
 * Decides one of the owner's proposals in one guarded update. When it matches nothing, the owner
 * check decides the error: access denied for another's request, conflict for a closed one.
 */
const decideOwnedProposal = Effect.fn("decideOwnedProposal")(function* (
  tx: DatabaseExecutor,
  identity: SessionIdentity,
  requestId: string,
  event: ProposalDecision,
  values: PgUpdateSetSource<typeof agentRequests>,
) {
  const [decided] = yield* step(() =>
    tx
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
      .returning(),
  );
  if (decided) return decided;
  yield* requireOwnedRequest(tx, identity, requestId, ["proposal"]);
  return yield* failWork(new ConflictError(closed));
});

const respondToRequestInTransactionEffect = Effect.fn("respondToRequestInTransactionEffect")(
  function* (
    tx: DatabaseExecutor,
    identity: SessionIdentity,
    requestId: string,
    response: AgentRequestResponse,
  ) {
    const request = yield* requireOwnedRequest(tx, identity, requestId, ["permission", "question"]);
    if (!responseMatchesPayload(request.payload, response))
      return yield* failWork(new ValidationError("Choose one of the offered answers."));
    const [resolved] = yield* step(() =>
      tx
        .update(agentRequests)
        .set({
          status: requestMachine.events.answer.to,
          response,
          resolvedAt: sql`now()`,
        })
        .where(and(eq(agentRequests.id, requestId), answerableBy("answer")))
        .returning(),
    );
    if (!resolved) return yield* failWork(new ConflictError(closed));
    if (resolved.mode === "async") yield* deliverResult(tx, resolved, "answer");
    effectsFor(tx).hint({
      audience: realtimeKeys.user(identity.userId),
      domain: "agent-work",
      workOrganizationId: identity.organizationId,
    });
    return { status: resolved.status };
  },
);

export function respondToRequestInTransaction(
  ...args: Parameters<typeof respondToRequestInTransactionEffect>
) {
  return runWorkflow(respondToRequestInTransactionEffect(...args));
}

const declineProposalInTransactionEffect = Effect.fn("declineProposalInTransactionEffect")(
  function* (tx: DatabaseExecutor, identity: SessionIdentity, requestId: string, now = new Date()) {
    const resolved = yield* decideOwnedProposal(tx, identity, requestId, "decline", {
      outcome: declinedOutcome(agentRequests.targetBasis, agentRequests.organizationId),
      resolvedAt: now,
    });
    const outcome = resolved.outcome!;
    yield* deliverResult(tx, resolved, "approval_result");
    effectsFor(tx).hint({
      audience: realtimeKeys.user(identity.userId),
      domain: "agent-work",
      workOrganizationId: identity.organizationId,
    });
    return { status: resolved.status, outcome };
  },
);

export function declineProposalInTransaction(
  ...args: Parameters<typeof declineProposalInTransactionEffect>
) {
  return runWorkflow(declineProposalInTransactionEffect(...args));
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

const executeClaimedProposal = Effect.fn("executeClaimedProposal")(function* (
  sp: DatabaseExecutor,
  claimed: typeof agentRequests.$inferSelect,
  action: ProposalAction,
) {
  const agent = {
    organizationId: claimed.organizationId,
    userId: claimed.ownerUserId,
    actorEntityId: claimed.agentActorEntityId,
  };
  const { context, actor, userName } = yield* step(() => workspaceContext(sp, agent));
  return yield* runProposalAction(
    claimed.turnId ? context.forTurn(claimed.turnId) : context,
    agent,
    { ...actor, userName },
    {
      id: claimed.id,
      userAgentId: claimed.userAgentId,
      turnId: claimed.turnId,
      action,
      targetBasis: claimed.targetBasis,
    },
  );
});

const approveProposalInTransactionEffect = Effect.fn("approveProposalInTransactionEffect")(
  function* (tx: DatabaseExecutor, identity: SessionIdentity, requestId: string, now = new Date()) {
    const claimed = yield* decideOwnedProposal(tx, identity, requestId, "approve", {
      resolvedAt: now,
    });
    let outcome: ProposalOutcome;
    const parsed = proposalAction.safeParse(claimed.proposedAction);
    if (
      !parsed.success ||
      (yield* step(() => proposalActionHash(parsed.data))) !== claimed.actionHash
    )
      outcome = { status: "failed", error: "The proposed action changed after it was proposed." };
    else {
      // Recover domain failures only after the savepoint has rolled back.
      outcome = yield* step(() =>
        tx.transaction((sp) => runWorkflow(executeClaimedProposal(sp, claimed, parsed.data))),
      ).pipe(
        Effect.map((result): ProposalOutcome => ({
          status: "executed",
          receipt: result.receipt,
          result: result.output,
        })),
        Effect.catch((error) => {
          const failure = error.cause instanceof Error ? proposalFailure(error.cause) : null;
          return failure ? Effect.succeed(failure) : Effect.fail(error);
        }),
      );
    }
    const ended = outcome.status === "executed" ? "execute" : "fail";
    const [finished] = yield* step(() =>
      tx
        .update(agentRequests)
        .set({ status: requestMachine.events[ended].to, outcome })
        .where(
          and(
            eq(agentRequests.id, requestId),
            inStates(agentRequests.status, requestMachine.from(ended)),
          ),
        )
        .returning(),
    );
    yield* deliverResult(tx, finished!, "approval_result");
    effectsFor(tx).hint({
      audience: realtimeKeys.user(identity.userId),
      domain: "agent-work",
      workOrganizationId: identity.organizationId,
    });
    return { status: finished!.status, outcome };
  },
);

export function approveProposalInTransaction(
  ...args: Parameters<typeof approveProposalInTransactionEffect>
) {
  return runWorkflow(approveProposalInTransactionEffect(...args));
}
