import { ConflictError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { user } from "../authentication/schema";
import { realtimeOutbox } from "../outbox/schema";
import { changeOperatorBilling, readOperatorBillingAudit } from "./operator";
import { ensureOrganizationBilling, readOrganizationBilling } from "./repository";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const input = () => ({
  organizationId: f.orgA,
  operatorUserId: "operator",
  operatorEmail: "operator@example.com",
  action: "comp" as const,
  reason: "Approved sponsorship",
  until: null,
});

test("audit failure rolls back both the grant and its outbox", async () => {
  expect(await rejection(changeOperatorBilling(f.db, input()))).toMatchObject({
    cause: { code: "23503" },
  });
  expect(await readOrganizationBilling(f.db, f.orgA)).toBeNull();
  expect(await readOperatorBillingAudit(f.db, f.orgA)).toEqual([]);
  expect(await f.db.select().from(realtimeOutbox)).toEqual([]);
});

test("deleting the operator retains attribution and the grant history", async () => {
  await f.db
    .insert(user)
    .values({ id: "operator", name: "Operator", email: "operator@example.com" });
  await changeOperatorBilling(f.db, input());
  await f.db.delete(user).where(eq(user.id, "operator"));
  expect(await readOperatorBillingAudit(f.db, f.orgA)).toMatchObject([
    {
      operatorUserId: null,
      operatorEmail: "operator@example.com",
      reason: "Approved sponsorship",
      before: { complimentary: false },
      after: { complimentary: true },
    },
  ]);
  expect(await readOperatorBillingAudit(f.db, f.orgB)).toEqual([]);
});

test("concurrent grants cannot audit the same replaced state twice", async () => {
  await f.db
    .insert(user)
    .values({ id: "operator", name: "Operator", email: "operator@example.com" });
  await ensureOrganizationBilling(f.db, f.orgA);
  const outcomes = await Promise.allSettled([
    changeOperatorBilling(f.db, { ...input(), reason: "First grant" }),
    changeOperatorBilling(f.db, { ...input(), reason: "Second grant" }),
  ]);
  const succeeded = outcomes.filter((outcome) => outcome.status === "fulfilled");
  const history = await readOperatorBillingAudit(f.db, f.orgA);
  expect(succeeded.length).toBeGreaterThanOrEqual(1);
  expect(history).toHaveLength(succeeded.length);
  expect(history.filter((row) => row.before.complimentary === false)).toHaveLength(1);
  if (history.length === 2) {
    const successor = history.find((row) => row.before.complimentary);
    const predecessor = history.find((row) => !row.before.complimentary);
    expect(successor?.before).toEqual(predecessor?.after);
  }
  for (const outcome of outcomes)
    if (outcome.status === "rejected") expect(outcome.reason).toBeInstanceOf(ConflictError);
});
