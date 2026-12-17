import type { InboxSourceRef } from "@substrate/contracts/agent-work";

import type { DatabaseExecutor } from "../../../../core/executor";
import { messagingMessages } from "../../../messaging/schema";
import type { AgentRef } from "../../queue/sessions";
import { agentWorkItems } from "../../queue/work-items.schema";
import { agentTurns } from "../../turns/turns.schema";
import { step } from "../../workflow";
import { and, asc, desc, eq, gt, inArray, isNull, lte, sql } from "drizzle-orm";
import { Effect } from "effect";

type Review = Extract<InboxSourceRef, { source: "subscription_review" }>;

/** Derive progress and prior findings from successful work, not a second report store. */
export const reviewCheckpoint = Effect.fn("reviewCheckpoint")(function* (
  db: DatabaseExecutor,
  agent: AgentRef,
  through: Date,
  subscriptionIds: readonly string[],
) {
  const [previous] = yield* step(() =>
    db
      .select({ sourceRef: agentWorkItems.sourceRef, turnId: agentTurns.id })
      .from(agentWorkItems)
      .innerJoin(agentTurns, eq(agentTurns.id, agentWorkItems.turnId))
      .where(
        and(
          eq(agentWorkItems.organizationId, agent.organizationId),
          eq(agentWorkItems.userAgentId, agent.userAgentId),
          eq(agentWorkItems.source, "subscription_review"),
          sql`${agentWorkItems.sourceRef}->>'reason' = 'weekly'`,
          sql`${agentWorkItems.sourceRef}->'review'->>'through' IS NOT NULL`,
          eq(agentTurns.status, "completed"),
          lte(agentTurns.finishedAt, through),
        ),
      )
      .orderBy(desc(agentWorkItems.createdAt), desc(agentWorkItems.id))
      .limit(1),
  );
  const ref = previous?.sourceRef;
  const prior = ref?.source === "subscription_review" ? ref.review : undefined;
  const cursor = prior?.more ? prior.messageCursor : undefined;
  const [firstAttempt] = prior
    ? []
    : yield* step(() =>
        db
          .select({ ref: agentWorkItems.sourceRef })
          .from(agentWorkItems)
          .where(
            and(
              eq(agentWorkItems.organizationId, agent.organizationId),
              eq(agentWorkItems.userAgentId, agent.userAgentId),
              eq(agentWorkItems.source, "subscription_review"),
              sql`${agentWorkItems.sourceRef}->>'reason' = 'weekly'`,
              sql`${agentWorkItems.sourceRef}->'review'->>'since' IS NOT NULL`,
            ),
          )
          .orderBy(asc(agentWorkItems.createdAt), asc(agentWorkItems.id))
          .limit(1),
      );
  const initial =
    firstAttempt?.ref.source === "subscription_review" ? firstAttempt.ref.review : undefined;
  let since = new Date(through.getTime() - 7 * 86_400_000);
  if (prior) since = new Date(prior.through);
  else if (initial) since = new Date(initial.since);
  // Include published findings only. Message bodies still pass through device/sources at execution.
  const reports = yield* step(() =>
    db
      .select({
        id: messagingMessages.id,
        // A JS Date truncates PostgreSQL microseconds and can repeat the same page forever.
        at: sql<string>`to_char(${messagingMessages.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(messagingMessages)
      .innerJoin(agentTurns, eq(agentTurns.id, messagingMessages.originTurnId))
      .where(
        and(
          eq(agentTurns.organizationId, agent.organizationId),
          eq(agentTurns.userAgentId, agent.userAgentId),
          eq(messagingMessages.authorActorEntityId, agent.agentActorEntityId),
          isNull(messagingMessages.deletedAt),
          cursor
            ? sql`(${messagingMessages.createdAt}, ${messagingMessages.id}) >
              (${cursor.at}::timestamptz, ${cursor.id}::uuid)`
            : gt(messagingMessages.createdAt, since),
          lte(messagingMessages.createdAt, through),
          sql`exists (select 1 from ${agentWorkItems} i
          where i.turn_id=${agentTurns.id} and i.source='subscription_event'
            and ${inArray(sql`i.source_ref->>'subscriptionId'`, [...subscriptionIds])})`,
        ),
      )
      .orderBy(asc(messagingMessages.createdAt), asc(messagingMessages.id))
      .limit(21),
  );
  const digest = previous
    ? yield* step(() =>
        db
          .select({ id: messagingMessages.id })
          .from(messagingMessages)
          .where(
            and(
              eq(messagingMessages.originTurnId, previous.turnId),
              eq(messagingMessages.authorActorEntityId, agent.agentActorEntityId),
              isNull(messagingMessages.deletedAt),
            ),
          )
          .orderBy(desc(messagingMessages.createdAt), desc(messagingMessages.id))
          .limit(1),
      )
    : [];
  const page = reports.slice(0, 20);
  const last = page.at(-1);
  const review: NonNullable<Review["review"]> = {
    since: since.toISOString(),
    through: through.toISOString(),
    previousTurnId: previous?.turnId ?? null,
    messageIds: [...digest, ...page].map(({ id }) => id),
    more: reports.length > 20,
  };
  if (last) review.messageCursor = { at: last.at, id: last.id };
  return { since, review, continuing: !!cursor };
});
