import {
  liveTurnStatuses,
  subscriptionEarliestStart,
  type SubscriptionView,
  type SubscriptionWait,
} from "@substrate/contracts/agent-work";

import type { DatabaseExecutor } from "../../../core/executor";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentTurns } from "../turns/turns.schema";
import { deliversToInbox, type SubscriptionRow } from "./subscriptions";
import { and, asc, eq, exists, inArray, isNull, sql } from "drizzle-orm";

type NextRun = SubscriptionView["nextRun"];

function waitingFor(
  row: SubscriptionRow,
  item: { availableAt: Date; running: boolean },
  now: Date,
): SubscriptionWait {
  if (item.running) return "running_turn";
  if (item.availableAt <= now) return "agent";
  const earliestStart = subscriptionEarliestStart(row.scope, row.burstFullAt);
  return earliestStart && earliestStart >= item.availableAt ? "rate_limit" : "events";
}

/**
 * The queued run of each subscription: when it may start and what it waits for. One statement,
 * and none when no subscription that runs turns has matched an event yet: an external agent's
 * events reach its inbox, so it has no run.
 */
export async function subscriptionNextRuns(
  db: DatabaseExecutor,
  rows: SubscriptionRow[],
  now: Date,
): Promise<Map<string, NextRun>> {
  const heard = rows.filter((row) => row.lastEventAt && !deliversToInbox(row));
  if (!heard.length) return new Map<string, NextRun>();
  const subscriptionId = agentWorkItems.subscriptionId;
  const pending = await db
    .selectDistinctOn([subscriptionId], {
      subscriptionId,
      availableAt: agentWorkItems.availableAt,
      running: sql<boolean>`${exists(
        db
          .select({ id: agentTurns.id })
          .from(agentTurns)
          .where(
            and(
              eq(agentTurns.sessionId, agentWorkItems.sessionId),
              inArray(agentTurns.status, liveTurnStatuses),
            ),
          ),
      )}`,
    })
    .from(agentWorkItems)
    .where(
      and(
        inArray(agentWorkItems.userAgentId, [...new Set(heard.map((row) => row.userAgentId))]),
        eq(agentWorkItems.source, "subscription_event"),
        eq(agentWorkItems.status, "pending"),
        isNull(agentWorkItems.turnId),
        inArray(
          subscriptionId,
          heard.map((row) => row.id),
        ),
      ),
    )
    .orderBy(subscriptionId, asc(agentWorkItems.availableAt));
  const byId = new Map(heard.map((row) => [row.id, row]));
  return new Map(
    pending.flatMap((item) =>
      item.subscriptionId
        ? [
            [
              item.subscriptionId,
              {
                startsAt: item.availableAt.toISOString(),
                waitingFor: waitingFor(byId.get(item.subscriptionId)!, item, now),
              },
            ] as const,
          ]
        : [],
    ),
  );
}
