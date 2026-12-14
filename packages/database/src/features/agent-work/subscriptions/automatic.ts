import {
  automaticThreadFollow,
  liveTurnStatuses,
  sessionKeys,
} from "@substrate/contracts/agent-work";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { commit, effectsFor } from "../../../core/effects";
import type { Database, DatabaseExecutor } from "../../../core/executor";
import { AccessDeniedError } from "../../../errors";
import { setItemStatusEffect } from "../queue/items";
import type { AgentRef } from "../queue/sessions";
import { agentSessions } from "../queue/sessions.schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentTurns } from "../turns/turns.schema";
import { runWorkflow, step, failWork } from "../workflow";
import { conversationPairKey, visibleConversationPairs } from "./access";
import type { SubscriptionRow } from "./subscriptions";
import { agentSubscriptions } from "./subscriptions.schema";
import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, notExists, or, sql } from "drizzle-orm";
import { DateTime, Effect } from "effect";

export const unexpiredSubscription = (now = new Date()) =>
  or(isNull(agentSubscriptions.expiresAt), gt(agentSubscriptions.expiresAt, now));

function changed(db: DatabaseExecutor, row: SubscriptionRow) {
  effectsFor(db).hint({
    audience: realtimeKeys.user(row.ownerUserId),
    domain: "agent-work",
    workOrganizationId: row.organizationId,
  });
}

const dropQueued = Effect.fn("dropQueued")(function* (
  db: DatabaseExecutor,
  rows: SubscriptionRow[],
) {
  if (!rows.length) return;
  const pending = yield* step(() =>
    db
      .select({ id: agentWorkItems.id })
      .from(agentWorkItems)
      .innerJoin(agentSessions, eq(agentSessions.id, agentWorkItems.sessionId))
      .where(
        and(
          eq(agentWorkItems.status, "pending"),
          eq(agentWorkItems.source, "subscription_event"),
          or(
            ...rows.map((row) =>
              and(
                eq(agentSessions.userAgentId, row.userAgentId),
                eq(agentSessions.key, sessionKeys.subscription(row.id)),
              ),
            ),
          ),
        ),
      ),
  );
  yield* setItemStatusEffect(
    db,
    pending.map((item) => item.id),
    "drop",
    { reason: "automatic_follow_ended" },
  );
});

/**
 * Called only for an admitted owner mention in a channel or group, in the message transaction.
 * Slots and target uniqueness arbitrate concurrent mentions without locks or an unbounded history.
 */
export function ensureThreadFollow(...args: Parameters<typeof ensureThreadFollowEffect>) {
  return runWorkflow(ensureThreadFollowEffect(...args));
}

