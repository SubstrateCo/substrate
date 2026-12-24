import { isInTransaction, type DatabaseExecutor } from "../../../executor";
import type { ExtensionColumn } from "../../extensions/types";
import { workspaceFieldStatement, type WorkspaceObject } from "./plan";
import { sql } from "drizzle-orm";

/** The authenticated catalog transaction claims the revision and supplies only new fields.
 * Let errors abort that transaction so the catalog and physical columns roll back together.
 */
export async function applyWorkspaceFields(
  db: DatabaseExecutor,
  organizationId: string,
  key: WorkspaceObject,
  fields: readonly ExtensionColumn[],
) {
  if (!isInTransaction(db)) throw new Error("Workspace DDL requires a catalog transaction.");
  const statement = workspaceFieldStatement(organizationId, key, fields);
  if (!statement) return;

  const [previous] = await db.execute<{ lock: string; statement: string }>(sql`
    SELECT current_setting('lock_timeout') AS lock, current_setting('statement_timeout') AS statement
  `);
  // pg_settings reports both limits in milliseconds. Zero disables the caller's limit.
  await db.execute(sql`
    SELECT set_config(name, least(nullif(setting::integer, 0), cap.ms)::text, true)
    FROM pg_catalog.pg_settings
    JOIN (VALUES ('lock_timeout', 1000), ('statement_timeout', 5000)) AS cap(name, ms) USING (name)
  `);
  await db.execute(statement);
  await db.execute(sql`
    SELECT set_config('lock_timeout', ${previous!.lock}, true),
           set_config('statement_timeout', ${previous!.statement}, true)
  `);
}
