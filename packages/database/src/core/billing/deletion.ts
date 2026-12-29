import {
  billingAccess,
  billingLockDays,
  openSubscriptionStatuses,
  type BillingAccess,
} from "@substrate/contracts/billing";

import type { DatabaseExecutor } from "../executor";
import { billingFactColumns } from "./access";
import { organizationOwnerRows } from "./repository";
import { organizationBilling } from "./schema";
import { and, eq, isNull, lte, notInArray, or, sql } from "drizzle-orm";

const minute = 60_000;
/**
 * The "locked" mail waits this long after the lock starts. When a trial ends, Stripe reports the
 * payment of an owner who added a card a moment later; they must not get a "locked" mail.
 */
export const lockNoticeDelayMs = 60 * minute;
/** The final warning goes out this long before deletion, and no purge comes sooner after it. */
export const finalWarningLeadMs = 2 * 24 * 60 * minute;

const deletionColumns = {
  ...billingFactColumns,
  notifiedLockAt: organizationBilling.notifiedLockAt,
  finalWarningSentAt: organizationBilling.finalWarningSentAt,
  deletionLeaseUntil: organizationBilling.deletionLeaseUntil,
};
export type DeletionRow = Pick<
  typeof organizationBilling.$inferSelect,
  keyof typeof deletionColumns
>;

export interface DeletionStep {
  kind: "lock_notice" | "final_warning" | "purge";
  /** When the step is due. A later time is only when to look again; the step is derived then. */
  at: Date;
  /** The access at the time the step was derived. */
  access: BillingAccess;
}

const plus = (date: Date, ms: number) => new Date(date.getTime() + ms);
const later = (a: Date, b: Date) => (a > b ? a : b);

/**
 * The next step of an organization's deletion schedule at `now`, or null when time alone brings
 * none. A complimentary organization has no schedule, even after its period ends: an operator
 * decides about it. In a lock period, the "locked" mail goes out first and the final warning 2 days
 * before the deletion date; when the final warning is already due, it goes out alone. The purge
 * comes at the deletion date, and never sooner than 2 days after the final warning. A lock with
 * another start (`lockedAt`) than the notified one is a new period. A lease delays the step.
 */
export function deletionStep(row: DeletionRow, now: Date): DeletionStep | null {
  if (row.complimentary) return null;
  const access = billingAccess(row, now);
  let step: Omit<DeletionStep, "access"> | null = null;
  if (access.state === "trial" && row.trialEndsAt)
    step = { kind: "lock_notice", at: plus(row.trialEndsAt, lockNoticeDelayMs) };
  else if (access.lockedAt && access.deletionDueAt) {
    const { lockedAt, deletionDueAt } = access;
    const finalAt = plus(deletionDueAt, -finalWarningLeadMs);
    const noticeAt = plus(lockedAt, lockNoticeDelayMs);
    if (row.notifiedLockAt?.getTime() !== lockedAt.getTime())
      step =
        now >= finalAt
          ? { kind: "final_warning", at: later(noticeAt, finalAt) }
          : { kind: "lock_notice", at: noticeAt };
    else if (!row.finalWarningSentAt) step = { kind: "final_warning", at: finalAt };
    else
      step = {
        kind: "purge",
        at: later(deletionDueAt, plus(row.finalWarningSentAt, finalWarningLeadMs)),
      };
  }
  if (!step) return null;
  const lease = row.deletionLeaseUntil;
  return { ...step, at: lease ? later(step.at, lease) : step.at, access };
}

export interface ScheduledPurge {
  leaseUntil: Date;
  lockedAt: Date;
  now: () => number;
}

export class PurgeStopped extends Error {
  constructor(readonly result: "busy" | "not_due") {
    super(result);
  }
}

/** A scheduled deletion must still belong to the same worker and the same unpaid period. */
export function checkScheduledPurge(row: DeletionRow | null, scheduled: ScheduledPurge) {
  if (row?.deletionLeaseUntil?.getTime() !== scheduled.leaseUntil.getTime())
    throw new PurgeStopped("busy");
  requirePurgeDue(row, scheduled);
}

/** Consume the lease just before the organization delete, in the same transaction. */
export async function consumePurgeLease(
  db: DatabaseExecutor,
  organizationId: string,
  scheduled: ScheduledPurge,
) {
  const [current] = await db
    .update(organizationBilling)
    .set({ deletionLeaseUntil: null })
    .where(
      and(
        eq(organizationBilling.organizationId, organizationId),
        eq(organizationBilling.deletionLeaseUntil, scheduled.leaseUntil),
      ),
    )
    .returning(deletionColumns);
  if (!current) throw new PurgeStopped("busy");
  requirePurgeDue(current, scheduled);
}

function requirePurgeDue(row: DeletionRow, scheduled: ScheduledPurge) {
  const now = new Date(scheduled.now());
  if (now >= scheduled.leaseUntil) throw new PurgeStopped("busy");
  const step = deletionStep({ ...row, deletionLeaseUntil: null }, now);
  if (step?.kind !== "purge" || step.at > now || step.access.state !== "deletion_due")
    throw new PurgeStopped("not_due");
  if (step.access.lockedAt?.getTime() !== scheduled.lockedAt.getTime())
    throw new PurgeStopped("not_due");
}

