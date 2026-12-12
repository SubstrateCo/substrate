import { mcpTools, type ServerToolName } from "@substrate/contracts/agent-tools/tools";
import { proposalActionHash, type ProposalAction } from "@substrate/contracts/agent-work";
import { realtimeKeys } from "@substrate/contracts/realtime";
import { recordTypes } from "@substrate/contracts/records";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { createAsyncRequestEffect } from "../../agent-work/requests/async-requests";
import { checkProposalAccess } from "../../agent-work/requests/proposals";
import { runWorkflow, step } from "../../agent-work/workflow";
import { turnPlace, type ServerTurn } from "./turn";
import { Effect } from "effect";

/** What a tool call that waits for the owner returns to the agent. */
export const approvalPendingMessage =
  "This call waits for your owner's approval. Do not retry it or work around it. Your owner approves or declines exactly this call, and the result arrives as a new item in a later turn.";

export const proposeToolCallEffect = Effect.fn("proposeToolCallEffect")(function* (
  ctx: RepositoryContext,
  identity: SessionIdentity,
  agent: { entityId: string; userAgentId: string },
  turn: ServerTurn,
  action: { tool: ServerToolName; input: ProposalAction["input"] },
) {
  const targetBasis = yield* checkProposalAccess(
    ctx,
    identity,
    action,
    turn.sessionKey,
    turn.turnId,
  );
  if (turn.sourceRevision != null) targetBasis.sourceRevision = turn.sourceRevision;
  let summary: string = mcpTools[action.tool].title;
  if (action.tool === "delete_records") {
    const { recordType, recordIds } = mcpTools.delete_records.input.parse({
      ...action.input,
      requestId: crypto.randomUUID(),
    });
    const type = recordTypes[recordType];
    summary = `Delete ${recordIds.length} ${(recordIds.length === 1 ? type.label : type.plural).toLowerCase()}`;
  }
  if (action.tool === "remove_message_attachments") {
    const { attachments } = mcpTools.remove_message_attachments.input.parse({
      ...action.input,
      requestId: crypto.randomUUID(),
    });
    summary = `Remove ${attachments.length} message attachment${attachments.length === 1 ? "" : "s"}`;
  }
  const place = turnPlace(turn);
  const actionHash = yield* step(() => proposalActionHash(action));
  const proposalId = yield* createAsyncRequestEffect(ctx.db, {
    organizationId: identity.organizationId,
    userAgentId: agent.userAgentId,
    ownerUserId: identity.userId,
    agentActorEntityId: agent.entityId,
    sessionKey: turn.sessionKey,
    turnId: turn.turnId,
    place: {
      conversationId: place?.conversationId ?? null,
      threadId: place?.threadId ?? null,
      anchorMessageId: null,
    },
    request: {
      kind: "proposal",
      summary,
      action,
      actionHash,
      targetBasis,
    },
  });
  // The home host made this call on its own live turn and gets APPROVAL_PENDING back; the owner's
  // decision hints without a scope. The proposal needs the owner.
  ctx.effects.hint({
    audience: realtimeKeys.user(identity.userId),
    domain: "agent-work",
    scope: "host-attention",
    workOrganizationId: identity.organizationId,
  });
  return proposalId;
});

export function proposeToolCall(...args: Parameters<typeof proposeToolCallEffect>) {
  return runWorkflow(proposeToolCallEffect(...args));
}
