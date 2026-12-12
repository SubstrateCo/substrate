import type { TurnPlace } from "@substrate/contracts/agent-tools";
import type { SubscriptionFigures } from "@substrate/contracts/agent-work";

import { userAgents } from "../../../../core/actors/user-agents.schema";
import { commit, effectsFor } from "../../../../core/effects";
import type { DatabaseExecutor } from "../../../../core/executor";
import { admitEffect, type AdmissionTrigger } from "../../admission/admission";
import { ownerDirectMessageEffect } from "../../admission/facts";
import type { AgentRef } from "../../queue/sessions";
import { agentWorkItems } from "../../queue/work-items.schema";
import { runWorkflow, step } from "../../workflow";
import { scopeLine } from "../events/delivery";
import type { SubscriptionRow } from "../subscriptions";
import { agentSubscriptions } from "../subscriptions.schema";
import { loadSubscriptionFigures } from "./figures";
import { and, asc, eq, gt, gte, isNull, lte, notExists, or, sql, type SQL } from "drizzle-orm";
import { Effect } from "effect";

/** The period a weekly review covers, and the gap between two reviews of one agent. */
const reviewPeriodMs = 7 * 86_400_000;
const reviewFireLimit = 100;

/** The ISO week of an instant in UTC, such as "2026-W49". One weekly review per agent and week. */
export function isoWeek(date: Date) {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const yearStart = Date.UTC(day.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((day.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${day.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** The period of a setup review. Requests in the same minute are one review. */
const setupPeriod = (now: Date) => `setup-${now.toISOString().slice(0, 16)}`;

export const setupReviewBody = [
  "Your owner asked you to set up your subscriptions.",
  "Read your role, instructions and current context. Check list_subscriptions so that you do not repeat one. Find candidates from readable owner notifications with list_notifications and from the enabled apps' read tools, using owner or assignee filters where available. Open candidate records before subscribing. Access alone does not mean a record matters to your owner; use their assignments, requests or recent notifications as evidence, not an assumed ranking of what they discuss most.",
  "Call subscribe for a small starter set, at most five, each with instructions that say what matters and when to tell your owner. Choose report, or observe for what you only need to follow.",
  "Then reply once: list what you subscribed to and why, and say that your owner can change, pause or remove each one in your settings.",
].join("\n");

function figureLine(subscription: SubscriptionRow, figures: SubscriptionFigures) {
  const state =
    subscription.status === "active" ? "active" : `paused (${subscription.pauseReason})`;
  return `- ${subscription.id} on ${scopeLine(subscription)}: ${state}; events matched ${figures.eventsMatched}, skipped ${figures.eventsSkipped} in total; ${figures.turns} turns, ${figures.replies} replies, ${figures.silentTurns} silent; proposals ${figures.proposalsApproved} approved, ${figures.proposalsDeclined} declined.`;
}

/** The weekly review's text: figures by subscription ID only, never record or message text. */
function weeklyReviewBody(
  period: string,
  subscriptions: { subscription: SubscriptionRow; figures: SubscriptionFigures }[],
) {
  return [
    `Weekly review of your subscriptions, ${period}. Figures for the last 7 days:`,
    ...subscriptions.map(({ subscription, figures }) => figureLine(subscription, figures)),
    "Keep what helps. Change events or instructions with update_subscription, keep notes with remember, remove what no longer matters with unsubscribe, and subscribe to what you keep coming back to.",
    "Then reply once with a short digest for your owner: what you followed, what you found, and what you changed.",
  ].join("\n");
}

function noOtherReview(db: DatabaseExecutor, when: SQL) {
  return notExists(
    db
      .select({ id: sql`1` })
      .from(agentWorkItems)
      .where(
        and(
          eq(agentWorkItems.organizationId, agentSubscriptions.organizationId),
          eq(agentWorkItems.userAgentId, agentSubscriptions.userAgentId),
          eq(agentWorkItems.source, "subscription_review"),
          when,
        ),
      ),
  );
}

/** A delayed review keeps its dedupe period, but the host needs today's evidence. */

export const currentWeeklyBodyEffect = Effect.fn("currentWeeklyBodyEffect")(function* (
  db: DatabaseExecutor,
  agent: AgentRef,
  conversationId: string | null,
  period: string,
  createdAt: Date,
  now: Date,
) {
  const since = new Date(now.getTime() - reviewPeriodMs);
  if (!conversationId || createdAt < since || period !== isoWeek(createdAt)) return null;
  const dm = yield* ownerDirectMessageEffect(db, {
    actorId: agent.agentActorEntityId,
    organizationId: agent.organizationId,
    ownerUserId: agent.ownerUserId,
  });
  if (dm !== conversationId) return null;
  const rows = yield* step(() =>
    db
      .select()
      .from(agentSubscriptions)
      .where(
        and(
          eq(agentSubscriptions.organizationId, agent.organizationId),
          eq(agentSubscriptions.userAgentId, agent.userAgentId),
          isNull(agentSubscriptions.automaticSlot),
          noOtherReview(db, gt(agentWorkItems.createdAt, createdAt)),
        ),
      )
      .orderBy(asc(agentSubscriptions.createdAt), asc(agentSubscriptions.id)),
  );
  if (!rows.some(({ lastEventAt }) => lastEventAt && lastEventAt >= since && lastEventAt <= now))
    return null;
  const figures = yield* loadSubscriptionFigures(db, rows, since);
  return weeklyReviewBody(
    period,
    rows.map((subscription) => ({ subscription, figures: figures.get(subscription.id)! })),
  );
});

const admitReview = Effect.fn("admitReview")(function* (
  db: DatabaseExecutor,
  agent: AgentRef,
  review: Omit<Extract<AdmissionTrigger, { type: "review" }>, "type" | "agent">,
  now: Date,
) {
  const { items, hints } = yield* admitEffect(db, [{ type: "review", agent, ...review }], now);
  for (const hint of hints) effectsFor(db).hint(hint);
  return items[0] ?? null;
});

/** Queues a setup review in the owner's direct conversation with the agent. */
export function admitSetupReview(
  db: DatabaseExecutor,
  agent: AgentRef,
  place: TurnPlace,
  now = new Date(),
) {
  return runWorkflow(
    admitReview(
      db,
      agent,
      { reason: "setup", period: setupPeriod(now), place, body: setupReviewBody },
      now,
    ),
  );
}

/**
 * Queues a weekly review for each enabled agent whose subscriptions matched events in the last 7
 * days and that had no review in that time. An agent with nothing to report gets none, and so
 * does one whose owner has no direct conversation with it: a timer never opens one.
 */
export function fireDueReviews(db: DatabaseExecutor, now = new Date()) {
  return runWorkflow(queueWeeklyReviews(db, now));
}

const queueWeeklyReviews = Effect.fn("queueWeeklyReviews")(function* (
  db: DatabaseExecutor,
  now: Date,
) {
  const since = new Date(now.getTime() - reviewPeriodMs);
  const due = yield* step(() =>
    db
      .selectDistinct({
        organizationId: agentSubscriptions.organizationId,
        userAgentId: agentSubscriptions.userAgentId,
        agentActorEntityId: agentSubscriptions.agentActorEntityId,
        ownerUserId: agentSubscriptions.ownerUserId,
      })
      .from(agentSubscriptions)
      .innerJoin(userAgents, eq(userAgents.id, agentSubscriptions.userAgentId))
      .where(
        and(
          eq(userAgents.enabled, true),
          isNull(userAgents.deletedAt),
          isNull(agentSubscriptions.automaticSlot),
          gte(agentSubscriptions.lastEventAt, since),
          lte(agentSubscriptions.lastEventAt, now),
          noOtherReview(db, gte(agentWorkItems.createdAt, since)),
        ),
      )
      .orderBy(asc(agentSubscriptions.userAgentId))
      .limit(reviewFireLimit),
  );
  if (!due.length) return 0;
  const rows = yield* step(() =>
    db
      .select()
      .from(agentSubscriptions)
      .where(
        and(
          isNull(agentSubscriptions.automaticSlot),
          or(
            ...due.map((agent) =>
              and(
                eq(agentSubscriptions.organizationId, agent.organizationId),
                eq(agentSubscriptions.userAgentId, agent.userAgentId),
              ),
            ),
          ),
        ),
      )
      .orderBy(asc(agentSubscriptions.createdAt), asc(agentSubscriptions.id)),
  );
  const figures = yield* loadSubscriptionFigures(db, rows, since);
  const period = isoWeek(now);
  let fired = 0;
  for (const agent of due) {
    const conversationId = yield* ownerDirectMessageEffect(db, {
      actorId: agent.agentActorEntityId,
      organizationId: agent.organizationId,
      ownerUserId: agent.ownerUserId,
    });
    if (!conversationId) continue;
    const own = rows
      .filter(
        (row) =>
          row.organizationId === agent.organizationId && row.userAgentId === agent.userAgentId,
      )
      .map((subscription) => ({ subscription, figures: figures.get(subscription.id)! }));
    const item = yield* admitReview(
      db,
      agent,
      {
        reason: "weekly",
        period,
        place: { conversationId, threadId: null },
        body: weeklyReviewBody(period, own),
      },
      now,
    );
    if (item) fired++;
  }
  return fired;
});

/**
 * Fires due weekly reviews for every owner. Trusted: the server's periodic worker runs it. Returns
 * how many review items it queued, and the hints to publish after commit.
 */
export function fireReviews(db: DatabaseExecutor, now = new Date()) {
  return commit(db, (tx) => fireDueReviews(tx, now));
}
