import {
  eventSubscriptionLimits,
  type ExternalEventSubscriptions,
  type WakeChannelEndedReason,
} from "@substrate/contracts/external-assistants";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { commit, effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { externalWakeChannels } from "./wake.schema";
import { and, count, eq, gt, isNotNull, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { QueryBuilder, type PgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";

/*
 * An MCP client's event subscriptions (`events/subscribe`) are wake channels of kind `mcp_event`:
 * the same queue, worker and send-time checks as a webhook. The assistant's own credential makes
 * them, never its owner. A subscription is named by its callback URL: the one event takes no
 * arguments, so (assistant, URL) is the whole key, and the server derives its ID from it.
 */

const channel = externalWakeChannels;

/** The assistant's MCP event channels. */
const eventsOf = (assistantId: string) =>
  and(eq(channel.assistantId, assistantId), eq(channel.kind, "mcp_event"));

/** A channel that still receives events: not ended, and within its granted lifetime. */
const live = and(isNull(channel.endedAt), gt(channel.expiresAt, sql`now()`));

const summaryRow = z.object({ active: z.number().int(), refreshBefore: z.string().nullable() });

/**
 * The assistant's live subscriptions as a JSON scalar subquery, for the settings list: one probe
 * of `external_wake_channels_assistant_idx` per assistant, in the list's own statement.
 */
export function eventSubscriptionsOf(assistantId: PgColumn): SQL<string> {
  const summary = new QueryBuilder()
    .select({
      summary: sql`json_build_object(
        'active', count(*),
        'refreshBefore', min(${channel.expiresAt}))::text`,
    })
    .from(channel)
    .where(and(eq(channel.assistantId, assistantId), eq(channel.kind, "mcp_event"), live));
  return sql<string>`${summary}`;
}

/** The settings shape of `eventSubscriptionsOf`; null for an assistant just created. */
export function eventSubscriptionStatus(summary: string | null): ExternalEventSubscriptions {
  if (summary === null) return { active: 0, refreshBefore: null };
  const row = summaryRow.parse(JSON.parse(summary));
  return {
    active: row.active,
    refreshBefore: row.refreshBefore === null ? null : new Date(row.refreshBefore).toISOString(),
  };
}

/** What configure_receiving reports about the assistant's event subscriptions. One read. */
export async function eventSubscriptionState(
  db: DatabaseExecutor,
  assistantId: string,
): Promise<ExternalEventSubscriptions> {
  const [row] = await db
    .select({ summary: eventSubscriptionsOf(externalAssistants.id) })
    .from(externalAssistants)
    .where(eq(externalAssistants.id, assistantId));
  return row ? eventSubscriptionStatus(row.summary) : { active: 0, refreshBefore: null };
}

/**
 * Ends the assistant's live event subscriptions: its credential was replaced or disconnected, or
 * it was turned off. Its waiting wakes are skipped at send time. One statement.
 */
export async function endEventSubscriptions(
  tx: DatabaseExecutor,
  assistantId: string,
  reason: WakeChannelEndedReason,
) {
  await tx
    .update(channel)
    .set({ endedAt: sql`now()`, endedReason: reason })
    .where(and(eventsOf(assistantId), isNull(channel.endedAt)));
}

export type EventSubscriptionResult = { refused: "limit" } | { refused: undefined };

/**
 * Before a subscribe's callback check, in one read: `renewal` when a live subscription for `url`
 * exists (it was verified when made), `full` when the assistant holds the most live ones, else
 * `new`. `subscribeEvents` checks the limit again under its lock.
 */
export async function eventSubscriptionSlot(
  db: DatabaseExecutor,
  assistantId: string,
  url: string,
): Promise<"renewal" | "new" | "full"> {
  const [row] = await db
    .select({
      held: count(),
      renewal: sql<boolean>`coalesce(bool_or(${channel.url} = ${url}), false)`,
    })
    .from(channel)
    .where(and(eventsOf(assistantId), live));
  if (row?.renewal) return "renewal";
  return (row?.held ?? 0) >= eventSubscriptionLimits.perAssistant ? "full" : "new";
}

const changed = (tx: DatabaseExecutor, userId: string) =>
  effectsFor(tx).hint({ audience: realtimeKeys.user(userId), domain: "agents" });

/**
 * Creates or renews the subscription for `url`, after the caller verified the callback. A renewal
 * keeps the row, so the server-derived ID stays; it replaces the secret and moves the expiry. The
 * assistant's row is locked, so two subscribes at once cannot pass the limit together. Ended and
 * expired subscriptions are deleted here, so no background loop collects them.
 */
export function subscribeEvents(
  db: DatabaseExecutor,
  input: {
    assistantId: string;
    userId: string;
    url: string;
    secretCiphertext: string;
    expiresAt: Date;
  },
) {
  return commit(db, async (tx): Promise<EventSubscriptionResult> => {
    await tx
      .select({ id: externalAssistants.id })
      .from(externalAssistants)
      .where(eq(externalAssistants.id, input.assistantId))
      .for("update");
    await tx
      .delete(channel)
      .where(
        and(
          eventsOf(input.assistantId),
          or(isNotNull(channel.endedAt), lte(channel.expiresAt, sql`now()`)),
        ),
      );
    const values = { secretCiphertext: input.secretCiphertext, expiresAt: input.expiresAt };
    const renewed = await tx
      .update(channel)
      .set(values)
      .where(and(eventsOf(input.assistantId), eq(channel.url, input.url)))
      .returning({ id: channel.id });
    if (!renewed.length) {
      const [held] = await tx
        .select({ count: count() })
        .from(channel)
        .where(eventsOf(input.assistantId));
      if (held!.count >= eventSubscriptionLimits.perAssistant) return { refused: "limit" };
      await tx
        .insert(channel)
        .values({ assistantId: input.assistantId, kind: "mcp_event", url: input.url, ...values });
    }
    changed(tx, input.userId);
    return { refused: undefined };
  });
}

/** Ends the subscription for `url` if there is one: deleting it drops its waiting wakes too. */
export function unsubscribeEvents(
  db: DatabaseExecutor,
  input: { assistantId: string; userId: string; url: string },
) {
  return commit(db, async (tx) => {
    const removed = await tx
      .delete(channel)
      .where(and(eventsOf(input.assistantId), eq(channel.url, input.url)))
      .returning({ id: channel.id });
    if (removed.length) changed(tx, input.userId);
    return null;
  });
}
