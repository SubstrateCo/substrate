import { withMigrationUpgrade } from "../../testing/database/migration-upgrade";
import { expect, test } from "bun:test";

test("execution defaults reset customized and unlimited limits without changing proposal budgets", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const agentId = crypto.randomUUID();
    await upgrade({
      after: "0126_table_catalog_delete",
      run: async () => {
        await sql`INSERT INTO organization (id, name, slug) VALUES ('a', 'A', 'a')`;
        await sql`INSERT INTO "user" (id, name, email)
          VALUES ('alice', 'Alice', 'alice@example.com')`;
        await sql`INSERT INTO user_agents
          (id, organization_id, user_id, name, instructions, harness, avatar_code,
            max_concurrent_turns, execution_limits)
          VALUES (${agentId}, 'a', 'alice', 'Worker', '', 'opencode', '100000', NULL,
            ${sql.json({
              starts: 7,
              tools: null,
              minutes: 12,
              proposals: 7,
              reviewedProposals: 19,
              extraBudget: 23,
            })})`;
      },
    });
    const [agent] = await sql`
      SELECT max_concurrent_turns, execution_limits FROM user_agents WHERE id = ${agentId}`;
    expect(agent).toEqual({
      max_concurrent_turns: 8,
      execution_limits: {
        starts: 48,
        tools: 512,
        minutes: 480,
        proposals: 7,
        reviewedProposals: 19,
        extraBudget: 23,
      },
    });
  });
});
