import {
  externalProviderInfo,
  wakeChannelEndedReasons,
  wakeDeliveryStatuses,
  type ExternalWebhookStatus,
  type WakeDeliveryStatus,
} from "@substrate/contracts/external-assistants";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { AccessDeniedError, ValidationError, violatedConstraint } from "../../../errors";
import { externalWakeChannels } from "./wake.schema";
import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import { QueryBuilder, type PgColumn } from "drizzle-orm/pg-core";
import { z } from "zod";

/** Refusals in a row after which the server stops sending to a channel. */
export const wakeRefusalLimit = 3;

const timestamp = z
  .string()
  .nullable()
  .transform((value) => (value === null ? null : new Date(value).toISOString()));
const webhookRow = z
  .object({
    endedReason: z.enum(wakeChannelEndedReasons).nullable(),
    verifiedAt: timestamp,
    lastDeliveryAt: timestamp,
    lastStatus: z.enum(wakeDeliveryStatuses).nullable(),
  })
  .nullable();

/**
 * The assistant's webhook as a JSON scalar subquery, for the settings list: one probe of
 * `external_wake_channels_webhook_unique` per assistant, in the list's own statement.
 */
export function webhookSummaryOf(assistantId: PgColumn): SQL<string | null> {
  const channel = externalWakeChannels;
  const summary = new QueryBuilder()
    .select({
      summary: sql`json_build_object(
        'endedReason', ${channel.endedReason},
        'verifiedAt', ${channel.verifiedAt},
        'lastDeliveryAt', ${channel.lastDeliveryAt},
        'lastStatus', ${channel.lastStatus})::text`,
    })
    .from(channel)
    .where(and(eq(channel.assistantId, assistantId), eq(channel.kind, "webhook")));
  return sql<string | null>`${summary}`;
}

/** The settings shape of `webhookSummaryOf`. It holds neither the URL nor the key. */
export function webhookStatus(summary: string | null): ExternalWebhookStatus | null {
  const row = webhookRow.parse(summary === null ? null : JSON.parse(summary));
  if (!row) return null;
  return { status: row.endedReason ? "ended" : "active", ...row };
}

/** What configure_receiving reports about the webhook. */
export async function webhookState(
  db: DatabaseExecutor,
  assistantId: string,
): Promise<"active" | "missing" | "ended"> {
  const [row] = await db
    .select({ endedAt: externalWakeChannels.endedAt })
    .from(externalWakeChannels)
    .where(
      and(
        eq(externalWakeChannels.assistantId, assistantId),
        eq(externalWakeChannels.kind, "webhook"),
      ),
    );
  if (!row) return "missing";
  return row.endedAt ? "ended" : "active";
}

function refusalsAfter(status: WakeDeliveryStatus): SQL {
  switch (status) {
    case "refused":
      return sql`${externalWakeChannels.refusals} + 1`;
    case "sent":
      return sql`0`;
    case "gone":
    case "failed":
    case "rejected":
      return sql`${externalWakeChannels.refusals}`;
  }
}

/** The reason a channel ends after `status`, as SQL; NULL when it stays live. */
function endingReason(status: WakeDeliveryStatus): SQL {
  switch (status) {
    case "gone":
      return sql`'gone'`;
    case "refused":
      return sql`CASE WHEN ${externalWakeChannels.refusals} + 1 >= ${wakeRefusalLimit} THEN 'refused' END`;
    case "sent":
    case "failed":
    case "rejected":
      return sql`NULL`;
  }
}

/**
 * The SET clause of a channel after an attempt with `status`: a sent wake verifies it and resets
 * its refusals; a refusal counts, and the third in a row ends it; 410 ends it at once.
 */
