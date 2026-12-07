import {
  signalNextStep,
  type SignalEndedReason,
  type SignalUrlStatus,
} from "@substrate/contracts/external-assistants";
import type {
  ExternalToolInput,
  ExternalToolOutput,
} from "@substrate/contracts/external-assistants/tools";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { externalAssistants } from "../../../core/actors/external-assistants.schema";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { ConflictError } from "../../../errors";
import type { ReceivingTools } from "../execution/direct";
import type { ExternalAssistantIdentity } from "../identity/repository";
import { externalInboxItems } from "../inbox/inbox.schema";
import { webhookState } from "../wake/channels";
import { eventSubscriptionState } from "../wake/subscriptions";
import { externalSignalUrls } from "./receiving.schema";
import {
  generateSignalToken,
  hashSignalToken,
  ifNoneMatchTags,
  isSignalToken,
  signalValue,
} from "./token";
import { and, desc, eq, gt, gte, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";
import { QueryBuilder, type PgColumn } from "drizzle-orm/pg-core";

/** An ended URL answers 410 for this long; after it, it is unknown (404) and may be deleted. */
const endedKept = sql`now() - interval '30 days'`;

/** Without a working signal URL, the assistant polls get_inbox this often. */
const pollSeconds = 60;
/** With a live signal URL, a backstop sweep in case a signal is missed. */
const backstopSeconds = 900;

export const signalPath = "/agent-signals";

/**
 * The signal URL status of an assistant, as one scalar subquery on
 * `external_signal_urls_assistant_idx`: "active" with a live URL, "ended" when its newest URL ended
 * in the last 30 days, else "missing".
 */
export function signalUrlStatusOf(assistantId: PgColumn | string): SQL<SignalUrlStatus> {
  const url = externalSignalUrls;
  // A query builder, not raw SQL: Drizzle writes the column names of a raw fragment without their
  // table in a one-table select, so `assistant_id = id` would compare two columns of this table.
  const status = new QueryBuilder()
    .select({
      status: sql`CASE
        WHEN bool_or(${url.endedAt} IS NULL) THEN 'active'
        WHEN count(*) > 0 THEN 'ended'
        ELSE 'missing' END`,
    })
    .from(url)
    .where(
      and(eq(url.assistantId, assistantId), or(isNull(url.endedAt), gt(url.endedAt, endedKept))),
    );
  return sql<SignalUrlStatus>`${status}`;
}

/** Ends the assistant's live signal URL, if it has one. One statement. */
export async function endSignalUrl(
  tx: DatabaseExecutor,
  assistantId: string,
  reason: SignalEndedReason,
) {
  await tx
    .update(externalSignalUrls)
    .set({ endedAt: sql`now()`, endedReason: reason })
    .where(
      and(eq(externalSignalUrls.assistantId, assistantId), isNull(externalSignalUrls.endedAt)),
    );
}

function nextStepFor(status: SignalUrlStatus): string {
  switch (status) {
    case "active":
      return `Your signal URL works. When it answers 200, read get_inbox. Also read get_inbox every ${backstopSeconds} seconds, in case a signal is missed.`;
    case "ended":
      return `Your signal URL ended. Call configure_receiving with signalUrl true to get a new one, then update your hook. Until then, read get_inbox every ${pollSeconds} seconds.`;
    case "missing":
      return `You have no signal URL. Read get_inbox every ${pollSeconds} seconds. If your platform can run a hook, call configure_receiving with signalUrl true to get one.`;
  }
}

const pollAfter = (status: SignalUrlStatus) =>
  status === "active" ? backstopSeconds : pollSeconds;

/**
 * Signal URLs of one assistant, for configure_receiving and get_overview. `signalBaseUrl` is the
 * server's public base URL; the full URL is returned once, when it is issued.
 */
export function externalReceivingTools(
  assistant: ExternalAssistantIdentity,
  options: { signalBaseUrl: string },
): ReceivingTools {
  const base = options.signalBaseUrl.replace(/\/+$/, "");
  async function status(tx: DatabaseExecutor): Promise<SignalUrlStatus> {
    const [row] = await tx
      .select({ status: signalUrlStatusOf(externalAssistants.id) })
      .from(externalAssistants)
      .where(eq(externalAssistants.id, assistant.assistantId));
    return row?.status ?? "missing";
  }
  return {
    status,
    async configure(
      tx: DatabaseExecutor,
      input: ExternalToolInput<"configure_receiving">,
    ): Promise<ExternalToolOutput<"configure_receiving">> {
      if (!input.signalUrl) {
        const current = await status(tx);
        const webhook = await webhookState(tx, assistant.assistantId);
        const eventSubscriptions = await eventSubscriptionState(tx, assistant.assistantId);
        // A live MCP event subscription wakes the assistant at once, as a webhook does.
        if (eventSubscriptions.active > 0 && webhook !== "active" && current !== "active")
          return {
            signalUrl: null,
            signalUrlStatus: current,
            webhook,
            eventSubscriptions,
            pollAfterSeconds: backstopSeconds,
            nextStep: `Your assistant.wake event subscription wakes you when work arrives: then read get_inbox. Renew it before refreshBefore. Also read get_inbox every ${backstopSeconds} seconds, because events missed during an interruption are not sent again.`,
          };
        // A webhook the owner set wakes the assistant at once; it needs no signal URL then.
        if (webhook === "active" && current !== "active")
          return {
            signalUrl: null,
            signalUrlStatus: current,
            webhook,
            eventSubscriptions,
            pollAfterSeconds: backstopSeconds,
            nextStep: `Your owner set a webhook that wakes you when work arrives. When it wakes you, read get_inbox. Also read get_inbox every ${backstopSeconds} seconds, in case a wake is missed.`,
          };
        return {
          signalUrl: null,
          signalUrlStatus: current,
          webhook,
          eventSubscriptions,
          pollAfterSeconds: pollAfter(current),
          nextStep:
            webhook === "ended"
              ? `${nextStepFor(current)} The webhook your owner set stopped working: ask your owner to replace it in Substrate.`
              : nextStepFor(current),
        };
      }
      const { assistantId } = assistant;
      // URLs that ended more than 30 days ago already read as unknown: drop them here, so no
      // background loop is needed.
      await tx
        .delete(externalSignalUrls)
        .where(
          and(
            eq(externalSignalUrls.assistantId, assistantId),
            lt(externalSignalUrls.endedAt, endedKept),
          ),
        );
      await endSignalUrl(tx, assistantId, "url_replaced");
      const token = generateSignalToken();
      // The live-URL index arbitrates concurrent calls: the later one inserts nothing.
      const inserted = await tx
        .insert(externalSignalUrls)
        .values({ assistantId, tokenHash: hashSignalToken(token) })
        .onConflictDoNothing({
          target: externalSignalUrls.assistantId,
          where: sql`${externalSignalUrls.endedAt} IS NULL`,
        })
        .returning({ id: externalSignalUrls.id });
      if (!inserted.length)
        throw new ConflictError(
          "Another signal URL was issued at the same time. Call configure_receiving with signalUrl true again.",
        );
      // The owner's settings show the status.
      effectsFor(tx).hint({ audience: realtimeKeys.user(assistant.userId), domain: "agents" });
      return {
        signalUrl: `${base}${signalPath}/${token}`,
        signalUrlStatus: "active",
        webhook: await webhookState(tx, assistantId),
        eventSubscriptions: await eventSubscriptionState(tx, assistantId),
        pollAfterSeconds: backstopSeconds,
        nextStep: `Save this URL now: it is not shown again. Set your hook to send GET to it every few seconds, with If-None-Match set to the last ETag it got. On 200, read get_inbox. Also read get_inbox every ${backstopSeconds} seconds, in case a signal is missed.`,
      };
    },
  };
}

export type SignalRead =
  | { status: 200; value: string }
  | { status: 304; value: string }
  | { status: 410; reason: SignalEndedReason; nextStep: string }
  | { status: 404 };

/** The value while the assistant is off and the hook sends no ETag. */
const pausedValue = "paused";

/**
 * Answers one signal check. The hot path: every hook calls it every few seconds, so it costs one
 * read-only statement and no transaction. The statement finds the URL by token hash (unique), joins
 * its assistant by primary key, and only for a live URL of an enabled assistant reads the newest
 * inbox item on `external_inbox_items_assistant_idx` (one index row).
 *
 * While the assistant is off, the value is frozen: the check answers 304 with the caller's own
 * ETag. Its key does not work then, so a wake would only meet an error; when it is on again, the
 * value is the newest item, which differs from any frozen value unless nothing new came, and the
 * hook wakes the assistant once.
 *
 * A malformed token is rejected before any query.
 */
export async function readSignal(
  db: DatabaseExecutor,
  token: string,
  ifNoneMatch: string | null | undefined,
): Promise<SignalRead> {
  if (!isSignalToken(token)) return { status: 404 };
  const tokenHash = hashSignalToken(token);
  const url = externalSignalUrls;
  // The newest item of the URL's assistant, on external_inbox_items_assistant_idx. Written as a
  // range of one value, not `=`: with `=`, PostgreSQL treats the outer assistant ID as a constant,
  // drops assistant_id from the order, and may walk the primary key backward instead, filtering
  // every newer item of other assistants. The range keeps the (assistant_id, id) order, which only
  // that index gives, so the scan stops at the first row.
  const newest = db
    .select({ id: externalInboxItems.id })
    .from(externalInboxItems)
    .where(
      and(
        gte(externalInboxItems.assistantId, url.assistantId),
        lte(externalInboxItems.assistantId, url.assistantId),
      ),
    )
    .orderBy(desc(externalInboxItems.assistantId), desc(externalInboxItems.id))
    .limit(1);
  const [row] = await db
    .select({
      endedReason: url.endedReason,
      live: sql<boolean>`${url.endedAt} IS NULL`,
      enabled: externalAssistants.enabled,
      newest: sql<
        string | null
      >`CASE WHEN ${url.endedAt} IS NULL AND ${externalAssistants.enabled} THEN ${newest} END`,
    })
    .from(url)
    .innerJoin(externalAssistants, eq(externalAssistants.id, url.assistantId))
    .where(and(eq(url.tokenHash, tokenHash), or(isNull(url.endedAt), gt(url.endedAt, endedKept))));
  if (!row) return { status: 404 };
  if (!row.live) {
    // external_signal_urls_ended_check gives every ended URL its reason.
    const reason = row.endedReason ?? "url_replaced";
    return { status: 410, reason, nextStep: signalNextStep(reason) };
  }
  const tags = ifNoneMatchTags(ifNoneMatch);
  if (!row.enabled) return { status: 304, value: tags.find((tag) => tag !== "*") ?? pausedValue };
  const value = signalValue(tokenHash, row.newest);
  if (tags.includes(value) || tags.includes("*")) return { status: 304, value };
  return { status: 200, value };
}
