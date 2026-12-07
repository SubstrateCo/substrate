import {
  proposalAction,
  proposalActionHash,
  requestMachine,
  responseMatchesPayload,
  type AgentRequestResponse,
  type ProposalOutcome,
} from "@substrate/contracts/agent-work";
import type { InboxSourceRef } from "@substrate/contracts/external-assistants";

import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { actors } from "../../../core/actors/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { workspaceContext } from "../../../core/session/workspace";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { inStates } from "../../agent-work/machine-sql";
import { proposalFailure } from "../../agent-work/requests/decisions";
import { runProposalAction } from "../../agent-work/requests/proposals";
import { declinedOutcome } from "../../agent-work/views";
import { insertItems } from "../inbox/delivery";
import { hintOwner } from "./requests";
import { externalRequests } from "./requests.schema";
import { and, eq, gt, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";

type Row = typeof externalRequests.$inferSelect;

const closed = "This request was already answered or has closed.";

/** The owner's own requests in the workspace; nobody else decides them. */
export const ownedExternalRequests = (identity: SessionIdentity) =>
  and(
    eq(externalRequests.ownerUserId, identity.userId),
    eq(externalRequests.organizationId, identity.organizationId),
  );

/** Still open for the event: in its `from` state, not expired, and the assistant still on. */
const answerable = (event: "answer" | "decline" | "approve") =>
  and(
    inStates(externalRequests.status, requestMachine.from(event)),
    gt(externalRequests.expiresAt, sql`now()`),
    sql`EXISTS (SELECT 1 FROM ${externalAssistants} deciding_assistant
      WHERE deciding_assistant.id = ${externalRequests.assistantId}
        AND deciding_assistant.enabled AND deciding_assistant.deleted_at IS NULL)`,
  );

/**
 * One decision, as the machine event's compare-and-set: the first decision wins. When it changes
 * no row, the owner check decides the error: access denied for another's request, conflict for a
 * closed one.
 */
async function decide(
  tx: DatabaseExecutor,
  identity: SessionIdentity,
  requestId: string,
  kind: Row["kind"],
  event: "approve" | "decline" | "answer",
  values: PgUpdateSetSource<typeof externalRequests>,
) {
  const [decided] = await tx
    .update(externalRequests)
    .set({ status: requestMachine.events[event].to, decidedAt: sql`now()`, ...values })
    .where(
      and(
        eq(externalRequests.id, requestId),
        ownedExternalRequests(identity),
        eq(externalRequests.kind, kind),
        answerable(event),
      ),
    )
    .returning();
  if (decided) return decided;
  const [owned] = await tx
    .select({ id: externalRequests.id })
    .from(externalRequests)
    .where(
      and(
        eq(externalRequests.id, requestId),
        ownedExternalRequests(identity),
        eq(externalRequests.kind, kind),
      ),
    );
  if (!owned) throw new AccessDeniedError();
  throw new ConflictError(closed);
}

/**
 * The inbox item that tells the assistant the decision, with the request's thread when it has
 * one. Through the inbox's own insert, which also queues the assistant's wake.
 */
async function deliverDecision(db: DatabaseExecutor, request: Row) {
  const sourceRef: InboxSourceRef = { requestId: request.id };
  if (request.conversationId) sourceRef.conversationId = request.conversationId;
  if (request.threadId) sourceRef.threadId = request.threadId;
  if (request.anchorMessageId) sourceRef.messageId = request.anchorMessageId;
  await insertItems(db, [
    {
      type: "deliver",
      organizationId: request.organizationId,
      assistantId: request.assistantId,
      reason: request.kind === "question" ? "answer" : "approval_result",
      sourceRef,
      dedupeKey: `request:${request.id}`,
    },
  ]);
}

export async function respondToExternalRequest(
  tx: DatabaseExecutor,
  identity: SessionIdentity,
  requestId: string,
  response: AgentRequestResponse,
) {
  const [request] = await tx
    .select({ payload: externalRequests.payload })
    .from(externalRequests)
    .where(
      and(
        eq(externalRequests.id, requestId),
        ownedExternalRequests(identity),
        eq(externalRequests.kind, "question"),
      ),
    );
  if (!request) throw new AccessDeniedError();
  if (!responseMatchesPayload(request.payload, response))
    throw new ValidationError("Choose one of the offered answers.");
  const resolved = await decide(tx, identity, requestId, "question", "answer", { response });
  await deliverDecision(tx, resolved);
  hintOwner(tx, identity);
  return { status: resolved.status };
}

export async function declineExternalProposal(
  tx: DatabaseExecutor,
  identity: SessionIdentity,
  requestId: string,
) {
  const resolved = await decide(tx, identity, requestId, "proposal", "decline", {
    outcome: declinedOutcome(externalRequests.targetBasis, externalRequests.organizationId),
  });
  const outcome = resolved.outcome!;
  await deliverDecision(tx, resolved);
  hintOwner(tx, identity);
  return { status: resolved.status, outcome };
}

/**
 * Approves a proposal and runs exactly its call once, as the assistant's actor, in this
 * transaction: the request moves pending → executing → executed or failed by the machine's
 * events. The call runs only while its action hash and the state of its targets are as proposed.
 */
export async function approveExternalProposal(
  tx: DatabaseExecutor,
  identity: SessionIdentity,
  requestId: string,
) {
  const claimed = await decide(tx, identity, requestId, "proposal", "approve", {});
  let outcome: ProposalOutcome;
  const parsed = proposalAction.safeParse(claimed.proposedAction);
  if (!parsed.success || (await proposalActionHash(parsed.data)) !== claimed.actionHash)
    outcome = { status: "failed", error: "The proposed action changed after it was proposed." };
  else {
    try {
      const result = await tx.transaction(async (sp) => {
        const [actor] = await sp
          .select({ entityId: actors.entityId })
          .from(actors)
          .where(
            and(
              eq(actors.organizationId, claimed.organizationId),
              eq(actors.externalAssistantId, claimed.assistantId),
            ),
          );
        if (!actor) throw new AccessDeniedError();
        const caller = {
          organizationId: claimed.organizationId,
          userId: claimed.ownerUserId,
          actorEntityId: actor.entityId,
        };
        const resolved = await workspaceContext(sp, caller);
        return runProposalAction(
          resolved.context,
          caller,
          { ...resolved.actor, userName: resolved.userName },
          { id: claimed.id, action: parsed.data, targetBasis: claimed.targetBasis },
          { kind: "external" },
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
    .update(externalRequests)
    .set({ status: requestMachine.events[ended].to, outcome })
    .where(
      and(
        eq(externalRequests.id, requestId),
        inStates(externalRequests.status, requestMachine.from(ended)),
      ),
    )
    .returning();
  await deliverDecision(tx, finished!);
  hintOwner(tx, identity);
  return { status: finished!.status, outcome };
}
