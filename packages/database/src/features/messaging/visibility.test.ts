import { setupDatabase } from "../../testing/database/database";
import { visibleConversations } from "./access";
import { messagingConversations } from "./schema";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("listing visible conversations computes the viewer's memberships once", async () => {
  const query = f.db
    .select({ id: messagingConversations.id })
    .from(messagingConversations)
    .where(visibleConversations(f.db, { userId: "alice", organizationId: f.orgA }))
    .toSQL();
  const plan = await f.db.$client.unsafe<{ "QUERY PLAN": string }[]>(
    `explain ${query.sql}`,
    // SAFETY: toSQL() returns the values drizzle itself binds for this statement.
    query.params as never[],
  );
  const filter = plan.map((row) => row["QUERY PLAN"]).find((line) => line.includes("Filter:"));
  expect(filter).toMatch(/ANY \(id = \(hashed SubPlan \d+\)/);
});

test("conversation visibility checks apps once per record-access branch, in the same text for every viewer", () => {
  const statement = (userId: string, organizationId: string) =>
    f.db
      .select({ id: messagingConversations.id })
      .from(messagingConversations)
      .where(visibleConversations(f.db, { userId, organizationId }))
      .toSQL();
  const query = statement("alice", f.orgA);
  expect(query.sql.match(/organization_apps/g)).toHaveLength(2);
  // Two of these bind public channels shared with the viewer's connected organization.
  expect(query.params.length).toBeLessThanOrEqual(27);
  expect(statement("outsider", f.orgB).sql).toBe(query.sql);
});
