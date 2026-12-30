import { mcpTools, type ServerToolName } from "@substrate/contracts/agent-tools/tools";
import { proposalActionHash, type ProposalAction } from "@substrate/contracts/agent-work";
import { externalRequestLimits } from "@substrate/contracts/external-assistants";
import { realtimeKeys } from "@substrate/contracts/realtime";
import { recordTypes } from "@substrate/contracts/records";

import { actors } from "../../../core/actors/schema";
import { user } from "../../../core/authentication/schema";
import { entities } from "../../../core/entities/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { storedFiles } from "../../../core/storage/schema";
import { AccessDeniedError, ValidationError } from "../../../errors";
import type { Place } from "../../agent-work/place";
import { createAsyncRequestEffect } from "../../agent-work/requests/async-requests";
import { checkProposalAccess } from "../../agent-work/requests/proposals";
import { answerableBy } from "../../agent-work/requests/request-views";
import { agentRequests } from "../../agent-work/requests/requests.schema";
import { failWork, runWorkflow, step } from "../../agent-work/workflow";
import { reviewAgentChange } from "../agents";
import { turnPlace, type ServerTurn } from "./turn";
import { and, count, eq, sql } from "drizzle-orm";
import { Effect } from "effect";

/** What a tool call that waits for the owner returns to the agent. */
export const approvalPendingMessage =
  "Waiting for owner approval of this exact call. Do not retry or bypass it. Defer any action using a record this call changes until its result arrives next turn, or the proposal will be stale.";

