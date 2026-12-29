import { organizationSettingsAccess } from "@substrate/contracts/auth/roles";
import {
  billingAccess,
  billingTrialDays,
  isBillingSetUp,
  openSubscriptionStatuses,
  trialEnd,
  type BillingView,
} from "@substrate/contracts/billing";
import { realtimeKeys } from "@substrate/contracts/realtime";
import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import { user } from "../authentication/schema";
import { effectsFor } from "../effects";
import type { DatabaseExecutor } from "../executor";
import { member, organization } from "../organizations/schema";
import { toIsoOrNull } from "../values";
import { billingFactColumns, billingFacts } from "./access";
import { organizationBilling } from "./schema";
import { and, asc, eq, isNull, lte, notInArray, or, sql } from "drizzle-orm";

/**
 * Tells every member's clients and every server instance that the organization's access may have
 * changed. Server instances forget its cached workspaces, so the gate reads the new facts at once.
 */
export function billingChanged(db: DatabaseExecutor, organizationId: string) {
  effectsFor(db).hint({
    audience: realtimeKeys.organization(organizationId),
    domain: "organization",
  });
}

/**
 * Creates the organization's billing row with a trial that ends 14 days after the organization was
 * created. Does nothing when the row exists, so a retry or a late caller never extends a trial.
 */
export async function ensureOrganizationBilling(db: DatabaseExecutor, organizationId: string) {
  await db
    .insert(organizationBilling)
    .values({
      organizationId,
      trialEndsAt: sql`(SELECT ${organization.createdAt} + make_interval(days => ${billingTrialDays}) FROM ${organization} WHERE ${organization.id} = ${organizationId})`,
    })
    .onConflictDoNothing();
}

/** Operator lookup: the organization with this ID or slug. */
export async function findOrganization(db: DatabaseExecutor, idOrSlug: string) {
  const found = await db
    .select({ id: organization.id, name: organization.name, slug: organization.slug })
    .from(organization)
    .where(or(eq(organization.id, idOrSlug), eq(organization.slug, idOrSlug)));
  // An ID wins over another organization's slug.
  return found.find((row) => row.id === idOrSlug) ?? found.at(0) ?? null;
}

export async function readOrganizationBilling(db: DatabaseExecutor, organizationId: string) {
  const [row] = await db
    .select()
    .from(organizationBilling)
    .where(eq(organizationBilling.organizationId, organizationId));
  return row ?? null;
}

export type PaymentPurpose = "open" | "refresh";

async function scopedBilling(
  db: DatabaseExecutor,
  scope: WorkspaceIdentity,
  purpose: "view" | PaymentPurpose,
) {
  const read = () =>
    db
      .select({
        billing: organizationBilling,
        ...(purpose === "view" && {
          seats:
            sql<number>`(SELECT count(*) FROM ${member} WHERE ${member.organizationId} = ${scope.organizationId})`.mapWith(
              Number,
            ),
        }),
        role: sql<
          string | null
        >`(SELECT ${member.role} FROM ${member} WHERE ${member.organizationId} = ${scope.organizationId} AND ${member.userId} = ${scope.userId})`,
      })
      .from(organizationBilling)
      .where(eq(organizationBilling.organizationId, scope.organizationId));
  let [row] = await read();
  if (!row && purpose !== "refresh") {
    await ensureOrganizationBilling(db, scope.organizationId);
    [row] = await read();
  }
  if (!row) return null;
  return { ...row, owner: organizationSettingsAccess(row.role ?? undefined).isOwner };
}

export async function paymentBilling(
  db: DatabaseExecutor,
  scope: WorkspaceIdentity,
  purpose: PaymentPurpose,
) {
  const row = await scopedBilling(db, scope, purpose);
  if (!row) return null;
  return row.owner ? row.billing : ("forbidden" as const);
}

/**
 * The workspace's billing as any member sees it. Creates a missing row first, as a trial from the
 * organization's creation.
 */
