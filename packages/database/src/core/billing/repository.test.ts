import { realtimeKeys } from "@substrate/contracts/realtime";

import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { markComplimentary, unmarkComplimentary } from "../../trusted";
import { member, organization } from "../organizations/schema";
import {
  billingView,
  ensureOrganizationBilling,
  organizationsDueForDeletion,
  readOrganizationBilling,
} from "./repository";
import { organizationBilling } from "./schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const day = 24 * 60 * 60_000;
const now = new Date("2026-12-07T12:00:00.000Z");
const at = (days: number) => new Date(now.getTime() + days * day);
const organizationHint = (organizationId: string) => ({
  audience: realtimeKeys.organization(organizationId),
  domain: "organization" as const,
});

test("a new organization's trial ends 14 days after its creation, and a second call keeps it", async () => {
  await f.db
    .update(organization)
    .set({ createdAt: at(-3) })
    .where(eq(organization.id, f.orgA));
  await ensureOrganizationBilling(f.db, f.orgA);
  expect(await readOrganizationBilling(f.db, f.orgA)).toMatchObject({
    trialEndsAt: at(11),
    complimentary: false,
  });
  await f.db
    .update(organizationBilling)
    .set({ trialEndsAt: at(1) })
    .where(eq(organizationBilling.organizationId, f.orgA));
  await ensureOrganizationBilling(f.db, f.orgA);
  expect((await readOrganizationBilling(f.db, f.orgA))?.trialEndsAt).toEqual(at(1));
  expect(await readOrganizationBilling(f.db, f.orgB)).toBeNull();
});

test("the billing view creates a missing row and shows seats and the caller's ownership", async () => {
  await f.db
    .update(organization)
    .set({ createdAt: at(-20) })
    .where(eq(organization.id, f.orgA));
  const owner = await billingView(f.db, { organizationId: f.orgA, userId: "alice" }, now);
  expect(owner).toEqual({
    state: "locked",
    billingSetUp: false,
    trialEndsAt: at(-6).toISOString(),
    complimentaryUntil: null,
    lockedAt: at(-6).toISOString(),
    deletionDueAt: at(1).toISOString(),
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    seats: 2,
    owner: true,
    serverNow: now.toISOString(),
  });
  const member = await billingView(f.db, { organizationId: f.orgA, userId: "bob" }, now);
  expect(member.owner).toBe(false);
  expect((await billingView(f.db, { organizationId: f.orgB, userId: "outsider" }, now)).seats).toBe(
    1,
  );
});

test("the billing view reports setup during a trial with a Stripe subscription", async () => {
  await f.db.insert(organizationBilling).values({
    organizationId: f.orgA,
    trialEndsAt: at(1),
    subscriptionStatus: "trialing",
    stripeCustomerId: "cus_1",
    stripeSubscriptionId: "sub_1",
  });
  const view = await billingView(f.db, { organizationId: f.orgA, userId: "alice" }, now);
  expect(view).toMatchObject({ state: "trial", billingSetUp: true });
});

test("marking an organization complimentary hints its members once, and again only on a change", async () => {
  await ensureOrganizationBilling(f.db, f.orgA);
  const marked = await markComplimentary(f.db, f.orgA, { until: at(30), note: "Design partner" });
  expect(marked.result).toMatchObject({
    complimentary: true,
    complimentaryUntil: at(30),
    complimentaryNote: "Design partner",
  });
  expect(marked.hints).toEqual([organizationHint(f.orgA)]);
  const same = await markComplimentary(f.db, f.orgA, { until: at(30), note: "Design partner" });
  expect(same.hints).toEqual([]);
  expect(same.result?.complimentaryUntil).toEqual(at(30));
  const forever = await markComplimentary(f.db, f.orgA, { until: null, note: "Design partner" });
  expect(forever.hints).toEqual([organizationHint(f.orgA)]);
  expect(forever.result?.complimentaryUntil).toBeNull();
});

