import type { OperatorBillingAction } from "@substrate/contracts/operator";

import { ConflictError } from "../../errors";
import { commit } from "../effects";
import type { DatabaseExecutor } from "../executor";
import { operatorBillingAudit, type OperatorBillingFacts } from "./operator-audit.schema";
import {
  ensureOrganizationBilling,
  markComplimentary,
  readOrganizationBilling,
  unmarkComplimentary,
} from "./repository";
import { desc, eq } from "drizzle-orm";

export async function readOperatorBillingAudit(db: DatabaseExecutor, organizationId: string) {
  return db
    .select()
    .from(operatorBillingAudit)
    .where(eq(operatorBillingAudit.organizationId, organizationId))
    .orderBy(desc(operatorBillingAudit.createdAt), desc(operatorBillingAudit.id))
    .limit(50);
}

const facts = (
  row: NonNullable<Awaited<ReturnType<typeof readOrganizationBilling>>>,
): OperatorBillingFacts => ({
  complimentary: row.complimentary,
  complimentaryUntil: row.complimentaryUntil?.toISOString() ?? null,
  complimentaryNote: row.complimentaryNote,
  trialEndsAt: row.trialEndsAt?.toISOString() ?? null,
  subscriptionStatus: row.subscriptionStatus,
});

export async function changeOperatorBilling(
  db: DatabaseExecutor,
  input: {
    organizationId: string;
    operatorUserId: string;
    operatorEmail: string;
    action: OperatorBillingAction;
    reason: string;
    until: Date | null;
  },
) {
  // A concurrent billing write must either be reflected in "before" or abort this transaction.
  try {
    return await db.transaction(
      (tx) =>
        commit(tx, async (write) => {
          await ensureOrganizationBilling(write, input.organizationId);
          const before = await readOrganizationBilling(write, input.organizationId);
          if (!before) throw new Error("The organization has no billing row.");
          const after =
            input.action === "comp"
              ? await markComplimentary(write, input.organizationId, {
                  until: input.until,
                  note: input.reason,
                })
              : await unmarkComplimentary(write, input.organizationId);
          if (!after) throw new Error("The organization has no billing row.");
          await write.insert(operatorBillingAudit).values({
            organizationId: input.organizationId,
            operatorUserId: input.operatorUserId,
            operatorEmail: input.operatorEmail,
            action: input.action,
            reason: input.reason,
            before: facts(before),
            after: facts(after),
          });
          return after;
        }),
      { isolationLevel: "serializable" },
    );
  } catch (error) {
    const serializationFailure = (value: Error): boolean =>
      ("code" in value && value.code === "40001") ||
      (value.cause instanceof Error && serializationFailure(value.cause));
    if (error instanceof Error && serializationFailure(error))
      throw new ConflictError("Billing changed during this request. Refresh and try again.");
    throw error;
  }
}
