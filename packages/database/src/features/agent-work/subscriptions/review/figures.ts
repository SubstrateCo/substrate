import { sessionKeys, type SubscriptionFigures } from "@substrate/contracts/agent-work";

import type { DatabaseExecutor } from "../../../../core/executor";
import { agentSessions } from "../../queue/sessions.schema";
import { agentRequests } from "../../requests/requests.schema";
import { agentTurns } from "../../turns/turns.schema";
import { runWorkflow, step } from "../../workflow";
import { deliversToInbox, type SubscriptionRow } from "../subscriptions";
import { and, eq, gt, gte, inArray, lte, sql, type SQL } from "drizzle-orm";
import { Effect } from "effect";

type Counted = Pick<
  SubscriptionRow,
  "id" | "userAgentId" | "eventsMatched" | "eventsSkipped" | "destinationConversationId"
>;

const counted = (condition: SQL) =>
  sql<number>`count(*) filter (where ${condition})`.mapWith(Number);

/**
 * What each subscription's turns and proposals did since `since`, derived from the turns and
 * requests of its session. The event counts are the stored totals. An external agent's
 * subscription has no session, so its figures are its event counts and cost no read.
 */
export function subscriptionFigures(
  ...args: Parameters<typeof loadSubscriptionFigures>
): Promise<Map<string, SubscriptionFigures>> {
  return runWorkflow(loadSubscriptionFigures(...args));
}

export const loadSubscriptionFigures = Effect.fn("loadSubscriptionFigures")(function* (
  db: DatabaseExecutor,
  rows: readonly Counted[],
  since: Date,
  through?: Date,
) {
  const figures = new Map<string, SubscriptionFigures>(
    rows.map((row) => [
      row.id,
      {
        turns: 0,
        replies: 0,
        silentTurns: 0,
        proposalsApproved: 0,
        proposalsDeclined: 0,
        eventsMatched: row.eventsMatched,
        eventsSkipped: row.eventsSkipped,
      },
    ]),
  );
  const sessions = rows.filter((row) => !deliversToInbox(row));
  if (!sessions.length) return figures;
  const agents = [...new Set(sessions.map((row) => row.userAgentId))];
  const keys = sessions.map((row) => sessionKeys.subscription(row.id));
  const byKey = new Map(sessions.map((row) => [sessionKeys.subscription(row.id), row.id]));
  const turns = yield* step(() =>
    db
      .select({
        key: agentSessions.key,
        turns: sql<number>`count(*)`.mapWith(Number),
        replies: counted(sql`${agentTurns.outcome} = 'replied'`),
        silentTurns: counted(sql`${agentTurns.outcome} = 'silent'`),
      })
      .from(agentTurns)
      .innerJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
      .where(
        and(
          inArray(agentTurns.userAgentId, agents),
          inArray(agentSessions.key, keys),
          through ? gt(agentTurns.createdAt, since) : gte(agentTurns.createdAt, since),
          through ? lte(agentTurns.createdAt, through) : undefined,
        ),
      )
      .groupBy(agentSessions.key),
  );
  for (const row of turns) {
    const entry = figures.get(byKey.get(row.key)!);
    if (entry) {
      entry.turns = row.turns;
      entry.replies = row.replies;
      entry.silentTurns = row.silentTurns;
    }
  }
  const proposals = yield* step(() =>
    db
      .select({
        key: agentRequests.sessionKey,
        proposalsApproved: counted(
          sql`${agentRequests.status} IN ('executing', 'executed', 'failed')`,
        ),
        proposalsDeclined: counted(sql`${agentRequests.outcome}->>'status' = 'declined'`),
      })
      .from(agentRequests)
      .where(
        and(
          inArray(agentRequests.userAgentId, agents),
          inArray(agentRequests.sessionKey, keys),
          eq(agentRequests.kind, "proposal"),
          through ? gt(agentRequests.resolvedAt, since) : gte(agentRequests.resolvedAt, since),
          through ? lte(agentRequests.resolvedAt, through) : undefined,
        ),
      )
      .groupBy(agentRequests.sessionKey),
  );
  for (const row of proposals) {
    // Selected by session key: each row has one.
    const entry = row.key ? figures.get(byKey.get(row.key)!) : undefined;
    if (entry) {
      entry.proposalsApproved = row.proposalsApproved;
      entry.proposalsDeclined = row.proposalsDeclined;
    }
  }
  return figures;
});
