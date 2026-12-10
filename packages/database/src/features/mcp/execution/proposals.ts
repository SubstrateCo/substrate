import { mcpTools, type ServerToolName } from "@substrate/contracts/agent-tools/tools";
import { proposalActionHash, type ProposalAction } from "@substrate/contracts/agent-work";
import { externalRequestLimits } from "@substrate/contracts/external-assistants";
import { realtimeKeys } from "@substrate/contracts/realtime";
import { recordTypes } from "@substrate/contracts/records";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { ValidationError } from "../../../errors";
import type { Place } from "../../agent-work/place";
import { createAsyncRequest } from "../../agent-work/requests/async-requests";
import { checkProposalAccess } from "../../agent-work/requests/proposals";
import { answerableBy } from "../../agent-work/requests/request-views";
import { agentRequests } from "../../agent-work/requests/requests.schema";
import { turnPlace, type ServerTurn } from "./turn";
import { and, count, eq } from "drizzle-orm";

/** What a tool call that waits for the owner returns to the agent. */
export const approvalPendingMessage =
  "This call waits for your owner's approval. Do not retry it or work around it. Your owner approves or declines exactly this call, and the result arrives as a new item in a later turn.";

/** What the owner sees for a proposed call: the tool's title, or what a deletion removes. */
export function proposalSummary(action: { tool: ServerToolName; input: ProposalAction["input"] }) {
  if (action.tool === "remove_message_attachments") {
    const { attachments } = mcpTools.remove_message_attachments.input.parse({
      ...action.input,
      requestId: crypto.randomUUID(),
    });
    return `Remove ${attachments.length} message attachment${attachments.length === 1 ? "" : "s"}`;
  }
  if (action.tool !== "delete_records") return mcpTools[action.tool].title;
  const { recordType, recordIds } = mcpTools.delete_records.input.parse({
    ...action.input,
    requestId: crypto.randomUUID(),
  });
  const type = recordTypes[recordType];
  return `Delete ${recordIds.length} ${(recordIds.length === 1 ? type.label : type.plural).toLowerCase()}`;
}

/**
 * Where a proposal comes from: a harness agent's turn, or an external agent's inbox item (or none,
 * for work its own platform scheduled) with the place that item gives it.
 */
export type ProposalSource = ServerTurn | { itemId: string | null; place: Place };

/**
 * An external agent may keep at most `pendingProposals` calls waiting: the server paces a harness
 * agent through its turns, but cannot pace an external one. One count.
 */
async function requireProposalRoom(ctx: RepositoryContext, userAgentId: string) {
  const [held] = await ctx.db
    .select({ count: count() })
    .from(agentRequests)
    .where(
      and(
        eq(agentRequests.userAgentId, userAgentId),
        eq(agentRequests.kind, "proposal"),
        answerableBy("approve"),
      ),
    );
  if ((held?.count ?? 0) >= externalRequestLimits.pendingProposals)
    throw new ValidationError(
      `${externalRequestLimits.pendingProposals} of your calls already wait for your owner. Tell your owner they wait in Needs you, and propose more after they decide.`,
    );
}

/**
 * The one way an agent of either kind proposes a call that waits for its owner: the access checks
 * (`checkProposalAccess`), then the request. A turn's proposal shows in the turn's place; an inbox
 * item's in the item's place. Without a turn, the agent is external: its waiting calls are capped
 * and expire after `externalRequestLimits.ttlMs`.
 */
export async function proposeToolCall(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  agent: { entityId: string; userAgentId: string },
  from: ProposalSource,
  action: { tool: ServerToolName; input: ProposalAction["input"] },
) {
  const inbox = "itemId" in from;
  if (inbox) await requireProposalRoom(ctx, agent.userAgentId);
  const targetBasis = await checkProposalAccess(ctx, identity, action);
  const turn = inbox ? null : turnPlace(from);
  const proposalId = await createAsyncRequest(ctx.db, {
    organizationId: identity.organizationId,
    userAgentId: agent.userAgentId,
    ownerUserId: identity.userId,
    agentActorEntityId: agent.entityId,
    origin: inbox ? { itemId: from.itemId } : { turnId: from.turnId, sessionKey: from.sessionKey },
    place: inbox
      ? from.place
      : {
          conversationId: turn?.conversationId ?? null,
          threadId: turn?.threadId ?? null,
          anchorMessageId: null,
        },
    expiresAt: inbox ? new Date(Date.now() + externalRequestLimits.ttlMs) : undefined,
    request: {
      kind: "proposal",
      summary: proposalSummary(action),
      action,
      actionHash: await proposalActionHash(action),
      targetBasis,
    },
  });
  // A harness agent's home host made this call on its own live turn and gets APPROVAL_PENDING
  // back; the owner's decision hints without a scope. The proposal needs the owner.
  const hint = {
    audience: realtimeKeys.user(identity.userId),
    domain: "agent-work" as const,
    workOrganizationId: identity.organizationId,
  };
  ctx.effects.hint(inbox ? hint : { ...hint, scope: "host-attention" });
  return proposalId;
}