export async function billingView(
  db: DatabaseExecutor,
  scope: WorkspaceIdentity,
  now = new Date(),
): Promise<BillingView> {
  const row = await scopedBilling(db, scope, "view");
  if (!row) throw new Error("The organization has no billing row.");
  const { billing, seats, owner } = row;
  const access = billingAccess(billing, now);
  return {
    state: access.state,
    billingSetUp: isBillingSetUp(billing.subscriptionStatus),
    trialEndsAt: toIsoOrNull(access.trialEndsAt),
    complimentaryUntil: toIsoOrNull(access.complimentaryUntil),
    lockedAt: toIsoOrNull(access.lockedAt),
    deletionDueAt: toIsoOrNull(access.deletionDueAt),
    currentPeriodEnd: toIsoOrNull(billing.currentPeriodEnd),
    cancelAtPeriodEnd: billing.cancelAtPeriodEnd,
    seats: seats!,
    owner,
    serverNow: now.toISOString(),
  };
}

export function organizationOwnerRows(db: DatabaseExecutor, organizationId: string) {
  return db
    .select({ name: organization.name, email: user.email })
    .from(organization)
    .leftJoin(
      member,
      and(
        eq(member.organizationId, organization.id),
        sql`${member.role} ~ '(^|,)[[:space:]]*owner[[:space:]]*(,|$)'`,
      ),
    )
    .leftJoin(user, eq(user.id, member.userId))
    .where(eq(organization.id, organizationId))
    .orderBy(asc(member.createdAt));
}

/** Operator action: the organization is complimentary until `until`, or without end. */
export async function markComplimentary(
  db: DatabaseExecutor,
  organizationId: string,
  input: { until: Date | null; note: string | null },
) {
  const values = {
    complimentary: true,
    complimentaryUntil: input.until,
    complimentaryNote: input.note,
    updatedAt: new Date(),
  };
  const [row] = await db
    .insert(organizationBilling)
    .values({ organizationId, ...values })
    .onConflictDoUpdate({
      target: organizationBilling.organizationId,
      set: values,
      setWhere: sql`(${organizationBilling.complimentary}, ${organizationBilling.complimentaryUntil}, ${organizationBilling.complimentaryNote}) IS DISTINCT FROM (true, ${input.until?.toISOString() ?? null}::timestamptz, ${input.note}::text)`,
    })
    .returning();
  if (row) billingChanged(db, organizationId);
  return row ?? (await readOrganizationBilling(db, organizationId));
}

/**
 * Operator action: the organization stops being complimentary and starts a fresh 14-day trial
 * from `now`. A complimentary organization has had no trial worth keeping. An ended subscription's
 * status is detached; its ID stays as the explicit boundary that prevents sync resurrecting it.
 */
export async function unmarkComplimentary(
  db: DatabaseExecutor,
  organizationId: string,
  now = new Date(),
) {
  const [row] = await db
    .update(organizationBilling)
    .set({
      complimentary: false,
      complimentaryUntil: null,
      complimentaryNote: null,
      trialEndsAt: trialEnd(now),
      subscriptionStatus: sql`CASE WHEN ${organizationBilling.subscriptionStatus} IN ('canceled', 'incomplete_expired') THEN NULL ELSE ${organizationBilling.subscriptionStatus} END`,
      updatedAt: now,
    })
    .where(
      and(
        eq(organizationBilling.organizationId, organizationId),
        eq(organizationBilling.complimentary, true),
      ),
    )
    .returning();
  if (row) billingChanged(db, organizationId);
  return row ?? (await readOrganizationBilling(db, organizationId));
}

/**
 * Organizations whose deletion is due at `now`, oldest first. The query keeps only rows that no
 * open grant covers; `billingAccess` decides the rest, so the rule lives in one place.
 */
export async function organizationsDueForDeletion(
  db: DatabaseExecutor,
  now = new Date(),
  limit = 100,
) {
  const rows = await db
    .select(billingFactColumns)
    .from(organizationBilling)
    .where(
      and(
        or(
          eq(organizationBilling.complimentary, false),
          lte(organizationBilling.complimentaryUntil, now),
        ),
        or(
          isNull(organizationBilling.subscriptionStatus),
          notInArray(organizationBilling.subscriptionStatus, openSubscriptionStatuses),
        ),
        or(isNull(organizationBilling.trialEndsAt), lte(organizationBilling.trialEndsAt, now)),
      ),
    );
  return rows
    .flatMap((row) => {
      const facts = billingFacts(row);
      const access = facts && billingAccess(facts, now);
      return access?.state === "deletion_due"
        ? [{ organizationId: row.organizationId, deletionDueAt: access.deletionDueAt! }]
        : [];
    })
    .toSorted((a, b) => a.deletionDueAt.getTime() - b.deletionDueAt.getTime())
    .slice(0, limit);
}