test("billing ownership recognizes a stored owner among multiple roles without promoting admins", async () => {
  for (const [role, owner] of [
    ["admin, owner", true],
    ["admin,member", false],
    ["not-owner,admin", false],
  ] as const) {
    await f.db.update(member).set({ role }).where(eq(member.userId, "alice"));
    const view = await billingView(f.db, { organizationId: f.orgA, userId: "alice" }, now);
    expect(view.owner).toBe(owner);
  }
});

test("marking an organization without a row creates a complimentary row", async () => {
  const marked = await markComplimentary(f.db, f.orgB, { until: null, note: null });
  expect(marked.result).toMatchObject({ complimentary: true, trialEndsAt: null });
});

test("unmarking starts a fresh 14-day trial, and does nothing to an organization that is not complimentary", async () => {
  await markComplimentary(f.db, f.orgA, { until: at(5), note: "Friends" });
  const unmarked = await unmarkComplimentary(f.db, f.orgA, now);
  expect(unmarked.result).toMatchObject({
    complimentary: false,
    complimentaryUntil: null,
    complimentaryNote: null,
    trialEndsAt: at(14),
  });
  expect(unmarked.hints).toEqual([organizationHint(f.orgA)]);
  const again = await unmarkComplimentary(f.db, f.orgA, at(10));
  expect(again.hints).toEqual([]);
  expect(again.result?.trialEndsAt).toEqual(at(14));
});

test("a complimentary note longer than 500 characters is refused", async () => {
  expect(
    await rejection(markComplimentary(f.db, f.orgA, { until: null, note: "x".repeat(501) })),
  ).toMatchObject({ cause: { code: "23514" } });
  expect(await readOrganizationBilling(f.db, f.orgA)).toBeNull();
});

test("a row that is neither complimentary nor in a trial is refused", async () => {
  expect(
    await rejection(f.db.insert(organizationBilling).values({ organizationId: f.orgA })),
  ).toMatchObject({ cause: { code: "23514" } });
});

test("only organizations past their lock period are due for deletion, oldest first", async () => {
  const organizations = [
    "trial",
    "fresh-lock",
    "old-lock",
    "paid-lock",
    "paying",
    "free",
    "lapsed",
  ];
  await f.db.insert(organization).values(organizations.map((id) => ({ id, name: id, slug: id })));
  await f.db.insert(organizationBilling).values([
    { organizationId: "trial", trialEndsAt: at(1) },
    { organizationId: "fresh-lock", trialEndsAt: at(-6) },
    { organizationId: "old-lock", trialEndsAt: at(-9) },
    // Paid organizations wait 30 days.
    {
      organizationId: "paid-lock",
      trialEndsAt: at(-90),
      subscriptionStatus: "canceled",
      subscriptionEndedAt: at(-20),
      stripeCustomerId: "cus_1",
      everPaid: true,
    },
    {
      organizationId: "paying",
      trialEndsAt: at(-90),
      subscriptionStatus: "past_due",
      stripeCustomerId: "cus_2",
      everPaid: true,
    },
    { organizationId: "free", complimentary: true },
    { organizationId: "lapsed", complimentary: true, complimentaryUntil: at(-7) },
  ]);
  expect(await organizationsDueForDeletion(f.db, now)).toEqual([
    { organizationId: "old-lock", deletionDueAt: at(-2) },
    { organizationId: "lapsed", deletionDueAt: now },
  ]);
  expect(await organizationsDueForDeletion(f.db, at(10))).toEqual([
    { organizationId: "old-lock", deletionDueAt: at(-2) },
    { organizationId: "lapsed", deletionDueAt: now },
    { organizationId: "fresh-lock", deletionDueAt: at(1) },
    { organizationId: "trial", deletionDueAt: at(8) },
    { organizationId: "paid-lock", deletionDueAt: at(10) },
  ]);
});

test("deleting an organization removes its billing row", async () => {
  await f.db.insert(organization).values({ id: "gone", name: "Gone", slug: "gone" });
  await ensureOrganizationBilling(f.db, "gone");
  await f.db.delete(organization).where(eq(organization.id, "gone"));
  expect(await f.db.select().from(organizationBilling)).toEqual([]);
});