export const proposeToolCallEffect = Effect.fn("proposeToolCallEffect")(function* (
  ctx: RepositoryContext,
  identity: SessionIdentity,
  agent: { entityId: string; userAgentId: string },
  from: ServerTurn | { itemId: string | null; place: Place },
  call: { tool: ServerToolName; input: ProposalAction["input"] },
) {
  const action: ProposalAction & { tool: ServerToolName } = { ...call };
  const turn = "itemId" in from ? null : from;
  if (!turn) {
    const [held] = yield* step(() =>
      ctx.db
        .select({ count: count() })
        .from(agentRequests)
        .where(
          and(
            eq(agentRequests.userAgentId, agent.userAgentId),
            eq(agentRequests.kind, "proposal"),
            answerableBy("approve"),
          ),
        ),
    );
    if ((held?.count ?? 0) >= externalRequestLimits.pendingProposals)
      return yield* failWork(
        new ValidationError(
          `${externalRequestLimits.pendingProposals} of your calls already wait for your owner. Tell your owner they wait in Needs you, and propose more after they decide.`,
        ),
      );
  }
  const targetBasis = yield* checkProposalAccess(
    ctx,
    identity,
    action,
    turn?.sessionKey ?? null,
    turn?.turnId ?? null,
  );
  if (turn?.sourceRevision != null) targetBasis.sourceRevision = turn.sourceRevision;
  let summary: string = mcpTools[action.tool].title;
  if (action.tool === "create_agent" || action.tool === "update_agent") {
    const review = yield* step(() => reviewAgentChange(ctx, identity, agent.userAgentId, action));
    action.agentReview = review;
    const name =
      review.kind === "create"
        ? mcpTools.create_agent.input.shape.name.parse(action.input.name)
        : review.name;
    summary = `${summary}: ${name}`;
  }
  if (action.tool === "share_records") {
    const input = mcpTools.share_records.input.parse({
      ...action.input,
      requestId: crypto.randomUUID(),
    });
    const shares = input.updates ?? [
      { recordId: input.recordId!, actorId: input.actorId!, level: input.level },
    ];
    const pairs = shares.map(
      ({ recordId, actorId }, index) => sql`(${index}::int, ${recordId}::uuid, ${actorId}::uuid)`,
    );
    const details = yield* step(() =>
      ctx.db
        .select({ title: entities.title, name: user.name, email: user.email })
        .from(entities)
        .innerJoin(
          sql`(VALUES ${sql.join(pairs, sql`, `)}) AS share(position, record_id, actor_id)`,
          eq(entities.entityId, sql`share.record_id`),
        )
        .innerJoin(
          actors,
          and(
            eq(actors.organizationId, entities.organizationId),
            eq(actors.entityId, sql`share.actor_id`),
          ),
        )
        .innerJoin(user, eq(user.id, actors.userId))
        .where(eq(entities.organizationId, identity.organizationId))
        .orderBy(sql`share.position`),
    );
    if (details.length !== shares.length) return yield* failWork(new AccessDeniedError());
    const summaries = details.map(({ name, email, title }, index) => {
      const { recordId, level } = shares[index]!;
      return `Give ${JSON.stringify(name)} (${email}) ${level} access to ${JSON.stringify(title || recordId)}`;
    });
    summary = summaries.join("; ").slice(0, 2000);
  }
  if (action.tool === "create_subscriptions") {
    const { records } = mcpTools.create_subscriptions.input.parse({
      ...action.input,
      requestId: crypto.randomUUID(),
    });
    summary = records
      .map((watch) => {
        const target = watch.recordId ?? watch.conversationId ?? watch.recordTypes?.join(", ");
        const duration = watch.stopOnCompletion
          ? " until the completion report (no reopening alerts)"
          : "";
        return `Watch ${watch.scope} ${target}${duration} and report privately: ${watch.instructions}`;
      })
      .join("; ")
      .slice(0, 2000);
  }
  if (action.tool === "update_subscriptions" || action.tool === "delete_subscriptions") {
    summary = `${summary}: ${JSON.stringify(action.input)}`.slice(0, 2000);
  }
  if (action.tool === "attach_files") {
    const input = mcpTools.attach_files.input.parse({
      ...action.input,
      requestId: crypto.randomUUID(),
    });
    const summaries = [];
    for (const { recordId, file } of input.records ?? [
      { recordId: input.recordId!, file: input.file! },
    ]) {
      if (file.type !== "uploaded_file") return yield* failWork(new AccessDeniedError());
      const [details] = yield* step(() =>
        ctx.db
          .select({ filename: storedFiles.filename, title: entities.title })
          .from(storedFiles)
          .innerJoin(
            entities,
            and(
              eq(entities.entityId, recordId),
              eq(entities.organizationId, storedFiles.organizationId),
            ),
          )
          .where(
            and(
              eq(storedFiles.id, file.fileId),
              eq(storedFiles.organizationId, identity.organizationId),
            ),
          ),
      );
      if (!details) return yield* failWork(new AccessDeniedError());
      summaries.push(
        `Attach ${JSON.stringify(details.filename)} to ${JSON.stringify(details.title || recordId)} and share with all record readers`,
      );
    }
    summary = summaries.join("; ").slice(0, 2000);
  }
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
  const place = turn && turnPlace(turn);
  const actionHash = yield* step(() => proposalActionHash(action));
  const proposalId = yield* createAsyncRequestEffect(ctx.db, {
    organizationId: identity.organizationId,
    userAgentId: agent.userAgentId,
    ownerUserId: identity.userId,
    agentActorEntityId: agent.entityId,
    origin:
      "itemId" in from
        ? { itemId: from.itemId }
        : { sessionKey: from.sessionKey, turnId: from.turnId },
    expiresAt: turn ? undefined : new Date(Date.now() + externalRequestLimits.ttlMs),
    place:
      "itemId" in from
        ? from.place
        : {
            conversationId: place?.conversationId ?? null,
            threadId: place?.threadId ?? null,
            // DM sessions span threads. Route the decision back to the proposing turn's root.
            anchorMessageId: from.sessionKind === "dm" ? (place?.threadId ?? null) : null,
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
    scope: turn ? "host-attention" : undefined,
    workOrganizationId: identity.organizationId,
  });
  return proposalId;
});

export function proposeToolCall(...args: Parameters<typeof proposeToolCallEffect>) {
  return runWorkflow(proposeToolCallEffect(...args));
}
