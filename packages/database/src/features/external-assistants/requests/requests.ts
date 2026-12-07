import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";
import {
  askRequestPayload,
  proposalActionHash,
  requestMachine,
  type agentAsk,
  type ProposalAction,
} from "@substrate/contracts/agent-work";
import { externalRequestLimits } from "@substrate/contracts/external-assistants";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { ValidationError } from "../../../errors";
import { inStates } from "../../agent-work/machine-sql";
import { checkProposalAccess } from "../../agent-work/requests/proposals";
import { proposalSummary } from "../../mcp/execution/proposals";
import type { ExternalAssistantIdentity } from "../identity/repository";
import { externalRequests } from "./requests.schema";
import { and, count, eq, gt, sql } from "drizzle-orm";
import type { z } from "zod";

type Assistant = Pick<ExternalAssistantIdentity, "assistantId" | "userId" | "organizationId">;

const expiry = () => new Date(Date.now() + externalRequestLimits.ttlMs);

/** Tells the owner's clients that Needs you changed, and queues the owner's push alerts. */
export function hintOwner(db: DatabaseExecutor, owner: { userId: string; organizationId: string }) {
  effectsFor(db).hint({
    audience: realtimeKeys.user(owner.userId),
    domain: "agent-work",
    workOrganizationId: owner.organizationId,
  });
}

/**
 * Stores a call that waits for the owner, after the checks an agent's proposal gets: the tool may
 * wait, its apps are on, and the assistant can reach every target now. Records the state of what
 * it names, so approval runs it only while that is unchanged. Statements: 1 for the pending count,
 * the access checks of the call, and 1 insert.
 */
export async function proposeExternalCall(
  ctx: RepositoryContext,
  identity: Required<SessionIdentity>,
  assistant: Assistant,
  action: { tool: ServerToolName; input: ProposalAction["input"] },
) {
  const { db } = ctx;
  const [held] = await db
    .select({ count: count() })
    .from(externalRequests)
    .where(
      and(
        eq(externalRequests.assistantId, assistant.assistantId),
        eq(externalRequests.status, "pending"),
        eq(externalRequests.kind, "proposal"),
        gt(externalRequests.expiresAt, sql`now()`),
      ),
    );
  if ((held?.count ?? 0) >= externalRequestLimits.pendingProposals)
    throw new ValidationError(
      `${externalRequestLimits.pendingProposals} of your calls already wait for your owner. Tell your owner they wait in Needs you, and propose more after they decide.`,
    );
  const targetBasis = await checkProposalAccess(ctx, identity, action);
  const [created] = await db
    .insert(externalRequests)
    .values({
      organizationId: assistant.organizationId,
      assistantId: assistant.assistantId,
      ownerUserId: assistant.userId,
      kind: "proposal",
      payload: { type: "proposal", summary: proposalSummary(action) },
      proposedAction: action,
      actionHash: await proposalActionHash(action),
      targetBasis,
      expiresAt: expiry(),
    })
    .returning({ id: externalRequests.id });
  hintOwner(db, assistant);
  return created!.id;
}

/**
 * One question for the owner under the assistant's reply, which the owner answers in the thread
 * or in Needs you. 1 insert.
 */
export async function askOwner(
  ctx: RepositoryContext,
  assistant: Assistant,
  ask: z.output<typeof agentAsk>,
  place: {
    conversationId: string;
    threadId: string;
    anchorMessageId: string;
    sourceItemId: string | null;
  },
) {
  const [created] = await ctx.db
    .insert(externalRequests)
    .values({
      organizationId: assistant.organizationId,
      assistantId: assistant.assistantId,
      ownerUserId: assistant.userId,
      kind: "question",
      payload: askRequestPayload(ask),
      ...place,
      expiresAt: expiry(),
    })
    .returning({ id: externalRequests.id });
  hintOwner(ctx.db, assistant);
  return created!.id;
}

/**
 * Cancels every open request of an assistant that was turned off or removed: none can be
 * approved or answered after that. The request machine's cancel event, as one guarded update.
 */
export async function cancelAssistantRequests(
  db: DatabaseExecutor,
  assistant: { assistantId: string; userId: string; organizationId: string },
) {
  const cancelled = await db
    .update(externalRequests)
    .set({ status: requestMachine.events.cancel.to })
    .where(
      and(
        eq(externalRequests.assistantId, assistant.assistantId),
        inStates(externalRequests.status, requestMachine.from("cancel")),
      ),
    )
    .returning({ id: externalRequests.id });
  if (cancelled.length) hintOwner(db, assistant);
}
