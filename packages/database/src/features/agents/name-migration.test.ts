import { withMigrationUpgrade } from "../../testing/database/migration-upgrade";
import { rejection } from "../../testing/rejection";
import { expect, test } from "bun:test";

test("the name migration suffixes only live duplicates and skips existing numeric names", async () => {
  await withMigrationUpgrade(async (sql, upgrade) => {
    const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
    const long = "x".repeat(200);
    const names = [
      "Jarvis",
      "\tjarvis\u00a0",
      "JARVIS",
      "Jarvis 2",
      "Jarvis",
      "Jarvis",
      long,
      long,
      `${"x".repeat(198)} 2`,
    ];
    const load = () => sql<
      {
        id: string;
        name: string;
        user_id: string;
        organization_id: string;
        instructions: string;
        enabled: boolean;
        deleted_at: Date | null;
      }[]
    >`SELECT id, name, user_id, organization_id, instructions, enabled, deleted_at
      FROM user_agents ORDER BY id`;
    let before: Awaited<ReturnType<typeof load>> | undefined;
    await upgrade({
      after: "0055_wooden_cerebro",
      run: async () => {
        await sql`INSERT INTO organization (id, name, slug)
          VALUES ('a', 'A', 'a'), ('b', 'B', 'b')`;
        await sql`INSERT INTO "user" (id, name, email)
          VALUES ('alice', 'Alice', 'alice@example.com'), ('bob', 'Bob', 'bob@example.com')`;
        for (const [index, name] of names.entries()) {
          await sql`INSERT INTO user_agents
            (id, organization_id, user_id, name, instructions, harness, avatar_code, enabled, deleted_at)
            VALUES (${id(index + 1)}, ${index === 5 ? "b" : "a"},
              ${index % 2 ? "bob" : "alice"}, ${name}, 'Keep instructions', 'opencode',
              '100000', false, ${index === 4 ? "2026-12-01T00:00:00Z" : null})`;
        }
        before = await load();
      },
    });
    const after = [...(await load())];
    const expected = [
      "Jarvis",
      "jarvis 3",
      "JARVIS 4",
      "Jarvis 2",
      "Jarvis",
      "Jarvis",
      long,
      `${"x".repeat(198)} 3`,
      `${"x".repeat(198)} 2`,
    ];
    expect(after).toEqual(before!.map((row, index) => ({ ...row, name: expected[index]! })));
    expect(
      await rejection(sql`UPDATE user_agents SET name = ' jarvis ' WHERE id = ${id(2)}`),
    ).toMatchObject({
      code: "23505",
      constraint_name: "user_agents_workspace_name_unique",
    });
  });
});
