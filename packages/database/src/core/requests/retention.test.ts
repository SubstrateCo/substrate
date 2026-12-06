import { idempotentRequests } from "../../schema";
import { setupDatabase } from "../../testing/database/database";
import { deleteOldRequests } from "./retention";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60_000);

test("ledger rows older than the cutoff are deleted in batches, except the ones to keep", async () => {
  const row = (operation: string, days: number) => ({
    organizationId: f.orgA,
    actorEntityId: f.alice,
    operation,
    requestId: crypto.randomUUID(),
    fingerprint: "input",
    createdAt: daysAgo(days),
  });
  await f.db
    .insert(idempotentRequests)
    .values([row("old", 31), row("old", 32), row("old", 40), row("young", 29), row("kept", 31)]);
  const keep = eq(idempotentRequests.operation, "kept");
  const batches = [];
  for (let run = 0; run < 3; run++)
    batches.push(await deleteOldRequests(f.db, daysAgo(30), keep, 2));
  expect(batches).toEqual([2, 1, 0]);
  const left = await f.db
    .select({ operation: idempotentRequests.operation })
    .from(idempotentRequests);
  expect(left.map(({ operation }) => operation).toSorted()).toEqual(["kept", "young"]);
});
