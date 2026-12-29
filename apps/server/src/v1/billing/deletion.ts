import {
  claimDeletion,
  deletionSchedule,
  deletionStep,
  finalWarningLeadMs,
  organizationOwners,
  readOrganizationBilling,
  recordDeletionNotice,
  releaseDeletion,
  type Database,
} from "@substrate/database/trusted";

import type { MailDeliveryError } from "../../mail/errors";
import type { LockReason } from "../../mail/messages";
import type { BillingMail } from "../../mail/service";
import type { OrganizationPurgeService } from "../organizations/purge-service";
import { createRetryBackoffMap } from "./retry-backoff";
import { Effect } from "effect";

/**
 * How long one instance may mail or purge an organization before another may take over. A purge
 * that runs longer can meet a second one; both are safe to run, as every purge step is.
 */
const leaseMs = 60 * 60_000;
const firstRetryMs = 60_000;
const maxRetryMs = 60 * 60_000;
export const deletionBatchSize = 5;

export type DeletionResult = "busy" | "not_due" | "notified" | "purged" | "failed";

class PurgeStopped extends Error {
  constructor(readonly result: "busy" | "not_due") {
    super(result);
  }
}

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
  now?: () => number;
}) {
  const { db, mail, now: currentTime = Date.now } = deps;
  /** Failing organizations: when their lease lets a retry in, and the last delay. */
  const retries = createRetryBackoffMap({ firstRetryMs, maxRetryMs });
  /**
   * "Deleted" mails that failed. Their organization's row is gone, so they wait here; a restart
   * loses them.
   */
  const deletedMails = new Map<
    string,
    { name: string; emails: string[]; at: number; delayMs: number }
  >();

  /** Plans the next retry of a failing organization: 1, 2, 4… minutes, at most an hour. */
  const retryAt = (organizationId: string) =>
    new Date(retries.scheduleFailure(organizationId, currentTime()));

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
      deletedMails.set(organizationId, { ...pending, at: currentTime() + delayMs, delayMs });
      console.warn(
        "Workspace deleted mail failed",
        organizationId,
        error instanceof Error ? error.name : "Unknown error",
      );
    }
  }

  async function process(organizationId: string): Promise<DeletionResult> {
    const now = new Date(currentTime());
    const lease = new Date(now.getTime() + leaseMs);
    const row = await claimDeletion(db, organizationId, now, lease);
    if (!row) return "busy";
    const step = deletionStep({ ...row, deletionLeaseUntil: null }, now);
    if (!step || step.at > now || (step.kind === "purge" && step.access.state !== "deletion_due")) {
      await releaseDeletion(db, organizationId, lease, null);
      retries.clear(organizationId);
      return "not_due";
    }
    const reason = reasonOf(row);
    try {
      const owners = await organizationOwners(db, organizationId);
      if (!owners?.emails.length) throw new Error("The organization has no owner to notify.");
      if (step.kind === "purge") {
        await deps.purge.purge(organizationId, async () => {
          const fresh = await readOrganizationBilling(db, organizationId);
          const checkedAt = new Date(currentTime());
          if (fresh?.deletionLeaseUntil?.getTime() !== lease.getTime() || checkedAt >= lease)
            throw new PurgeStopped("busy");
          const next = deletionStep({ ...fresh, deletionLeaseUntil: null }, checkedAt);
          if (
            next?.kind !== "purge" ||
            next.at > checkedAt ||
            next.access.state !== "deletion_due" ||
            next.access.lockedAt?.getTime() !== step.access.lockedAt?.getTime()
          )
            throw new PurgeStopped("not_due");
        });
        console.info(`Organization purge: ${organizationId} (${logReason(reason)}) purged`);
        retries.clear(organizationId);
        deletedMails.set(organizationId, {
          name: owners.name,
          emails: owners.emails,
          at: currentTime(),
          delayMs: firstRetryMs / 2,
        });
        await sendDeleted(organizationId);
        return "purged";
      }
      const deletionAt = new Date(
        Math.max(step.access.deletionDueAt!.getTime(), now.getTime() + finalWarningLeadMs),
      );
      const notice = { organizationName: owners.name, reason, deletionAt };
      await sendAll(owners.emails, (to) =>
        step.kind === "final_warning"
          ? mail.deletionWarning(to, notice)
          : mail.workspaceLocked(to, notice),
      );
      const deliveredAt = new Date(currentTime());
      if (deliveredAt >= lease) return "busy";
      const recorded = await recordDeletionNotice(db, organizationId, lease, {
        notifiedLockAt: step.access.lockedAt!,
        finalWarningSentAt: step.kind === "final_warning" ? deliveredAt : null,
      });
      retries.clear(organizationId);
      return recorded ? "notified" : "busy";
    } catch (error) {
      if (error instanceof PurgeStopped) {
        if (error.result === "not_due") await releaseDeletion(db, organizationId, lease, null);
        retries.clear(organizationId);
        return error.result;
      }
      const errorName = error instanceof Error ? error.name : "Unknown error";
      if (step.kind === "purge")
        console.error(
          `Organization purge: ${organizationId} (${logReason(reason)}) failed`,
          errorName,
        );
      else
        console.warn(
          `Organization deletion step ${step.kind} failed: ${organizationId}`,
          errorName,
        );
      await releaseDeletion(db, organizationId, lease, retryAt(organizationId));
      return "failed";
    }
  }

  return {
    /** One batch and a lookahead to distinguish an immediate rerun from a later deadline. */
    async due(now: number, horizonMs: number) {
      const schedule = await deletionSchedule(db, new Date(now), horizonMs, deletionBatchSize + 1);
      const due = schedule.filter(({ step }) => step.at.getTime() <= now);
      const later = schedule.find(({ step }) => step.at.getTime() > now);
      // A full page can hide due retries. Preserve their backoff until the backlog drains.
      if (due.length <= deletionBatchSize)
        retries.prune(now, new Set(due.map(({ organizationId }) => organizationId)));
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
        retries.nextAt() ?? Infinity,
        ...[...deletedMails.values()].map((retry) => retry.at),
      );
      return Number.isFinite(next) ? next : undefined;
    },
  };
}
export type OrganizationDeletion = ReturnType<typeof createOrganizationDeletion>;
