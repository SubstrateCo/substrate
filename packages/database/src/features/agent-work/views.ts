import type {
  AgentRequestView,
  AgentVisibleRequestView,
  ProposalOutcome,
} from "@substrate/contracts/agent-work";
import type { ConversationKind } from "@substrate/contracts/messaging/input";

import { entities } from "../../core/entities/schema";
import { toIsoOrNull } from "../../core/values";
import type { agentRequests } from "./requests/requests.schema";
import { sql, type SQLWrapper } from "drizzle-orm";

export const place = (conversationId: string | null, threadId: string | null) =>
  conversationId ? { conversationId, threadId } : null;

type Agent = AgentRequestView["agent"];

/**
 * The records a proposal names that were deleted after it was proposed: those of its target basis
 * without a live row. The basis holds only records the proposer could open, with its owner's
 * access, so this names nothing the owner could never open. In the view statement.
 */
export const deletedTargets = (targetBasis: SQLWrapper, organizationId: SQLWrapper) =>
  sql<
    string[]
  >`array(SELECT named.id FROM jsonb_object_keys(coalesce(${targetBasis}->'entities', '{}'::jsonb)) AS named(id) WHERE NOT EXISTS (SELECT 1 FROM ${entities} WHERE ${entities.organizationId} = ${organizationId} AND ${entities.entityId} = named.id::uuid AND ${entities.deletedAt} IS NULL))`;

const declined: ProposalOutcome = { status: "declined" };
const dismissed: ProposalOutcome = { status: "declined", reason: "target_deleted" };

/**
 * The outcome of a declined proposal, in the decision's own update: with reason target_deleted
 * when a record it named was deleted before the owner decided, as the card showed them.
 */
export const declinedOutcome = (targetBasis: SQLWrapper, organizationId: SQLWrapper) =>
  sql<ProposalOutcome>`CASE WHEN cardinality(${deletedTargets(targetBasis, organizationId)}) > 0 THEN ${JSON.stringify(dismissed)}::jsonb ELSE ${JSON.stringify(declined)}::jsonb END`;

export function toRequestView(row: {
  request: Omit<
    typeof agentRequests.$inferSelect,
    | "organizationId"
    | "ownerUserId"
    | "agentActorEntityId"
    | "sourceItemId"
    | "nativeRequestId"
    | "deliveredAt"
  >;
  agent: Agent;
  conversationName: string | null;
  conversationKind: ConversationKind | null;
  targetVisible: boolean;
  deletedRecordIds: string[];
}): AgentRequestView {
  const { request, agent, conversationName: name, conversationKind: kind } = row;
  const { targetVisible, deletedRecordIds } = row;
  const common = {
    id: request.id,
    userAgentId: request.userAgentId,
    agent,
    turnId: request.turnId,
    kind: request.kind,
    mode: request.mode,
    status: request.status,
    createdAt: request.createdAt.toISOString(),
    resolvedAt: toIsoOrNull(request.resolvedAt),
    expiresAt: toIsoOrNull(request.expiresAt),
  };
  if (request.conversationId && (name === null || kind === null))
    return { ...common, place: { access: "hidden" } };
  let place: AgentVisibleRequestView["place"] = { access: "none" };
  if (request.conversationId && name !== null && kind !== null)
    place = {
      access: "visible",
      conversationId: request.conversationId,
      threadId: request.threadId,
      conversationName: name,
      conversationKind: kind,
      anchorMessageId: request.anchorMessageId,
    };
  return {
    ...common,
    sessionKey: request.sessionKey,
    place,
    payload: request.payload,
    response: request.response,
    proposal:
      request.proposedAction && request.actionHash && targetVisible
        ? {
            action: request.proposedAction,
            actionHash: request.actionHash,
            outcome: request.outcome,
            deletedRecordIds,
          }
        : null,
  };
}
