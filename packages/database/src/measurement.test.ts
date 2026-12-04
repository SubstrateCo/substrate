import { measureDatabaseWork } from "./measurement";
import { testDatabase } from "./testing/database/connection";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

test("counts executed statements, not constructed queries, including transaction control", async () => {
  const measurement = await measureDatabaseWork(async () => {
    const unused = testDatabase.select({ value: sql`1` }).from(sql`(select 1) as unused`);
    unused.toSQL();
    await testDatabase.execute(sql`select 1`);
    await testDatabase.transaction(async (tx) => {
      await tx.execute(sql`select 2`);
    });
    return "done";
  });
  expect(measurement.result).toBe("done");
  expect(measurement.statements).toBe(4);
  expect(measurement.durationMs).toBeGreaterThan(0);
});

test("keeps concurrent measurements separate from unscoped work", async () => {
  const [first, second] = await Promise.all([
    measureDatabaseWork(async () => {
      await testDatabase.execute(sql`select pg_sleep(0.03)`);
      await testDatabase.execute(sql`select 1`);
    }),
    measureDatabaseWork(async () => {
      await testDatabase.execute(sql`select 2`);
    }),
    testDatabase.execute(sql`select 3`),
  ]);
  expect(first.statements).toBe(2);
  expect(second.statements).toBe(1);
  expect(first.durationMs).toBeGreaterThanOrEqual(25);
});

test("counts failed queries and rollback without exposing SQL or parameters", async () => {
  const measurement = await measureDatabaseWork(async () => {
    const error = await testDatabase
      .transaction(async (tx) => {
        await tx.execute(sql`select 1 / 0`);
      })
      .catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(Error);
  });
  expect(measurement.statements).toBe(3);
  expect(Object.keys(measurement).sort()).toEqual(["durationMs", "result", "statements"]);
});
