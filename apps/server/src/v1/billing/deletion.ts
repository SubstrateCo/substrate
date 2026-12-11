import {
  claimDeletion,
  deletionSchedule,
  deletionStep,
  finalWarningLeadMs,
  organizationOwners,
  recordDeletionNotice,
  releaseDeletion,
  type Database,
} from "@substrate/database/trusted";

import type { MailDeliveryError } from "../../mail/errors";
import type { LockReason } from "../../mail/messages";
import type { BillingMail } from "../../mail/service";
import { systemTimers, type Timers } from "../../shared/wake-loop";
import type { OrganizationPurgeService } from "../organizations/purge-service";
import { Effect } from "effect";

/**
 * How long one instance may mail or purge an organization before another may take over. A purge
 * that runs longer can meet a second one; both are safe to run, as every purge step is.
 */
const leaseMs = 60 * 60_000;
const firstRetryMs = 60_000;
const maxRetryMs = 60 * 60_000;

export type DeletionResult = "busy" | "not_due" | "notified" | "purged" | "failed";

/** An organization that ever paid lost its subscription; one that never paid ran out of trial. */
const reasonOf = (row: { everPaid: boolean }): LockReason =>
  row.everPaid ? "subscription_ended" : "trial_ended";
const logReason = (reason: LockReason) =>
  reason === "trial_ended" ? "trial never paid" : "paid subscription lapsed";

/**
 * Deletes organizations whose lock ran out, after telling their owners. Each step works on one
 * organization under its deletion lease, decided again from a fresh read of its row on this
 * server's clock: a payment or a complimentary mark that lands before stops it. Mail goes out
 * before its record, so a crash between them sends again; it never skips a mail. A failure keeps
 * the lease until the retry time, so no instance retries sooner.
 */
