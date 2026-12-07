import type {
  AgentRequestView,
  AgentVisibleRequestView,
  ProposalOutcome,
} from "@substrate/contracts/agent-work";

import { entities } from "../../core/entities/schema";
import type { agentRequests } from "./requests/requests.schema";
import { sql, type SQLWrapper } from "drizzle-orm";

const iso = (value: Date | null) => value?.toISOString() ?? null;

type Agent = { actorId: string; name: string };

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
  request: typeof agentRequests.$inferSelect;
  agent: Agent;
  conversationName: string | null;
  targetVisible: boolean;
  deletedRecordIds: string[];
}): AgentRequestView {
  const { request, agent, conversationName: name, targetVisible, deletedRecordIds } = row;
  const common = {
    id: request.id,
    userAgentId: request.userAgentId,
    agent,
    turnId: request.turnId,
    kind: request.kind,
    mode: request.mode,
    status: request.status,
    createdAt: request.createdAt.toISOString(),
    resolvedAt: iso(request.resolvedAt),
    expiresAt: iso(request.expiresAt),
  };
  if (requestHidden(request, name)) return { ...common, place: { access: "hidden" } };
  return {
    ...common,
    sessionKey: request.sessionKey,
    ...requestDetails(request, name, targetVisible, deletedRecordIds),
  };
}

/**
 * Whether the owner sees only a placeholder: they cannot open the request's conversation now
 * (`name` null). Shared by agents' and external assistants' requests.
 */
export const requestHidden = (request: { conversationId: string | null }, name: string | null) =>
  request.conversationId !== null && name === null;

/**
 * What the owner sees of a request that is not hidden: its place, its payload and answer, and its
 * proposal while every conversation it names is visible (`targetVisible`), with the records it\n * names that were deleted since (`deletedTargets`).
 */
export function requestDetails(
  request: Pick<
    typeof agentRequests.$inferSelect,
    | "conversationId"
    | "threadId"
    | "anchorMessageId"
    | "payload"
    | "response"
    | "proposedAction"
    | "actionHash"
    | "outcome"
  >,
  name: string | null,
  targetVisible: boolean,
  deletedRecordIds: string[],
) {
  let place: AgentVisibleRequestView["place"] = { access: "none" };
  if (request.conversationId && name !== null)
    place = {
      access: "visible",
      conversationId: request.conversationId,
      threadId: request.threadId,
      conversationName: name,
      anchorMessageId: request.anchorMessageId,
    };
  return {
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
