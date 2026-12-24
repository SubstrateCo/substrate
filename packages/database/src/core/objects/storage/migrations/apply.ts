import { isInTransaction, type DatabaseExecutor } from "../../../executor";
import type { ExtensionColumn } from "../../extensions/types";
import { workspaceFieldStatement, type WorkspaceObject } from "./plan";
import { sql } from "drizzle-orm";

/** Owner-only maintenance for existing catalog rows. Runtime inserts use the catalog trigger. */
export async function applyWorkspaceFields(
  db: DatabaseExecutor,
  organizationId: string,
  key: WorkspaceObject,
  fields: readonly ExtensionColumn[],
) {
  if (!isInTransaction(db)) throw new Error("Workspace DDL requires a catalog transaction.");
  const statement = workspaceFieldStatement(organizationId, key, fields);
  if (!statement) return;
  await withWorkspaceDdlTimeouts(db, () => db.execute(statement));
}

/** Set statement_timeout before the statement that fires the DDL trigger starts. */
export async function withWorkspaceDdlTimeouts<T>(
  db: DatabaseExecutor,
  write: () => PromiseLike<T>,
) {
  if (!isInTransaction(db)) throw new Error("Workspace DDL requires a catalog transaction.");
  const [previous] = await db.execute<{ lock: string; statement: string }>(sql`
    SELECT current_setting('lock_timeout') AS lock, current_setting('statement_timeout') AS statement
  `);
  // pg_settings reports both limits in milliseconds. Zero disables the caller's limit.
  await db.execute(sql`
    SELECT set_config(name, least(nullif(setting::integer, 0), cap.ms)::text, true)
    FROM pg_catalog.pg_settings
    JOIN (VALUES ('lock_timeout', 1000), ('statement_timeout', 5000)) AS cap(name, ms) USING (name)
  `);
  await write();
  await db.execute(sql`
    SELECT set_config('lock_timeout', ${previous!.lock}, true),
           set_config('statement_timeout', ${previous!.statement}, true)
  `);
}