export function createOrganizationDeletion(deps: {
  db: Database;
  purge: Pick<OrganizationPurgeService, "purge">;
  mail: BillingMail;
  timers?: Timers;
}) {
  const { db, mail, timers = systemTimers } = deps;
  /** Failing organizations: when their lease lets a retry in, and the last delay. */
  const retries = new Map<string, { at: number; delayMs: number }>();
  /**
   * "Deleted" mails that failed. Their organization's row is gone, so they wait here; a restart
   * loses them.
   */
  const deletedMails = new Map<
    string,
    { name: string; emails: string[]; at: number; delayMs: number }
  >();

  /** Plans the next retry of a failing organization: 1, 2, 4… minutes, at most an hour. */
  function retryAt(organizationId: string) {
    const delayMs = Math.min(
      (retries.get(organizationId)?.delayMs ?? firstRetryMs / 2) * 2,
      maxRetryMs,
    );
    const at = timers.now() + delayMs;
    retries.set(organizationId, { at, delayMs });
    return new Date(at);
  }

  /** Sends to every address; a failure stops at once, so the whole step is retried. */
  async function sendAll(
    emails: string[],
    send: (to: string) => Effect.Effect<void, MailDeliveryError>,
  ) {
    await Effect.runPromise(Effect.forEach(emails, send, { concurrency: 1, discard: true }));
  }

  async function sendDeleted(organizationId: string) {
    const pending = deletedMails.get(organizationId)!;
    try {
      await sendAll(pending.emails, (to) =>
        mail.workspaceDeleted(to, { organizationName: pending.name }),
      );
      deletedMails.delete(organizationId);
    } catch (error) {
      const delayMs = Math.min(pending.delayMs * 2, maxRetryMs);
      deletedMails.set(organizationId, { ...pending, at: timers.now() + delayMs, delayMs });
      console.warn(
        "Workspace deleted mail failed",
        organizationId,
        error instanceof Error ? error.name : "Unknown error",
      );
    }
  }

  async function process(organizationId: string): Promise<DeletionResult> {
    const now = new Date(timers.now());
    const lease = new Date(now.getTime() + leaseMs);
    const row = await claimDeletion(db, organizationId, now, lease);
    if (!row) return "busy";
    // Decided again from the row just read, without the lease this instance now holds.
    const step = deletionStep({ ...row, deletionLeaseUntil: null }, now);
    if (!step || step.at > now || (step.kind === "purge" && step.access.state !== "deletion_due")) {
      await releaseDeletion(db, organizationId, lease, null);
      retries.delete(organizationId);
      return "not_due";
    }
    const reason = reasonOf(row);
    try {
      // Read before a purge: the organization and its members are gone afterwards.
      const owners = await organizationOwners(db, organizationId);
      // Without an owner to warn, nothing is sent, so nothing is purged.
      if (!owners?.emails.length) throw new Error("The organization has no owner to notify.");
      if (step.kind === "purge") {
        try {
          await deps.purge.purge(organizationId);
        } catch (error) {
          console.error(
            `Organization purge: ${organizationId} (${logReason(reason)}) failed`,
            error instanceof Error ? error.name : "Unknown error",
          );
          throw error;
        }
        console.info(`Organization purge: ${organizationId} (${logReason(reason)}) purged`);
        retries.delete(organizationId);
        deletedMails.set(organizationId, {
          name: owners.name,
          emails: owners.emails,
          at: timers.now(),
          delayMs: firstRetryMs / 2,
        });
        await sendDeleted(organizationId);
        return "purged";
      }
      // The purge never comes before this time: it waits 2 days after the final warning.
      const deletionAt = new Date(
        Math.max(step.access.deletionDueAt!.getTime(), now.getTime() + finalWarningLeadMs),
      );
      const notice = { organizationName: owners.name, reason, deletionAt };
      await sendAll(owners.emails, (to) =>
        step.kind === "final_warning"
          ? mail.deletionWarning(to, notice)
          : mail.workspaceLocked(to, notice),
      );
      await recordDeletionNotice(db, organizationId, lease, {
        notifiedLockAt: step.access.lockedAt!,
        // Recorded after the send, so the 2 days count from no earlier than the mail.
        finalWarningSentAt: step.kind === "final_warning" ? new Date(timers.now()) : null,
      });
      retries.delete(organizationId);
      return "notified";
    } catch (error) {
      console.warn(
        `Organization deletion step ${step.kind} failed: ${organizationId}`,
        error instanceof Error ? error.name : "Unknown error",
      );
      await releaseDeletion(db, organizationId, lease, retryAt(organizationId));
      return "failed";
    }
  }

  return {
    /** Organizations whose next step is due at `now`, and when the next later step is due. */
    async due(now: number, horizonMs: number) {
      const schedule = await deletionSchedule(db, new Date(now), horizonMs);
      const due = schedule.filter(({ step }) => step.at.getTime() <= now);
      const later = schedule.find(({ step }) => step.at.getTime() > now);
      // A retry whose organization has nothing due now is over: it was paid, purged or taken over.
      const found = new Set(due.map(({ organizationId }) => organizationId));
      for (const [id, retry] of retries) if (retry.at <= now && !found.has(id)) retries.delete(id);
      return {
        organizationIds: due.map(({ organizationId }) => organizationId),
        next: later?.step.at.getTime(),
      };
    },
    /** Takes the organization's next step if it is still due. Never throws for a failed step. */
    process,
    /** Retries the "deleted" mails that are due. */
    async retryDeletedMails(now: number) {
      for (const [organizationId, pending] of deletedMails)
        if (pending.at <= now) await sendDeleted(organizationId);
    },
    /** When this instance next retries a failed step or a "deleted" mail. */
    nextRetry() {
      const next = Math.min(
        ...[...retries.values(), ...deletedMails.values()].map((retry) => retry.at),
      );
      return Number.isFinite(next) ? next : undefined;
    },
  };
}
export type OrganizationDeletion = ReturnType<typeof createOrganizationDeletion>;