export const ensureThreadFollowEffect = Effect.fn("ensureThreadFollowEffect")(function* (
  db: DatabaseExecutor,
  agent: AgentRef,
  conversationId: string,
  threadId: string,
  at?: Date,
) {
  const now = at ?? (yield* DateTime.nowAsDate);
  const pair = {
    actorEntityId: agent.agentActorEntityId,
    ownerUserId: agent.ownerUserId,
    conversationId,
  };
  const visible = yield* step(() => visibleConversationPairs(db, agent.organizationId, [pair]));
  if (!visible.has(conversationPairKey(pair))) return yield* failWork(new AccessDeniedError());
  const expiresAt = new Date(now.getTime() + automaticThreadFollow.lifetimeMs);
  for (;;) {
    const rows = yield* step(() =>
      db
        .select()
        .from(agentSubscriptions)
        .where(
          and(
            eq(agentSubscriptions.userAgentId, agent.userAgentId),
            or(
              isNotNull(agentSubscriptions.automaticSlot),
              and(
                eq(agentSubscriptions.scopeConversationId, conversationId),
                eq(agentSubscriptions.scopeThreadId, threadId),
              ),
            ),
          ),
        )
        .orderBy(asc(agentSubscriptions.expiresAt), asc(agentSubscriptions.id)),
    );
    const existing = rows.find(
      (row) => row.scopeConversationId === conversationId && row.scopeThreadId === threadId,
    );
    if (existing && existing.expiresAt === null) return existing;
    if (existing && existing.expiresAt! > now) {
      if (existing.status === "paused") return existing;
      const [renewed] = yield* step(() =>
        db
          .update(agentSubscriptions)
          .set({
            expiresAt: sql`greatest(${agentSubscriptions.expiresAt}, ${expiresAt.toISOString()}::timestamptz)`,
          })
          .where(
            and(eq(agentSubscriptions.id, existing.id), eq(agentSubscriptions.status, "active")),
          )
          .returning(),
      );
      if (!renewed) continue;
      return renewed;
    }
    const automatic = rows.filter((row) => row.automaticSlot !== null);
    const replace =
      existing ?? (automatic.length >= automaticThreadFollow.perAgent ? automatic[0] : undefined);
    if (replace) {
      const [deleted] = yield* step(() =>
        db
          .delete(agentSubscriptions)
          .where(
            and(
              eq(agentSubscriptions.id, replace.id),
              eq(agentSubscriptions.expiresAt, replace.expiresAt!),
            ),
          )
          .returning(),
      );
      if (!deleted) continue;
      // Claims lock queue items before updating a subscription's burst. Do not take those
      // locks after this delete: a concurrent claim could deadlock.
      changed(db, deleted);
    }
    const occupied = new Set(
      automatic.filter((row) => row.id !== replace?.id).map((row) => row.automaticSlot),
    );
    const slot = Array.from(
      { length: automaticThreadFollow.perAgent },
      (_, index) => index + 1,
    ).find((value) => !occupied.has(value))!;
    const [created] = yield* step(() =>
      db
        .insert(agentSubscriptions)
        .values({
          ...agent,
          scope: "conversation",
          scopeConversationId: conversationId,
          scopeThreadId: threadId,
          groups: ["comments"],
          status: "active",
          createdBy: "owner",
          automaticSlot: slot,
          expiresAt,
          instructions: automaticThreadFollow.instructions,
          destinationConversationId: conversationId,
          destinationThreadId: threadId,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .returning(),
    );
    if (!created) continue;
    changed(db, created);
    return created;
  }
});

/** A scoped human reply is activity; no text classifier or extra model call is needed. */
export async function renewThreadFollows(db: DatabaseExecutor, ids: string[], now = new Date()) {
  if (!ids.length) return;
  await db
    .update(agentSubscriptions)
    .set({
      expiresAt: sql`greatest(${agentSubscriptions.expiresAt}, ${new Date(now.getTime() + automaticThreadFollow.lifetimeMs).toISOString()}::timestamptz)`,
    })
    .where(
      and(
        inArray(agentSubscriptions.id, ids),
        isNotNull(agentSubscriptions.automaticSlot),
        eq(agentSubscriptions.status, "active"),
        gt(agentSubscriptions.expiresAt, now),
      ),
    );
}

/** Runs on the existing hourly maintenance path. Live turns are left alone. */
export function deleteExpiredThreadFollows(db: Database, now: Date, limit: number) {
  return runWorkflow(expireThreadFollows(db, now, limit));
}

const expireThreadFollows = Effect.fn("expireThreadFollows")(function* (
  db: Database,
  now: Date,
  limit: number,
) {
  const [any] = yield* step(() =>
    db
      .select({ id: agentSubscriptions.id })
      .from(agentSubscriptions)
      .where(lte(agentSubscriptions.expiresAt, now))
      .limit(1),
  );
  if (!any) return 0;
  const { result } = yield* step(() =>
    commit(db, (tx) => runWorkflow(deleteExpired(tx, now, limit))),
  );
  // Release subscription-row locks before taking queue locks, as claims take them in the
  // opposite order. If cleanup stops between commits, claims still drop the missing follow.
  if (result.length) yield* step(() => commit(db, (tx) => runWorkflow(dropQueued(tx, result))));
  return result.length;
});

const deleteExpired = Effect.fn("deleteExpired")(function* (
  tx: DatabaseExecutor,
  now: Date,
  limit: number,
) {
  const expired = tx
    .select({ id: agentSubscriptions.id })
    .from(agentSubscriptions)
    .where(
      and(
        lte(agentSubscriptions.expiresAt, now),
        notExists(
          tx
            .select({ id: agentTurns.id })
            .from(agentTurns)
            .innerJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
            .where(
              and(
                eq(agentSessions.userAgentId, agentSubscriptions.userAgentId),
                sql`${agentSessions.key} = 'subscription:' || ${agentSubscriptions.id}::text`,
                inArray(agentTurns.status, [...liveTurnStatuses]),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(agentSubscriptions.expiresAt))
    .limit(limit);
  const deleted = yield* step(() =>
    tx
      .delete(agentSubscriptions)
      .where(and(inArray(agentSubscriptions.id, expired), lte(agentSubscriptions.expiresAt, now)))
      .returning(),
  );
  for (const row of deleted) changed(tx, row);
  return deleted;
});
