import {
  canonicalJson,
  type AgentRequestPayload,
  type ProposalAction,
  type ProposalTargetBasis,
} from "@substrate/contracts/agent-work";

import type { DatabaseExecutor } from "../../../core/executor";
import { ValidationError } from "../../../errors";
import type { Place } from "../place";
import { runWorkflow, step, failWork } from "../workflow";
import { agentRequests } from "./requests.schema";
import { and, desc, eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import { createHash } from "node:crypto";

export interface AsyncRequestInput {
  organizationId: string;
  userAgentId: string;
  ownerUserId: string;
  agentActorEntityId: string;
  sessionKey: string;
  turnId: string;
  place: Place;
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

export const createAsyncRequestEffect = Effect.fn("createAsyncRequestEffect")(function* (
  db: DatabaseExecutor,
  input: AsyncRequestInput,
) {
  const { request, place, ...scope } = input;
  let id: string | undefined;
  if (request.kind === "proposal") {
    const [prior] = yield* step(() =>
      db
        .select({
          id: agentRequests.id,
          status: agentRequests.status,
          expired: sql<boolean>`${agentRequests.expiresAt} <= now()`,
        })
        .from(agentRequests)
        .where(
          and(
            eq(agentRequests.organizationId, scope.organizationId),
            eq(agentRequests.userAgentId, scope.userAgentId),
            eq(agentRequests.sessionKey, scope.sessionKey),
            eq(agentRequests.actionHash, request.actionHash),
            eq(agentRequests.targetBasis, request.targetBasis),
          ),
        )
        .orderBy(desc(agentRequests.createdAt), desc(agentRequests.id))
        .limit(1),
    );
    if (prior?.status === "pending" && !prior.expired) return prior.id;
    if (prior?.status === "resolved")
      return yield* failWork(
        new ValidationError("Your owner declined this action. Wait for the evidence to change."),
      );
    // Concurrent calls with the same evidence and predecessor compete for one primary key.
    // A new decision after expiry gets a different UUIDv8 without extending the first deadline.
    const hash = createHash("sha256")
      .update(
        canonicalJson([
          scope.organizationId,
          scope.userAgentId,
          scope.sessionKey,
          request.actionHash,
          request.targetBasis,
          prior?.id ?? null,
        ]),
      )
      .digest("hex");
    id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
  }
  const [created] = yield* step(() =>
    db
      .insert(agentRequests)
      .values({
        ...scope,
        ...place,
        mode: "async",
        ...(request.kind === "question"
          ? { kind: "question", payload: request.payload }
          : {
              kind: "proposal",
              id,
              expiresAt: sql`now() + interval '24 hours'`,
              payload: { type: "proposal", summary: request.summary },
              proposedAction: request.action,
              actionHash: request.actionHash,
              targetBasis: request.targetBasis,
            }),
      })
      .onConflictDoNothing({ target: agentRequests.id })
      .returning({ id: agentRequests.id }),
  );
  if (!created && !id)
    return yield* failWork(new ValidationError("Could not create this request."));
  return created?.id ?? id!;
});

export function createAsyncRequest(...args: Parameters<typeof createAsyncRequestEffect>) {
  return runWorkflow(createAsyncRequestEffect(...args));
}