// Rank only non-complimentary, closed subscriptions and trials. Match deletionStep's
// millisecond precision and elapsed hours even across daylight saving changes.
function deletionDeadline(now: Date) {
  const b = organizationBilling;
  const time = sql`${now.toISOString()}::timestamptz`;
  const trial = sql`date_trunc('milliseconds', ${b.trialEndsAt})`;
  const lock = sql`date_trunc('milliseconds', greatest(${b.trialEndsAt}, ${b.subscriptionEndedAt}))`;
  const delay = sql`${lockNoticeDelayMs} * interval '1 millisecond'`;
  const lead = sql`${finalWarningLeadMs} * interval '1 millisecond'`;
  const due = sql`${lock} + (case when ${b.everPaid} then ${billingLockDays.paid}::int
    else ${billingLockDays.neverPaid}::int end) * interval '24 hours'`;
  return sql`greatest(date_trunc('milliseconds', ${b.deletionLeaseUntil}), case
    when ${trial} > ${time} then ${trial} + ${delay}
    when date_trunc('milliseconds', ${b.notifiedLockAt}) is distinct from ${lock}
      and ${time} < ${due} - ${lead} then ${lock} + ${delay}
    when date_trunc('milliseconds', ${b.notifiedLockAt}) is distinct from ${lock}
      or ${b.finalWarningSentAt} is null then ${due} - ${lead}
    else greatest(${due}, date_trunc('milliseconds', ${b.finalWarningSentAt}) + ${lead})
  end)`;
}

/** Select the earliest steps, including trials ending by `now + horizonMs`. */
export async function deletionSchedule(
  db: DatabaseExecutor,
  now: Date,
  horizonMs: number,
  limit: number,
) {
  const rows = await db
    .select(deletionColumns)
    .from(organizationBilling)
    .where(
      and(
        eq(organizationBilling.complimentary, false),
        or(
          isNull(organizationBilling.subscriptionStatus),
          notInArray(organizationBilling.subscriptionStatus, openSubscriptionStatuses),
        ),
        lte(organizationBilling.trialEndsAt, plus(now, horizonMs)),
      ),
    )
    .orderBy(deletionDeadline(now), organizationBilling.organizationId)
    .limit(limit);
  return rows.flatMap((row) => {
    const step = deletionStep(row, now);
    return step ? [{ organizationId: row.organizationId, step }] : [];
  });
}

/**
 * Takes the organization's deletion lease until `leaseUntil` when no instance holds it at `now`,
 * and returns the row as it is now. A guarded write: of concurrent callers, one gets the row.
 * Returns null when another instance holds the lease or the row is gone.
 */
export async function claimDeletion(
  db: DatabaseExecutor,
  organizationId: string,
  now: Date,
  leaseUntil: Date,
): Promise<DeletionRow | null> {
  const [row] = await db
    .update(organizationBilling)
    .set({ deletionLeaseUntil: leaseUntil })
    .where(
      and(
        eq(organizationBilling.organizationId, organizationId),
        or(
          isNull(organizationBilling.deletionLeaseUntil),
          lte(organizationBilling.deletionLeaseUntil, now),
        ),
      ),
    )
    .returning(deletionColumns);
  return row ?? null;
}

/**
 * Records the mails sent for the lock that started at `notifiedLockAt`, and ends the lease. A
 * "locked" mail alone clears the final warning of an earlier lock. Does nothing, and returns
 * false, when the lease `leaseUntil` is no longer held.
 */
export async function recordDeletionNotice(
  db: DatabaseExecutor,
  organizationId: string,
  leaseUntil: Date,
  notice: { notifiedLockAt: Date; finalWarningSentAt: Date | null },
) {
  const rows = await db
    .update(organizationBilling)
    .set({ ...notice, deletionLeaseUntil: null })
    .where(
      and(
        eq(organizationBilling.organizationId, organizationId),
        eq(organizationBilling.deletionLeaseUntil, leaseUntil),
      ),
    )
    .returning({ organizationId: organizationBilling.organizationId });
  return rows.length > 0;
}

/** Ends the lease `leaseUntil`, or keeps it until `retryAt` so that no instance retries sooner. */
export async function releaseDeletion(
  db: DatabaseExecutor,
  organizationId: string,
  leaseUntil: Date,
  retryAt: Date | null,
) {
  await db
    .update(organizationBilling)
    .set({ deletionLeaseUntil: retryAt })
    .where(
      and(
        eq(organizationBilling.organizationId, organizationId),
        eq(organizationBilling.deletionLeaseUntil, leaseUntil),
      ),
    );
}

/** The organization's name and its owners' email addresses, or null when it is gone. */
export async function organizationOwners(db: DatabaseExecutor, organizationId: string) {
  const rows = await organizationOwnerRows(db, organizationId);
  const [first] = rows;
  if (!first) return null;
  return {
    name: first.name,
    emails: rows.flatMap((row) => (row.email ? [row.email] : [])),
  };
}
