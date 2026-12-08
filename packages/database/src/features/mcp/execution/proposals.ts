import { mcpTools, type ServerToolName } from "@substrate/contracts/agent-tools/tools";
import { proposalActionHash, type ProposalAction } from "@substrate/contracts/agent-work";
import { realtimeKeys } from "@substrate/contracts/realtime";
import { recordTypes } from "@substrate/contracts/records";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { createAsyncRequest } from "../../agent-work/requests/async-requests";
import { checkProposalAccess } from "../../agent-work/requests/proposals";
import { turnPlace, type ServerTurn } from "./turn";

/** What a tool call that waits for the owner returns to the agent. */
export const approvalPendingMessage =
  "This call waits for your owner's approval. Do not retry it or work around it. Your owner approves or declines exactly this call, and the result arrives as a new item in a later turn.";

/** What the owner sees for a proposed call: the tool's title, or what a deletion removes. */
export function proposalSummary(action: { tool: ServerToolName; input: ProposalAction["input"] }) {
  if (action.tool !== "delete_records") return mcpTools[action.tool].title;
  const { recordType, recordIds } = mcpTools.delete_records.input.parse({
    ...action.input,
    requestId: crypto.randomUUID(),
  });
  const type = recordTypes[recordType];
  return `Delete ${recordIds.length} ${(recordIds.length === 1 ? type.label : type.plural).toLowerCase()}`;
}

export async function proposeToolCall(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  agent: { entityId: string; userAgentId: string },
  turn: ServerTurn,
  action: { tool: ServerToolName; input: ProposalAction["input"] },
) {
  const targetBasis = await checkProposalAccess(ctx, identity, action);
  const summary = proposalSummary(action);
  const place = turnPlace(turn);
  const proposalId = await createAsyncRequest(ctx.db, {
    organizationId: identity.organizationId,
    userAgentId: agent.userAgentId,
    ownerUserId: identity.userId,
    agentActorEntityId: agent.entityId,
    origin: { turnId: turn.turnId, sessionKey: turn.sessionKey },
    place: {
      conversationId: place?.conversationId ?? null,
      threadId: place?.threadId ?? null,
      anchorMessageId: null,
    },
    request: {
      kind: "proposal",
      summary,
      action,
      actionHash: await proposalActionHash(action),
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
}