export function channelOutcome(status: WakeDeliveryStatus) {
  const channel = externalWakeChannels;
  const sent = status === "sent";
  const ends = endingReason(status);
  return {
    lastStatus: status,
    lastDeliveryAt: sent ? sql`now()` : sql`${channel.lastDeliveryAt}`,
    verifiedAt: sent ? sql`coalesce(${channel.verifiedAt}, now())` : sql`${channel.verifiedAt}`,
    refusals: refusalsAfter(status),
    endedReason: sql`coalesce(${channel.endedReason}, ${ends})`,
    endedAt: sql`CASE WHEN ${channel.endedAt} IS NULL AND ${ends} IS NOT NULL THEN now() ELSE ${channel.endedAt} END`,
  };
}

/** Deletes an assistant's wake channels and, through the cascade, their waiting wakes. */
export async function deleteWakeChannels(tx: DatabaseExecutor, assistantId: string) {
  await tx.delete(externalWakeChannels).where(eq(externalWakeChannels.assistantId, assistantId));
}

/**
 * The owner's webhooks in one organization. The caller seals the key; this module never sees it.
 * Each write hints the owner's assistant settings.
 */
export function createWakeChannelRepository(
  db: DatabaseExecutor,
  userId: string,
  organizationId: string,
) {
  async function owned(tx: DatabaseExecutor, id: string) {
    const [assistant] = await tx
      .select({ id: externalAssistants.id, provider: externalAssistants.provider })
      .from(externalAssistants)
      .where(
        and(
          eq(externalAssistants.id, id),
          eq(externalAssistants.userId, userId),
          eq(externalAssistants.organizationId, organizationId),
          isNull(externalAssistants.deletedAt),
        ),
      );
    if (!assistant) throw new AccessDeniedError();
    return assistant;
  }
  const changed = (tx: DatabaseExecutor) =>
    effectsFor(tx).hint({ audience: realtimeKeys.user(userId), domain: "agents" });
  const webhookOf = (assistantId: string) =>
    and(
      eq(externalWakeChannels.assistantId, assistantId),
      eq(externalWakeChannels.kind, "webhook"),
    );
  return {
    /** Replaces the assistant's webhook: its waiting wakes go with the old one. */
    async setWebhook(id: string, webhook: { url: string; secretCiphertext: string }) {
      const assistant = await owned(db, id);
      if (!externalProviderInfo[assistant.provider].wake.includes("webhook"))
        throw new ValidationError(
          `${externalProviderInfo[assistant.provider].label} cannot receive webhooks.`,
        );
      await db.delete(externalWakeChannels).where(webhookOf(assistant.id));
      try {
        await db.insert(externalWakeChannels).values({
          assistantId: assistant.id,
          kind: "webhook",
          url: webhook.url,
          secretCiphertext: webhook.secretCiphertext,
        });
      } catch (error) {
        if (
          error instanceof Error &&
          violatedConstraint(error) === "external_wake_channels_webhook_unique"
        )
          throw new ValidationError("The webhook was saved twice at the same time. Try again.");
        throw error;
      }
      changed(db);
      return null;
    },
    async removeWebhook(id: string) {
      const assistant = await owned(db, id);
      await db.delete(externalWakeChannels).where(webhookOf(assistant.id));
      changed(db);
      return null;
    },
    /** Where a test wake goes. Fails with a fix when no webhook is set. */
    async webhookTarget(id: string) {
      const assistant = await owned(db, id);
      const [channel] = await db
        .select({
          id: externalWakeChannels.id,
          url: externalWakeChannels.url,
          secretCiphertext: externalWakeChannels.secretCiphertext,
        })
        .from(externalWakeChannels)
        .where(webhookOf(assistant.id));
      if (!channel) throw new ValidationError("Add the webhook first, then test it.");
      return { ...channel, assistantId: assistant.id };
    },
    /** Records a test wake's outcome as a wake's, so the settings show it. */
    async recordTest(channelId: string, status: WakeDeliveryStatus) {
      await db
        .update(externalWakeChannels)
        .set(channelOutcome(status))
        .where(eq(externalWakeChannels.id, channelId));
      changed(db);
      return null;
    },
  };
}
