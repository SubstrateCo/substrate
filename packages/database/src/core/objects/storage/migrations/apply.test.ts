import { createDatabase } from "../../../../client";
import { createTestDatabases } from "../../../../testing/database/databases";
import { rejection } from "../../../../testing/rejection";
import { fieldColumnName, workspaceSchemaName } from "../names";
import { applyWorkspaceFields } from "./apply";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "drizzle-orm";

// Keep committed DDL for the two-connection test off the shared fixture pool.
let isolated: Awaited<ReturnType<typeof createTestDatabases>>;
let pool: ReturnType<typeof createDatabase>;

beforeAll(async () => {
  isolated = await createTestDatabases(1);
  pool = createDatabase({ connectionString: isolated.connections[0]!, maxConnections: 2 });
});

afterAll(async () => {
  try {
    await pool.close();
  } finally {
    await isolated.close();
  }
});

test("workspace DDL requires the caller's transaction", async () => {
  expect((await rejection(applyWorkspaceFields(pool.db, "org", "task", []))).message).toContain(
    "catalog transaction",
  );
});

test("a later DDL failure rolls back the caller's writes and permits the same columns on retry", async () => {
  const organizationId = crypto.randomUUID();
  const schema = sql.identifier(workspaceSchemaName({ organizationId }));
  const fields = [
    { id: crypto.randomUUID(), type: "checkbox", name: "Flag" },
    { id: crypto.randomUUID(), type: "date", name: "Due" },
  ] as const;
  const done = new Error("Discard the isolated workspace");
  const error = await rejection(
    pool.db.transaction(async (db) => {
      await db.execute(sql`CREATE SCHEMA ${schema}`);
      await db.execute(sql`CREATE TABLE ${schema}.tasks (id integer)`);
      await db.execute(sql`INSERT INTO ${schema}.tasks VALUES (1)`);
      await db.execute(sql`SET LOCAL lock_timeout = '3s'`);
      await db.execute(sql`SET LOCAL statement_timeout = '9s'`);
      const publish = (fail: boolean) =>
        db.transaction(async (tx) => {
          await tx.execute(sql`UPDATE ${schema}.tasks SET id = 2 WHERE id = 1`);
          await applyWorkspaceFields(tx, organizationId, "task", fields);
          if (fail) await applyWorkspaceFields(tx, organizationId, "task", [fields[1]]);
        });
      expect(await rejection(publish(true))).toMatchObject({ cause: { code: "42701" } });
      expect([...(await db.execute(sql`SELECT * FROM ${schema}.tasks`))]).toEqual([{ id: 1 }]);
      await publish(false);
      expect([...(await db.execute(sql`SELECT * FROM ${schema}.tasks`))]).toEqual([
        {
          id: 2,
          [fieldColumnName(fields[0].id)]: null,
          [fieldColumnName(fields[1].id)]: null,
        },
      ]);
      const [timeouts] = await db.execute(
        sql`SELECT current_setting('lock_timeout') AS lock, current_setting('statement_timeout') AS statement`,
      );
      expect(timeouts).toEqual({ lock: "3s", statement: "9s" });
      throw done;
    }),
  );
  expect(error).toBe(done);
});

test("contended DDL honors the tighter caller timeout and retries in only the requested workspace", async () => {
  const { db } = pool;
  const org = crypto.randomUUID();
  const other = crypto.randomUUID();
  const target = sql.identifier(workspaceSchemaName({ organizationId: org }));
  const neighbor = sql.identifier(workspaceSchemaName({ organizationId: other }));
  for (const schema of [target, neighbor]) {
    await db.execute(sql`CREATE SCHEMA ${schema}`);
    await db.execute(sql`CREATE TABLE ${schema}.projects (id integer)`);
    await db.execute(sql`INSERT INTO ${schema}.projects VALUES (1)`);
  }
  const field = { id: crypto.randomUUID(), type: "date", name: "Due" } as const;
  const publish = (lock: string, statement: string) =>
    db.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('lock_timeout', ${lock}, true),
                                 set_config('statement_timeout', ${statement}, true)`);
      await applyWorkspaceFields(tx, org, "project", [field]);
    });
  await db.transaction(async (reader) => {
    // The read holds ACCESS SHARE through commit. ALTER TABLE needs ACCESS EXCLUSIVE.
    await reader.execute(sql`SELECT * FROM ${target}.projects`);
    expect(await rejection(publish("500ms", "100ms"))).toMatchObject({ cause: { code: "57014" } });
    expect(await rejection(publish("100ms", "500ms"))).toMatchObject({ cause: { code: "55P03" } });
    expect(await rejection(publish("0", "2s"))).toMatchObject({ cause: { code: "55P03" } });
  });
  await publish("0", "0");
  const [changed] = await db.execute(sql`SELECT * FROM ${target}.projects`);
  const [untouched] = await db.execute(sql`SELECT * FROM ${neighbor}.projects`);
  expect(changed).toEqual({ id: 1, [fieldColumnName(field.id)]: null });
  expect(untouched).toEqual({ id: 1 });
});
