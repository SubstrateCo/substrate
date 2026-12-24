import { testDatabase } from "../../../../testing/database/connection";
import { rejection } from "../../../../testing/rejection";
import { fieldColumnName, workspaceSchemaName } from "../names";
import { applyWorkspaceFields } from "./apply";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

test("workspace DDL requires the caller's transaction", async () => {
  expect(
    (await rejection(applyWorkspaceFields(testDatabase, "org", "task", []))).message,
  ).toContain("catalog transaction");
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
    testDatabase.transaction(async (db) => {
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
