import { createEvalDatabase } from "./database.ts";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "starting and closing another evaluation does not delete a live evaluation database",
  async () => {
    const first = await createEvalDatabase();
    try {
      const name = await first.db.execute(sql`SELECT current_database() AS name`);
      const second = await createEvalDatabase();
      try {
        const other = await second.db.execute(sql`SELECT current_database() AS name`);
        expect(other[0]?.name).not.toBe(name[0]?.name);
        expect((await first.db.execute(sql`SELECT 1 AS alive`))[0]?.alive).toBe(1);
      } finally {
        await second.close();
      }
      expect((await first.db.execute(sql`SELECT 1 AS alive`))[0]?.alive).toBe(1);
    } finally {
      await first.close();
    }
  },
  30_000,
);
