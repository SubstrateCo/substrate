import type {
  AgentRequestPayload,
  ProposalAction,
  ProposalTargetBasis,
} from "@substrate/contracts/agent-work";

import { userAgents } from "../../../core/actors/user-agents.schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { ValidationError } from "../../../errors";
import type { Place } from "../place";
import { agentRequests } from "./requests.schema";
import { and, eq } from "drizzle-orm";

/**
 * Where an async request comes from: a harness agent's turn; or, for an external agent, the inbox
 * item it works on, or none when its own platform scheduled the work.
 */
export type RequestOrigin = { turnId: string; sessionKey: string } | { itemId: string | null };

const turnNeeded = "A harness agent's request needs the turn it comes from.";

export interface AsyncRequestInput {
  organizationId: string;
  userAgentId: string;
  ownerUserId: string;
  agentActorEntityId: string;
  origin: RequestOrigin;
  place: Place;
  /** When the owner can no longer answer it. Null: it waits until decided. */
  expiresAt?: Date;
  request:
    | { kind: "question"; payload: AgentRequestPayload }
    | {
        kind: "proposal";
        summary: string;
        action: ProposalAction;
        actionHash: string;
        targetBasis: ProposalTargetBasis;
      };
}

/**
 * The one create path of an async question or proposal, for agents of either kind. A request
 * without a turn is only an external agent's: the row cannot check the agent's kind, so this reads
 * it (1 statement, only without a turn). Then 1 insert.
 */
export async function createAsyncRequest(db: DatabaseExecutor, input: AsyncRequestInput) {
  const { request, place, origin, ...scope } = input;
  if ("itemId" in origin) {
    const [external] = await db
      .select({ id: userAgents.id })
      .from(userAgents)
      .where(and(eq(userAgents.id, scope.userAgentId), eq(userAgents.kind, "external")));
    if (!external) throw new ValidationError(turnNeeded);
  }
  const [created] = await db
    .insert(agentRequests)
    .values({
      ...scope,
      ...("itemId" in origin
        ? { sourceItemId: origin.itemId }
        : { turnId: origin.turnId, sessionKey: origin.sessionKey }),
      ...place,
      mode: "async",
      ...(request.kind === "question"
        ? { kind: "question", payload: request.payload }
        : {
            kind: "proposal",
            payload: { type: "proposal", summary: request.summary },
            proposedAction: request.action,
            actionHash: request.actionHash,
            targetBasis: request.targetBasis,
          }),
    })
    .returning({ id: agentRequests.id });
  return created!.id;
}
