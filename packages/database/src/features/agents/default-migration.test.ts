import { withMigrationUpgrade } from "../../testing/database/migration-upgrade";
import { expect, test } from "bun:test";

test("the default migration selects each user's first live agent across workspaces", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
    await upgrade({
      after: "0074_pretty_smiling_tiger",
      run: async () => {
        await sql`INSERT INTO organization (id, name, slug)
          VALUES ('a', 'A', 'a'), ('b', 'B', 'b')`;
        await sql`INSERT INTO "user" (id, name, email)
          VALUES ('alice', 'Alice', 'alice@example.com'), ('bob', 'Bob', 'bob@example.com'),
            ('carol', 'Carol', 'carol@example.com')`;
        for (const [n, owner, organization, deleted] of [
          [1, "alice", "a", true],
          [2, "alice", "b", false],
          [3, "alice", "a", false],
          [4, "bob", "a", false],
          [5, "carol", "a", true],
        ] as const) {
          await sql`INSERT INTO user_agents
            (id, organization_id, user_id, name, instructions, harness, avatar_code, deleted_at)
            VALUES (${id(n)}, ${organization}, ${owner}, ${`Agent ${n}`}, 'Help', 'opencode',
              '100000', ${deleted ? "2026-12-01T00:00:00Z" : null})`;
        }
      },
    });
    const rows = await sql`SELECT id, is_default FROM user_agents ORDER BY id`;
    expect([...rows]).toEqual(
      [false, true, false, true, false].map((is_default, index) => ({
        id: id(index + 1),
        is_default,
      })),
    );
  });
});
