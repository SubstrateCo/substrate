import {
  eventSubscriptionLimits,
  type ExternalEventSubscriptions,
  type WakeChannelEndedReason,
} from "@substrate/contracts/external-assistants";

import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { apikey } from "../../../core/authentication/api-keys.schema";
import { commit } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { hintAgentOwner } from "../../realtime/routing";
import type { ExternalAssistantIdentity } from "../identity/repository";
import { externalWakeChannels } from "./wake.schema";
import { and, count, eq, gt, isNull, sql, type SQL } from "drizzle-orm";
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
const live = and(isNull(channel.endedAt), gt(channel.expiresAt, sql`statement_timestamp()`));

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
    .select({ summary: eventSubscriptionsOf(userAgents.id) })
    .from(userAgents)
    .where(eq(userAgents.id, assistantId));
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

export type EventSubscriptionResult = { refused: "limit" | "stale" | undefined };

type Subscriber = {
  assistantId: string;
  userId: string;
  url: string;
  credential: NonNullable<ExternalAssistantIdentity["credential"]>;
};

function binding({ assistantId, credential }: Subscriber) {
  return and(
    eq(externalAssistants.userAgentId, assistantId),
    "apiKeyId" in credential
      ? and(
          eq(externalAssistants.apiKeyId, credential.apiKeyId),
          sql`EXISTS (SELECT FROM ${apikey} WHERE ${apikey.id} = ${credential.apiKeyId}
            AND ${apikey.enabled} IS NOT FALSE
            AND (${apikey.expiresAt} IS NULL OR ${apikey.expiresAt} > now()))`,
        )
      : eq(externalAssistants.oauthConnectedAt, credential.oauthConnectedAt),
  );
}

/**
 * Before a subscribe's callback check, in one read: the row ID when a live subscription for `url`
 * exists (it was verified when made), `full` when the assistant holds the most live ones, else
 * `new`. `subscribeEvents` checks the limit again after claiming the connection.
 */
export async function eventSubscriptionSlot(
  db: DatabaseExecutor,
  assistantId: string,
  url: string,
): Promise<{ renewal: string } | "new" | "full"> {
  const [row] = await db
    .select({
      held: count(),
      renewal: sql<string | null>`max(${channel.id}::text) FILTER (WHERE ${channel.url} = ${url})`,
    })
    .from(channel)
    .where(and(eventsOf(assistantId), live));
  if (row?.renewal) return { renewal: row.renewal };
  return (row?.held ?? 0) >= eventSubscriptionLimits.perAssistant ? "full" : "new";
}

/**
 * Creates or renews the subscription for `url`, after the caller verified the callback. A renewal
 * keeps the row, so the server-derived ID stays; it replaces the secret and moves the expiry. The
 * connection write serializes subscriptions with credential and lifecycle changes. Ended and
 * expired subscriptions are deleted here, so no background loop collects them.
 */
export function subscribeEvents(
  db: DatabaseExecutor,
  input: Subscriber & {
    slot: "new" | { renewal: string };
    secretCiphertext: string;
    expiresAt: Date;
  },
) {
  return commit(db, async (tx): Promise<EventSubscriptionResult> => {
    const { assistantId, userId, url, slot, secretCiphertext, expiresAt } = input;
    const active = sql`EXISTS (SELECT FROM ${userAgents} WHERE ${userAgents.id} = ${assistantId}
      AND ${userAgents.userId} = ${userId} AND ${userAgents.enabled} AND ${userAgents.deletedAt} IS NULL)`;
    // Keep this separate: after a wait the next READ COMMITTED statement must see the winner.
    // Renewals also take part: extending a channel across expiry can consume the last slot.
    const [held] = await tx
      .update(externalAssistants)
      .set({ lastSeenAt: sql`${externalAssistants.lastSeenAt}` })
      .where(binding(input))
      .returning({ id: externalAssistants.userAgentId });
    if (!held) return { refused: "stale" };
    if (slot !== "new") {
      // No challenge was sent. Never recreate a removed, ended or expired callback.
      const [renewed] = await tx
        .update(channel)
        .set({ secretCiphertext, expiresAt })
        .where(
          and(
            eventsOf(assistantId),
            eq(channel.id, slot.renewal),
            eq(channel.url, url),
            live,
            active,
          ),
        )
        .returning({ id: channel.id });
      if (!renewed) return { refused: "stale" };
    } else {
      const events = eventsOf(assistantId);
      const [result] = await tx.execute<{ active: boolean; saved: boolean }>(sql`
        WITH cleaned AS (
          DELETE FROM ${channel} WHERE ${events} AND (ended_at IS NOT NULL OR expires_at <= statement_timestamp())
        ), renewed AS (
          UPDATE ${channel} SET secret_ciphertext = ${secretCiphertext}, expires_at = ${expiresAt.toISOString()}
          WHERE ${events} AND ${live} AND url = ${url} AND ${active}
          RETURNING id
        ), created AS (
          INSERT INTO ${channel} (assistant_id, kind, url, secret_ciphertext, expires_at)
          SELECT ${assistantId}, 'mcp_event', ${url}, ${secretCiphertext}, ${expiresAt.toISOString()}
          WHERE ${active} AND NOT EXISTS (SELECT FROM renewed)
            AND (SELECT count(*) FROM ${channel} WHERE ${events} AND ${live}) < ${eventSubscriptionLimits.perAssistant}
          RETURNING id
        )
        SELECT ${active} AS active, EXISTS (SELECT FROM renewed UNION ALL SELECT FROM created) AS saved
      `);
      if (!result?.saved) return { refused: result?.active ? "limit" : "stale" };
    }
    hintAgentOwner(tx, input.userId);
    return { refused: undefined };
  });
}

/** Ends the subscription for `url` if there is one: deleting it drops its waiting wakes too. */
export function unsubscribeEvents(db: DatabaseExecutor, input: Subscriber) {
  return commit(db, async (tx) => {
    const removed = await tx
      .delete(channel)
      .where(
        and(
          eventsOf(input.assistantId),
          eq(channel.url, input.url),
          sql`EXISTS (SELECT FROM ${externalAssistants} WHERE ${binding(input)})`,
        ),
      )
      .returning({ id: channel.id });
    if (removed.length) hintAgentOwner(tx, input.userId);
    return null;
  });
}
