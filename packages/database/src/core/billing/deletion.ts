import {
  billingAccess,
  type BillingAccess,
  type SubscriptionStatus,
} from "@substrate/contracts/billing";

import { user } from "../authentication/schema";
import type { DatabaseExecutor } from "../executor";
import { member, organization } from "../organizations/schema";
import { billingFactColumns } from "./access";
import { organizationBilling } from "./schema";
import { and, asc, eq, isNull, lte, notInArray, or } from "drizzle-orm";

const minute = 60_000;
/**
 * The "locked" mail waits this long after the lock starts. When a trial ends, Stripe reports the
 * payment of an owner who added a card a moment later; they must not get a "locked" mail.
 */
export const lockNoticeDelayMs = 60 * minute;
/** The final warning goes out this long before deletion, and no purge comes sooner after it. */
export const finalWarningLeadMs = 2 * 24 * 60 * minute;

/** Statuses that keep a workspace open (`billingAccess`). Such a row has no deletion schedule. */
const openStatuses: SubscriptionStatus[] = ["active", "past_due"];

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

/**
 * Read-only probe: the organizations that have a deletion step by `now + horizonMs`, earliest
 * first. Only rows that no grant keeps open can have one: locked rows, and trials that end within
 * the horizon. One statement, outside a transaction.
 */
export async function deletionSchedule(db: DatabaseExecutor, now: Date, horizonMs: number) {
  const rows = await db
    .select(deletionColumns)
    .from(organizationBilling)
    .where(
      and(
        eq(organizationBilling.complimentary, false),
        or(
          isNull(organizationBilling.subscriptionStatus),
          notInArray(organizationBilling.subscriptionStatus, openStatuses),
        ),
        lte(organizationBilling.trialEndsAt, plus(now, horizonMs)),
      ),
    );
  return rows
    .flatMap((row) => {
      const step = deletionStep(row, now);
      return step ? [{ organizationId: row.organizationId, step }] : [];
    })
    .toSorted((a, b) => a.step.at.getTime() - b.step.at.getTime());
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
  const rows = await db
    .select({ name: organization.name, email: user.email })
    .from(organization)
    .leftJoin(member, and(eq(member.organizationId, organization.id), eq(member.role, "owner")))
    .leftJoin(user, eq(user.id, member.userId))
    .where(eq(organization.id, organizationId))
    .orderBy(asc(member.createdAt));
  const [first] = rows;
  if (!first) return null;
  return {
    name: first.name,
    emails: rows.flatMap((row) => (row.email ? [row.email] : [])),
  };
}
